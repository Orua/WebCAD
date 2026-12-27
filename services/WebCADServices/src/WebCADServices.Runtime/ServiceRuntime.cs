using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using Newtonsoft.Json.Linq;
using WebCADServices.Contracts;
using WebCADServices.Logo;

namespace WebCADServices.Runtime
{
    public sealed class ServiceRuntime : IDisposable
    {
        readonly Store store;
        readonly string worker;
        readonly string token;
        readonly bool serviceMode;
        readonly string runtimeMode;
        readonly Thread scheduler;
        readonly Thread nativeScheduler;
        readonly Thread meshScheduler;
        readonly AutoResetEvent wake = new AutoResetEvent(false);
        volatile bool stopping;
        volatile bool storageUnavailable;
        int disposed;
        public ServiceRuntime(string dataRoot, string logoWorker, string credential, bool serviceMode = false, string runtimeMode = null)
        {
            if (string.IsNullOrEmpty(credential) || credential.Length < 32) throw new ServiceError("AUTH_CONFIG_REQUIRED", "Set a dedicated Services credential of at least 32 characters", 503);
            this.serviceMode = serviceMode;this.runtimeMode = runtimeMode ?? (serviceMode ? "service" : "console"); token = credential; worker = Path.GetFullPath(logoWorker); store = new Store(dataRoot);
            scheduler = new Thread(Dispatch) { IsBackground = true, Name = "services-persistent-dispatch" }; scheduler.Start();
            nativeScheduler = new Thread(DispatchNative) { IsBackground = true, Name = "services-native-dispatch" }; nativeScheduler.Start();
            meshScheduler=new Thread(DispatchMesh){IsBackground=true,Name="services-mesh-dispatch"};meshScheduler.Start();
        }
        bool Auth(string supplied)
        {
            var a = Encoding.UTF8.GetBytes(token); var b = Encoding.UTF8.GetBytes(supplied ?? ""); int diff = a.Length ^ b.Length; for (int i = 0; i < a.Length; i++) diff |= a[i] ^ (i < b.Length ? b[i] : 0); return diff == 0;
        }
        public WireResponse Handle(WireRequest request)
        {
            try
            {
                string visitorOwner; long visitorExpires;
                bool visitor = AnonymousSession.TryValidate(request.Credential, token, DateTime.UtcNow, out visitorOwner, out visitorExpires);
                if (!visitor && !Auth(request.Credential)) throw new ServiceError("UNAUTHORIZED", "Services authorization required", 401);
                if (stopping) throw new ServiceError("SERVICE_STOPPING", "Service is stopping; reconcile the original request after reconnecting", 503);
                if (request.Body != null && request.Body.Length > Protocol.ResourceBudget(request.Route,request.AssetKind,request.FileName)) throw new ServiceError("SIZE_LIMIT", "Resource limit is 20 MiB", 413);
                // Dedicated credential is one principal; user-provided userid is never authority.
                string owner = visitor ? visitorOwner : Protocol.Hash(Encoding.UTF8.GetBytes(token));
                string route = request.Route ?? "", method = request.Method;
                if (visitor)
                {
                    store.VisitAnonymous(owner,visitorExpires,method);
                    if (route=="/v1/compute/jobs" && method=="POST")
                    {
                        var op=(string)Protocol.Parse(request.Body,Protocol.MaxNativePlan)["operation"];
                        if (!new[]{"transform","cut","union","fillet","smoothTransition","reliefShoulder","round","relief","reliefDesign","reliefSourceConvert","deform","mesh.inspect","mesh.translate"}.Contains(op)) throw new ServiceError("OPERATION_UNAVAILABLE","Operation is not approved for public computation",403);
                    }
                }
                if (method == "GET" && (route == "/v1/health" || route == "/v1/capabilities"))
                {
                    var pair = NativeAdapter.ReadPair();
                    if (route == "/v1/health") return Health(pair);
                    if (serviceMode)
                    {
                        var health = Health(pair);
                        if (health.Status != 200) return health;
                    }
                    return WireResponse.Json(Capabilities(owner, pair));
                }
                if (route == "/v1/assets" && method == "POST") return WireResponse.Json(store.AddAsset(owner, request.FileName, request.Body, request.AssetKind ?? "logo"), 201);
                if ((route == "/v1/logo/inspect" || route == "/v1/logo/convert") && method == "POST")
                {
                    if (!File.Exists(worker)) throw new ServiceError("WORKER_UNAVAILABLE", "Logo worker is not built", 503);
                    var input = Protocol.Parse(request.Body); Protocol.Keys(input, "assetId", "options"); var asset = store.Asset(owner, (string)input["assetId"]);
                    if((string)asset["kind"]!="logo")throw new ServiceError("ASSET_ROLE_MISMATCH","Logo requires a Logo source asset");
                    var options = LogoAdapter.ValidateOptions(input["options"] as JObject, route.EndsWith("inspect"));
                    var payload = new JObject { ["operation"] = route.EndsWith("inspect") ? "logo.inspect" : "logo.convert", ["assetId"] = asset["id"], ["sourceSha256"] = asset["sha"],["sourceName"]=asset["name"], ["semanticVersion"] = "logo-1.0", ["engineBuildId"] = LogoBuildId(), ["options"] = options };
                    var publicPayload = new JObject { ["assetId"] = input["assetId"], ["options"] = options };
                    var accepted = store.Submit(owner, request.IdempotencyKey, payload, publicPayload); wake.Set(); return WireResponse.Json(accepted, 202);
                }
                if (route == "/v1/compute/jobs" && method == "POST") {var input=Protocol.Parse(request.Body,Protocol.MaxNativePlan);var payload=((string)input["operation"])?.StartsWith("mesh.")==true?MeshAdapter.Validate(input,store,owner):NativeAdapter.Validate(input,store,owner);return WireResponse.Json(store.Submit(owner,request.IdempotencyKey,payload,input),202);}
                var parts = route.Split('/');
                if (parts.Length == 4 && parts[1] == "v1" && parts[2] == "requests" && method == "GET") return WireResponse.Json(store.Request(owner, parts[3]));
                if(parts.Length==5&&parts[1]=="v1"&&parts[2]=="requests"&&parts[4]=="result"&&method=="GET")return WireResponse.Json(store.RequestResult(owner,parts[3]));
                if (parts.Length >= 4 && parts[1] == "v1" && parts[2] == "jobs")
                {
                    string id = parts[3];
                    if(parts.Length==5&&parts[4]=="recover"&&method=="POST"){
                        var approval=Protocol.Parse(request.Body);Protocol.Keys(approval,"approved","reason","acknowledgedState");
                        if((bool?)approval["approved"]!=true||(string)approval["acknowledgedState"]!="interrupted")throw new ServiceError("RECOVERY_AUTH_REQUIRED","Explicitly approve the reviewed interrupted state",409);
                        var original=store.RecoveryPayload(owner,id);if(((string)original["operation"])?.StartsWith("mesh.")==true)throw new ServiceError("MESH_RECOVERY_UNAVAILABLE","Reconcile the interrupted mesh job; checkpoint recovery is not accepted",409);var candidate=(JObject)original.DeepClone();
                        bool logoJob = ((string)original["operation"]).StartsWith("logo.");
                        if (!logoJob) candidate = NativeAdapter.Validate((JObject)original["publicRequest"],store,owner);
                        if ((string)original["engineBuildId"] != (logoJob ? LogoBuildId() : (string)candidate["engineBuildId"]))
                            throw new ServiceError("RECOVERY_INPUT_CHANGED","Engine changed; use separately validated repair semantics",409);
                        var accepted=store.Recover(owner,id,request.IdempotencyKey,(string)approval["reason"],candidate);wake.Set();return WireResponse.Json(accepted,202);
                    }
                    if (parts.Length == 4 && method == "GET") return WireResponse.Json(store.Job(owner, id));
                    if (parts.Length == 5 && parts[4] == "result" && method == "GET") return WireResponse.Json(store.Result(owner, id));
                    if (parts.Length == 5 && parts[4] == "cancel" && method == "POST") { wake.Set(); return WireResponse.Json(store.Cancel(owner, id), 202); }
                }
                if (parts.Length == 4 && parts[1] == "v1" && parts[2] == "artifacts" && method == "GET") return new WireResponse { Status = 200, ContentType="application/octet-stream",Body = store.Artifact(owner, parts[3]) };
                throw new ServiceError("ROUTE_NOT_FOUND", "Unknown route or method", 404);
            }
            catch (ServiceError error) { return WireResponse.Json(error.Body(), error.Status); }
            catch (Newtonsoft.Json.JsonException) { return WireResponse.Json(new ServiceError("REQUEST_INVALID", "Invalid JSON request", 400).Body(), 400); }
            catch (Exception) { return WireResponse.Json(new ServiceError("STORAGE_UNAVAILABLE", "Service state is unavailable; reconcile the original request key before retrying", 503).Body("storage"), 503); }
        }
        static JObject RoutingPolicy()
        {
            using(var stream=typeof(ServiceRuntime).Assembly.GetManifestResourceStream("WebCADServices.ExecutionRouting.json"))
            using(var reader=new StreamReader(stream))return JObject.Parse(reader.ReadToEnd());
        }
        public static JArray TbdOperations()
        {
            using(var stream=typeof(ServiceRuntime).Assembly.GetManifestResourceStream("WebCADServices.TbdCapabilities.json"))
            using(var reader=new StreamReader(stream))return (JArray)JObject.Parse(reader.ReadToEnd())["operations"];
        }
        WireResponse Health(NativeAdapter.KernelPair pair)
        {
            bool dispatchersAlive = scheduler.IsAlive && nativeScheduler.IsAlive && meshScheduler.IsAlive;
            bool logoAvailable = File.Exists(worker);
            bool ready = !stopping && !storageUnavailable && dispatchersAlive && logoAvailable && (!serviceMode || pair.Accepted);
            return WireResponse.Json(new {
                status = ready ? "healthy" : "degraded", protocolVersion = Protocol.Version,
                hostMode = runtimeMode, dispatchersAlive, storageAvailable = !storageUnavailable,
                queue = storageUnavailable ? null : store.QueueHealth(), logoAvailable,
                nativeAccepted = pair.Accepted, nativeStatus = pair.Status,
                code = !ready && !pair.Accepted ? "NATIVE_ACCEPTANCE_INVALID" : null,
                stage = !ready && !pair.Accepted ? "native-acceptance" : null,
                diagnosticsRef = !ready && !pair.Accepted ? pair.Status : null,
                message = !ready && !pair.Accepted ? "原生内核配对不可用：" + pair.Status : null
            }, ready ? 200 : 503);
        }

        JObject Capabilities(string owner, NativeAdapter.KernelPair pair) => JObject.FromObject(new
        {
            protocolVersion = Protocol.Version, supportedClientProtocolRange = new[] { "1.0" }, serviceBuildId = "sha256:" + Protocol.Hash(File.ReadAllBytes(typeof(ServiceRuntime).Assembly.Location)), hostBuildId = "sha256:" + Protocol.Hash(File.ReadAllBytes((System.Reflection.Assembly.GetEntryAssembly() ?? typeof(ServiceRuntime).Assembly).Location)),
            anonymousCompute = new { isolationVersion=1, sessionLifetimeSeconds=AnonymousSession.LifetimeSeconds, maxUploadBytes=Protocol.MaxUpload, maxSessionUploadBytes=64*1024*1024, maxSessionResultBytes=128*1024*1024, maxActiveJobs=2, maxSessionJobs=10, requestsPerMinute=180, writesPerMinute=20 },
            mesh = MeshAdapter.Capabilities(),
            logo = new { engineBuildId = LogoBuildId(), enabled = File.Exists(worker), pdfRasterRenderer = PdfRasterRendererAvailable(), formats = new[] { "logo-json", "svg-restricted", "pdf", "pdf-compatible-ai", "dxf-restricted", "png", "jpeg", "bmp" }, restrictions = new[] { "monochrome", "explicit physical dimensions", "manual review for raster/reconstructed linework", "no DWG" }, maxSourceBytes = Protocol.MaxUpload, acceptanceStatus = "local JSON/FURLA PDF accepted; IIS and production identity gates pending" },
            operations = NativeOperations(pair), unavailableOperations = TbdOperations(),
            geometryExchange = new {
                supportedFormats = pair.Accepted ? new[]{"occt-text-brep-v1"} : new string[0],
                testedKernelPairs = pair.Accepted ? new object[]{new {
                    producerKernelBuildId=pair.BuildId, consumerKernelBuildId=(string)pair.Proof["consumerKernelBuildId"],
                    codec="occt-text-brep-v1",brepVersion=3
                }} : new object[0],
                blockers = pair.Accepted ? new string[0] : new[] { "NATIVE_BRIDGE_NOT_ACCEPTED" },
                nativeStatus = pair.Status
            },
            documentFormats = new { supportedVersions = new[] { 1, 2, 3 } },
            executionRouting = new { policyVersion=(string)RoutingPolicy()["policyVersion"],policy=RoutingPolicy(),queue=store.NativeQueue(owner),decisionAuthority="browser-shared-ExecutionRouter",failedTaskFallback="none" },
            deploymentStatus = runtimeMode == "iis-dll" ? "ASHX loads compiled DLL; no installed Host service" : "legacy service/console runtime"
        });
        static object[] NativeOperations(NativeAdapter.KernelPair pair) {
            var proof=pair.Proof;if(proof==null)return new object[0];var result=new System.Collections.Generic.List<object>();
            result.Add(new { operation="transform",schemaVersion="1.0",semanticVersion=NativeAdapter.SemanticVersion,supportedStrategies=new[]{"translation"},kernelBuildId=pair.BuildId,resultFormats=new[]{"occt-text-brep-v1"},limits=new{ maxSourceBytes=Protocol.MaxUpload,maxSolids=1,clientResultBudgetBytes=Protocol.MaxUpload },enabled=true,blockers=new string[0],acceptanceStatus=(string)proof["status"]=="passed"?"passed":"bridge-passed-project-gates-pending" });
            var deformCapability=NativeAdapter.DeformCapability(pair);if(deformCapability!=null)result.Add(deformCapability);
            if(pair.SeamEnabled){
                result.Add(new { operation="union",schemaVersion="1.0",semanticVersion=NativeAdapter.UnionSeamSemanticVersion,supportedStrategies=new[]{"multi-source-union-seam"},kernelBuildId=pair.BuildId,resultFormats=new[]{"occt-text-brep-v1"},limits=new{maxSourceBytes=Protocol.MaxUpload,maxInputBytes=64*1024*1024,maxSources=33,maxSolids=33,maxSolidsPerInput=1,maxResultSolids=1,clientResultBudgetBytes=Protocol.MaxUpload},restrictions=new[]{"one connected result solid","optional exact constant-radius sharp input-intersection seams only; at most 64","no radius reduction or partial fusion on blend failure"},enabled=true,blockers=new string[0],acceptanceStatus="passed" });
                foreach(string op in new[]{"fillet","smoothTransition"})result.Add(new { operation=op,schemaVersion="1.0",semanticVersion=NativeAdapter.SpatialBlendSemanticVersion,supportedStrategies=new[]{"spatial-sharp-edges"},kernelBuildId=pair.BuildId,resultFormats=new[]{"occt-text-brep-v1"},limits=new{maxSourceBytes=Protocol.MaxUpload,maxSolids=1,maxResultSolids=1,clientResultBudgetBytes=Protocol.MaxUpload},restrictions=new[]{"selector.edgesNear in world mm; sharpOnly true; at most 64 edges","exact constant radius; no numeric topology transfer or radius reduction"},enabled=true,blockers=new string[0],acceptanceStatus="passed" });
            }
            if(pair.SeamRangeEnabled){
                foreach(string op in new[]{"union","fillet","smoothTransition"})result.Add(new {operation=op,schemaVersion="1.0",semanticVersion=op=="union"?NativeAdapter.UnionRangeSemanticVersion:NativeAdapter.SpatialRangeSemanticVersion,supportedStrategies=new[]{op=="union"?"multi-source-union-seam":"spatial-sharp-edges"},kernelBuildId=pair.BuildId,resultFormats=new[]{"occt-text-brep-v1"},limits=new{maxSourceBytes=Protocol.MaxUpload,maxInputBytes=64*1024*1024,maxSources=op=="union"?33:1,maxSolids=op=="union"?33:1,maxSolidsPerInput=1,maxResultSolids=1,clientResultBudgetBytes=Protocol.MaxUpload,maxAttempts=6},restrictions=new[]{"explicit minMm/maxMm range only; no implicit scalar radius reduction","one connected solid and all selected seams must succeed atomically"},enabled=true,blockers=new string[0],acceptanceStatus="passed"});
            }
            if(pair.BooleanCutEnabled)result.Add(new { operation="cut",schemaVersion="1.0",semanticVersion=NativeAdapter.BooleanCutSemanticVersion,supportedStrategies=new[]{"multi-source-boolean"},kernelBuildId=pair.BuildId,resultFormats=new[]{"occt-text-brep-v1"},limits=new{maxSourceBytes=Protocol.MaxUpload,maxInputBytes=64*1024*1024,maxSources=33,maxTools=32,maxSolids=33,maxSolidsPerInput=1,maxResultSolids=1,clientResultBudgetBytes=Protocol.MaxUpload},enabled=true,blockers=new string[0],acceptanceStatus=(string)proof["status"]=="passed"?"passed":"bridge-passed-project-gates-pending" });
            if(pair.BooleanCutSelectionEnabled)result.Add(new { operation="cut",schemaVersion="1.0",semanticVersion=NativeAdapter.BooleanCutSelectionSemanticVersion,supportedStrategies=new[]{"multi-source-boolean"},kernelBuildId=pair.BuildId,resultFormats=new[]{"occt-text-brep-v1"},limits=new{maxSourceBytes=Protocol.MaxUpload,maxInputBytes=64*1024*1024,maxSources=33,maxTools=32,maxSolids=33,maxSolidsPerInput=1,maxResultSolids=1,clientResultBudgetBytes=Protocol.MaxUpload},enabled=true,blockers=new string[0],acceptanceStatus=(string)proof["status"]=="passed"?"passed":"bridge-passed-project-gates-pending" });
            if(pair.ShoulderEnabled)result.Add(new { operation="reliefShoulder",schemaVersion="1.0",semanticVersion=NativeAdapter.ShoulderSemanticVersion,supportedStrategies=new[]{"source-boundary-replacement"},kernelBuildId=pair.BuildId,resultFormats=new[]{"occt-text-brep-v1"},limits=new{maxSourceBytes=Protocol.MaxUpload,maxSolids=1,maxResultSolids=1,clientResultBudgetBytes=Protocol.MaxUpload},restrictions=new[]{"coaxial outward cylinders under rigid pose; one four-edge upper/lower circular step or straight axial side","central seams G1; retained planar end caps G0; side width <= twice layer height and 10% of radius"},enabled=true,blockers=new string[0],acceptanceStatus="passed" });
            if(pair.RoundBoundaryEnabled)result.Add(new { operation="round",schemaVersion="1.0",semanticVersion=NativeAdapter.RoundBoundarySemanticVersion,supportedStrategies=new[]{"planar-boundary-cutter"},kernelBuildId=pair.BuildId,resultFormats=new[]{"occt-text-brep-v1"},limits=new{maxSourceBytes=Protocol.MaxUpload,maxSolids=1,maxResultSolids=1,clientResultBudgetBytes=Protocol.MaxUpload},restrictions=new[]{"one rectangular planar face with one pre-existing same-radius adjacent edge blend","six orthogonal support planes and one quarter-cylinder","corner patches retain isolated sharp-edge termination points"},enabled=true,blockers=new string[0],acceptanceStatus=(string)proof["status"]=="passed"?"passed":"bridge-passed-project-gates-pending" });
            if(pair.ReliefEnabled)result.Add(new { operation="relief",schemaVersion="1.0",semanticVersion=NativeAdapter.ReliefSemanticVersion,supportedStrategies=new[]{"cutHoleSolids","faceWithHolesExtrude"},kernelBuildId=pair.BuildId,resultFormats=new[]{"occt-text-brep-v1"},limits=new{ maxSourceBytes=Protocol.MaxUpload,maxInputBytes=64*1024*1024,maxPlanBytes=Protocol.MaxNativePlan,maxLayers=32,maxPrimitives=64000,clientResultBudgetBytes=Protocol.MaxUpload },enabled=true,blockers=new string[0],acceptanceStatus=(string)proof["reliefStatus"]=="passed"?"passed":"bridge-passed-project-gates-pending" });
            if(pair.ReliefStrokeEnabled)result.Add(new { operation="relief",schemaVersion="1.0",semanticVersion=NativeAdapter.ReliefStrokeSemanticVersion,supportedStrategies=new[]{"cutHoleSolids","faceWithHolesExtrude"},kernelBuildId=pair.BuildId,resultFormats=new[]{"occt-text-brep-v1"},limits=new{maxSourceBytes=Protocol.MaxUpload,maxInputBytes=64*1024*1024,maxPlanBytes=Protocol.MaxNativePlan,maxLayers=32,maxPrimitives=64000,clientResultBudgetBytes=Protocol.MaxUpload},enabled=true,blockers=new string[0],acceptanceStatus=(string)proof["strokeStatus"]=="passed"?"passed":"bridge-passed-project-gates-pending" });
            if(pair.ReliefPatchEnabled)result.Add(new { operation="relief",schemaVersion="1.0",semanticVersion=NativeAdapter.ReliefPatchSemanticVersion,supportedStrategies=new[]{"cutHoleSolids","faceWithHolesExtrude"},kernelBuildId=pair.BuildId,resultFormats=new[]{"occt-text-brep-v1"},limits=new{maxSourceBytes=Protocol.MaxUpload,maxInputBytes=64*1024*1024,maxPlanBytes=Protocol.MaxNativePlan,maxLayers=32,maxPrimitives=64000,clientResultBudgetBytes=Protocol.MaxUpload},enabled=true,blockers=new string[0],acceptanceStatus=(string)proof["localPatchStatus"]=="passed"?"passed":"bridge-passed-project-gates-pending" });
            if(pair.ReliefDesignEnabled)result.Add(new { operation="reliefDesign",schemaVersion="1.0",semanticVersion=NativeAdapter.ReliefDesignSemanticVersion,supportedStrategies=new[]{NativeAdapter.ReliefDesignStrategy},kernelBuildId=pair.BuildId,resultFormats=new[]{"occt-text-brep-v1"},additionalArtifacts=(bool?)proof["reliefStepAvailable"]==true?new[]{"step-ap214-mm"}:new string[0],limits=new{maxSourceBytes=Protocol.MaxUpload,maxSolids=1,maxResultSolids=1,maxFieldSide=257,maxControlSide=129,maxPlanBytes=Protocol.MaxNativePlan,clientResultBudgetBytes=Protocol.MaxUpload},restrictions=new[]{"one planar support face selected by point+outward normal","fitted surface replaces the face (or the part inside the analytic support outline); host boundary edges are kept, no grid-cell seam","retained boundary must lie on the host plane (locked controls), verified to 1e-7 mm"},enabled=true,blockers=new string[0],acceptanceStatus=(string)proof["reliefDesignStatus"]=="passed"?"passed":"bridge-passed-project-gates-pending" });
            if(pair.SourceConvertEnabled)result.Add(new { operation="reliefSourceConvert",schemaVersion="1.0",semanticVersion=NativeAdapter.SourceConvertSemanticVersion,supportedStrategies=new[]{NativeAdapter.SourceConvertStrategy},kernelBuildId=pair.BuildId,resultFormats=new[]{NativeAdapter.HeightGridFormat},limits=new{maxSourcePixels=16777216,maxGridSide=2049,maxGridNodes=NativeAdapter.MaxGridNodes,machiningPrecisionMm=new[]{0.01,0.5}},enabled=true,blockers=new string[0],acceptanceStatus=(string)proof["sourceConvertStatus"]=="passed"?"passed":"bridge-passed-project-gates-pending" });
            return result.ToArray();
        }
        string LogoBuildId()
        {
            if (!File.Exists(worker)) return "unavailable";
            var paths = new[] { worker, Path.Combine(Path.GetDirectoryName(worker), "LogoVector.Contracts.dll"), Path.Combine(Path.GetDirectoryName(worker), "LogoVector.Geometry.dll"), Path.Combine(Path.GetDirectoryName(worker), "pdfium", "pdfium.dll"), Path.Combine(Path.GetDirectoryName(worker), "pdfium", "renderer.json") };
            return "sha256:" + Protocol.Hash(Encoding.UTF8.GetBytes(string.Join("\n", paths.Select(p => File.Exists(p) ? Protocol.Hash(File.ReadAllBytes(p)) : "missing:" + Path.GetFileName(p)))));
        }
        bool PdfRasterRendererAvailable()
        {
            try {
                if (!File.Exists(worker)) return false;
                var root = Path.Combine(Path.GetDirectoryName(worker), "pdfium");
                var dll = Path.Combine(root, "pdfium.dll");
                var manifest = Path.Combine(root, "renderer.json");
                if (!File.Exists(dll) || !File.Exists(manifest)) return false;
                var metadata = JObject.Parse(File.ReadAllText(manifest));
                const string expected = "a318c39c137482dc4687c2973b7ec1c27fc1c20253cf2dc31928f922eab89e8f";
                return (string)metadata["variant"] == "no-v8" && (string)metadata["version"] == "158.0.8111.0" && (string)metadata["sha256"] == expected && Protocol.Hash(File.ReadAllBytes(dll)) == expected;
            } catch { return false; }
        }
        void Dispatch()
        {
            while (!stopping)
            {
                JObject row = ClaimNext("logo"); if (row == null) { wake.WaitOne(250); continue; }
                string id = (string)row["id"];
                try
                {
                    if (store.Cancelled(id)) { PersistFinish(id, "cancelled"); continue; }
                    var input = JObject.Parse((string)row["request"]); var asset = store.Asset((string)row["owner"], (string)input["assetId"]);
                    if (Protocol.Hash(File.ReadAllBytes(Path.Combine(store.Root, "assets", (string)asset["id"]))) != (string)input["sourceSha256"]) throw new ServiceError("SOURCE_HASH_MISMATCH", "Stored input integrity check failed");
                    string dir = Path.Combine(store.Root, "jobs", id); Directory.CreateDirectory(dir); string output = Path.Combine(dir, "result.partial.json"), path = Path.Combine(dir, "request.json");
                    Store.Atomic(path, Encoding.UTF8.GetBytes(new JObject { ["action"] = (string)input["operation"] == "logo.inspect" ? "inspect" : "convert", ["sourcePath"] = Path.Combine(store.Root, "assets", (string)asset["id"]), ["sourceName"] = asset["name"], ["sourceHash"] = asset["sha"], ["outputPath"] = output, ["options"] = input["options"] }.ToString()));
                    var timer = Stopwatch.StartNew();
                    int exit = new WorkerSupervisor().Run(worker, path, () => stopping || store.Cancelled(id), pid => store.Attempt(id, pid), out string diagnostic); store.Attempt(id, 0, exit);
                    if (store.Cancelled(id)) { PersistFinish(id, "cancelled"); continue; }
                    if (exit != 0) throw new ServiceError("WORKER_FAILED", "Worker exited with code " + exit);
                    if (!File.Exists(output) || new FileInfo(output).Length > 32 * 1024 * 1024) throw new ServiceError("RESULT_INVALID", "Missing or oversized result");
                    var value = LogoAdapter.Normalize(JObject.Parse(File.ReadAllText(output)), (string)input["operation"] == "logo.inspect", (JObject)input["options"]);
                    value["timings"] = new JObject { ["workerElapsedMs"] = timer.Elapsed.TotalMilliseconds, ["peakMemoryBytes"] = "unavailable" };
                    var manifest = store.Publish((string)row["owner"], id, (string)row["fingerprint"], value); PersistFinish(id, "succeeded", manifest.ToString(Newtonsoft.Json.Formatting.None));
                    File.Delete(output); File.Delete(path);
                }
                catch (ServiceError error) { PersistFinish(id, error.Code == "WORKER_TERMINATED" ? "terminated" : "failed", error: error.Body("worker").ToString()); }
                catch (Exception error) { PersistFinish(id, "failed", error: new ServiceError("WORKER_FAILED", "Worker processing failed (" + error.GetType().Name + ")").Body("worker").ToString()); }
            }
        }
        void DispatchNative()
        {
            while(!stopping){var row=ClaimNext("occt");if(row==null){Thread.Sleep(100);continue;}string id=(string)row["id"];try{if(store.Cancelled(id)){PersistFinish(id,"cancelled");continue;}var result=NativeAdapter.Execute(row,store,()=>stopping||store.Cancelled(id));if(store.Cancelled(id)){PersistFinish(id,"cancelled");continue;}PersistFinish(id,"succeeded",result.ToString(Newtonsoft.Json.Formatting.None));}catch(ServiceError error){PersistFinish(id,error.Code=="WORKER_TERMINATED"?"terminated":"failed",error:error.Body("native").ToString());}catch(Exception error){PersistFinish(id,"failed",error:new ServiceError("NATIVE_WORKER_FAILED","Native processing failed ("+error.GetType().Name+")").Body("native").ToString());}}
        }
        void DispatchMesh()
        {
            while(!stopping){var row=ClaimNext("mesh");if(row==null){Thread.Sleep(100);continue;}string id=(string)row["id"];try{if(store.Cancelled(id)){PersistFinish(id,"cancelled");continue;}var result=MeshAdapter.Execute(row,store,()=>stopping||store.Cancelled(id));if(store.Cancelled(id)){PersistFinish(id,"cancelled");continue;}PersistFinish(id,"succeeded",result.ToString(Newtonsoft.Json.Formatting.None));}catch(ServiceError error){PersistFinish(id,error.Code=="WORKER_TERMINATED"?"terminated":"failed",error:error.Body("mesh").ToString());}catch(Exception error){PersistFinish(id,"failed",error:new ServiceError("MESH_WORKER_FAILED","Mesh processing failed ("+error.GetType().Name+")").Body("mesh").ToString());}}
        }
        JObject ClaimNext(string engine)
        {
            try { store.PruneAnonymous(); var row = store.Claim(engine); storageUnavailable = false; return row; }
            catch (Exception) { storageUnavailable = true; Thread.Sleep(1000); return null; }
        }
        // A storage retry repeats only the receipt write, never the computation.
        void PersistFinish(string id, string state, string result = null, string error = null)
        {
            while (!stopping)
            {
                try { store.Finish(id, state != "succeeded" && store.Cancelled(id) ? "cancelled" : state, result, error); storageUnavailable = false; return; }
                catch (Exception) { storageUnavailable = true; Thread.Sleep(1000); }
            }
        }
        public void Dispose()
        {
            if (Interlocked.Exchange(ref disposed, 1) != 0) return;
            stopping = true; wake.Set();
            // Store and wake stay valid until every worker observer has exited.
            var cleanup = new Thread(() => { scheduler.Join(); nativeScheduler.Join(); meshScheduler.Join(); store.Dispose(); wake.Dispose(); }) { IsBackground = true, Name = "services-shutdown" };
            cleanup.Start(); cleanup.Join(7000);
        }
    }
}
