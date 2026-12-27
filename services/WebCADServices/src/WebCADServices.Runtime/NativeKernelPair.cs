using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using WebCADServices.Contracts;

namespace WebCADServices.Runtime
{
    public static partial class NativeAdapter
    {
        // Publish both configuration paths together. No positive or negative
        // acceptance is cached between requests or across a worker replacement.
        sealed class Locations
        {
            internal readonly string Worker, Proof;
            internal Locations(string worker, string proof) { Worker = worker; Proof = proof; }
        }

        static volatile Locations configured;
        static Locations Paths => configured ?? new Locations(
            Environment.GetEnvironmentVariable("WEBCAD_SERVICES_OCCT_WORKER"),
            Environment.GetEnvironmentVariable("WEBCAD_SERVICES_NATIVE_ACCEPTANCE"));

        public static void Configure(string worker, string proof) =>
            configured = new Locations(Path.GetFullPath(worker), Path.GetFullPath(proof));

        public static string Worker => Paths.Worker;
        public static JObject Acceptance => ReadPair().Proof;
        public static void RequireAcceptedPair()
        {
            var pair = ReadPair();
            if (pair.Accepted) return;
            var code = pair.Status == "worker-missing" || pair.Status == "proof-missing"
                ? "WORKER_UNAVAILABLE" : "NATIVE_ACCEPTANCE_INVALID";
            throw new ServiceError(code, "Native pair unavailable: " + pair.Status, 503,
                "native-acceptance", pair.Status);
        }

        public static string BuildId
        {
            get { using (var stream = OpenRead(Worker)) return Identify(stream); }
        }

        internal sealed class KernelPair
        {
            internal readonly string Status, Worker, BuildId;
            internal readonly JObject Proof;
            internal bool Accepted => Proof != null;

            internal KernelPair(string status) { Status = status; }
            internal KernelPair(string worker, string buildId, JObject proof)
            {
                Status = "accepted";
                Worker = worker;
                BuildId = buildId;
                Proof = proof;
            }

            bool Has(string semantic) => Proof?["availableSemantics"] is JArray methods &&
                methods.Values<string>().Contains(semantic);
            bool Passed(string key) => (string)Proof?[key] == "passed";

            internal bool DeformEnabled => HasDeformAcceptance(Proof);
            internal bool SeamEnabled => Has(UnionSeamSemanticVersion) && Has(SpatialBlendSemanticVersion) && Passed("seamStatus");
            internal bool SeamRangeEnabled => SeamEnabled && Has(UnionRangeSemanticVersion) && Has(SpatialRangeSemanticVersion) && Passed("seamRangeStatus");
            internal bool BooleanCutEnabled => Has(BooleanCutSemanticVersion) && Passed("booleanCutStatus");
            internal bool BooleanCutSelectionEnabled => BooleanCutEnabled && Has(BooleanCutSelectionSemanticVersion) && Passed("booleanCutSelectionStatus");
            internal bool ShoulderEnabled => Has(ShoulderSemanticVersion) && Passed("shoulderStatus");
            internal bool RoundBoundaryEnabled => Has(RoundBoundarySemanticVersion) && Passed("roundBoundaryStatus");
            internal bool ReliefDesignEnabled => Has(ReliefDesignSemanticVersion) && Passed("reliefDesignStatus");
            internal bool SourceConvertEnabled => Has(SourceConvertSemanticVersion) && Passed("sourceConvertStatus");
            internal bool ReliefEnabled => Has(ReliefSemanticVersion);
            internal bool ReliefPatchEnabled => Has(ReliefPatchSemanticVersion);
            internal bool ReliefStrokeEnabled => Has(ReliefStrokeSemanticVersion) &&
                !ServiceRuntime.TbdOperations().Any(x => (string)x["semanticVersion"] == ReliefStrokeSemanticVersion && (bool?)x["enabled"] == false);
        }

        static FileStream OpenRead(string path) =>
            new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 65536, FileOptions.SequentialScan);

        static string Identify(Stream file)
        {
            using (var sha = SHA256.Create())
                return "native-occt@7.8.1:sha256:" + BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "").ToLowerInvariant();
        }

        internal static KernelPair ReadPair()
        {
            var pair = ReadPair(out var file);
            file?.Dispose();
            return pair;
        }

        static FileStream OpenForExecution(out KernelPair pair)
        {
            pair = ReadPair(out var file);
            if (!pair.Accepted)
                throw new ServiceError("KERNEL_BUILD_CHANGED", "Native pair is no longer accepted: " + pair.Status, 409);
            return file;
        }

        // Hold both paths read-only while binding the evidence to the bytes.
        // Publishing a new pair during discovery cannot mix capability rows.
        static KernelPair ReadPair(out FileStream executable)
        {
            executable = null;
            var paths = Paths;
            if (string.IsNullOrEmpty(paths.Worker) || string.IsNullOrEmpty(paths.Proof))
                return new KernelPair("unconfigured");
            FileStream worker = null;
            string part = "proof";
            try
            {
                using (var reader = new StreamReader(OpenRead(paths.Proof), Encoding.UTF8))
                {
                    var proof = JObject.Parse(reader.ReadToEnd());
                    if (proof["availableSemantics"] is JToken methods &&
                        (!(methods is JArray) || methods.Any(x => x.Type != JTokenType.String)))
                        return new KernelPair("proof-invalid");
                    if ((string)proof["codec"] != "occt-text-brep-v1" || (int?)proof["brepVersion"] != 3)
                        return new KernelPair("codec-mismatch");
                    string expected = (string)proof["producerKernelBuildId"];
                    part = "worker";
                    worker = OpenRead(paths.Worker);
                    string id = Identify(worker);
                    if (expected != id) return new KernelPair("worker-hash-mismatch");
                    var result = new KernelPair(paths.Worker, id, proof);
                    executable = worker;
                    worker = null;
                    return result;
                }
            }
            catch (FileNotFoundException) { return new KernelPair(part + "-missing"); }
            catch (DirectoryNotFoundException) { return new KernelPair(part + "-missing"); }
            catch (UnauthorizedAccessException) { return new KernelPair(part + "-access-denied"); }
            catch (IOException ex)
            {
                int reason = ex.HResult & 0xffff;
                return new KernelPair(part + (reason == 32 || reason == 33 ? "-busy" : "-io-error"));
            }
            catch (JsonException) { return new KernelPair("proof-invalid"); }
            catch (Exception ex) when (ex is FormatException || ex is OverflowException || ex is ArgumentException || ex is InvalidCastException)
            {
                return new KernelPair(part == "proof" ? "proof-invalid" : "worker-invalid");
            }
            finally { worker?.Dispose(); }
        }
    }
}
