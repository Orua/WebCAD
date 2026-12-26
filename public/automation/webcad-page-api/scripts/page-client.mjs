// skills/webcad-page-api/scripts/page-client.mjs
var methods = /* @__PURE__ */ new Set(["prepareToolCall", "prepareOperation", "applyPreparedOperation", "getDebugReport", "setDebugPanel", "markLocation", "getMaterials", "measureMass", "copySelection", "pasteSelection", "createRequestContext", "getUILayout", "setRenderQuality", "invoke", "submit", "getJob", "cancelJob", "awaitJob", "connect", "info", "getState", "getAgentPanel", "configureAgentPanel", "setAgentPanel", "searchTools", "getTools", "getTool", "readDocs", "queryGeometry", "queryReferences", "resolvePlacement", "execute", "measure", "measureRelation", "inspectPrintability", "inspectProfile", "prepareCageEdit", "prepareProfileEdit", "projectProfile", "inspectFit", "inspectThickness", "inspectDraft", "fitProfile", "traceTwinWindow", "executeText", "setDisplayPreferences", "getLogoConverter", "setLogoConverter", "convertLogoPdf", "setView", "redraw", "capture", "run"]);
for (const name of ["planPatternMachining", "inspectDesign", "inspectConstraints", "readRelief", "reliefWizard", "readVector", "readLogo", "reviewLogo", "logoWizard", "reliefDesignField", "reliefDesignReference", "reliefDesignFit", "prepareReliefDesignRelief", "connectVector", "getHistory", "planAlignment", "selectRectangle", "createDrawing", "exportDrawing", "getQuickModelUsage"]) methods.add(name);
var files = /* @__PURE__ */ new Set(["capabilities", "register", "new", "open", "import", "inspectInsert", "save", "export", "read", "download", "write", "release"]);
for (const name of ["getModelLibrary", "updateModelLibrary", "resolveModelLibrary"]) methods.add(name);
for (const name of ["getServices", "setServices", "getServicesCapabilities", "clearServicesCredential", "getServicesJob", "getServicesRequest", "getServicesRouting", "decideServicesWait", "prepareReliefTopologyUpgrade", "recoverServicesJob", "cancelServicesJob", "sampleReliefHeight", "prepareReliefSculpt", "inspectRound"]) methods.add(name);
for (const name of ["confirmWritten", "reattach"]) files.add(name);
for (const name of ["getBatchReceipt", "recoverKernel", "recoverUnsaved", "inspectStages", "inspectMeshReconstruction", "sampleMeshRelief", "waitFor", "probeBlendRadius", "surfaceAnalysis", "analyzeSlopeContinue"]) methods.add(name);
methods.add("getEvidenceImage");
for (const name of ["getPerformanceState", "configurePerformance", "acknowledgePerformanceAdvisory"]) methods.add(name);
for (const name of ["getMetalMaterials", "setMetalMaterials"]) methods.add(name);
var PAGE_CLIENT_METHODS = Object.freeze([...methods]);
var PAGE_CLIENT_FILE_METHODS = Object.freeze([...files]);
function failure(code, message, details = {}) {
  return Object.assign(new Error(message), { code, ...details });
}
function encode(value) {
  const text = JSON.stringify(value);
  if (text === void 0) throw failure("INPUT_INVALID", "Arguments must be JSON values.");
  return text.replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
}
function pageExpression(method, args) {
  const isFile = method.startsWith("files."), name = isFile ? method.slice(6) : method;
  if (!(isFile ? files : methods).has(name)) throw failure("METHOD_UNKNOWN", `Unknown public page method: ${method}`);
  return `(async()=>{const api=window.webcad?.api;if(!api?.connect)throw new Error('Current WebCAD page API is unavailable');const owner=${isFile ? "api.files" : "api"};const method=${encode(name)};if(typeof owner?.[method]!=='function')throw new Error('Page method is unavailable: '+method);return await owner[method](${encode(args)});})()`;
}
function createPageClient({ send, knowledge, keyFactory = () => {
  if (!globalThis.crypto?.randomUUID) throw failure("KEY_GENERATOR_REQUIRED", "Supply a unique keyFactory for a host without crypto.randomUUID.");
  return `agent-${globalThis.crypto.randomUUID()}`;
} } = {}) {
  if (typeof send !== "function") throw failure("CHANNEL_REQUIRED", "Supply the host's already authorized CDP send adapter.");
  let catalogHash, knowledgeCache;
  async function call(method, args = {}) {
    const expression = pageExpression(method, args);
    let response;
    try {
      response = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    } catch (cause) {
      throw failure("TRANSPORT_ERROR", "The host did not return a page result; inspect state before retrying writes.", { cause });
    }
    if (response?.exceptionDetails) throw failure("PAGE_SCRIPT_ERROR", response.exceptionDetails.exception?.description || response.exceptionDetails.text || "Page script failed.", { exceptionDetails: response.exceptionDetails });
    if (!response?.result || !Object.hasOwn(response.result, "value")) throw failure("PAGE_RESULT_UNAVAILABLE", "CDP returned no serializable page value.");
    return response.result.value;
  }
  async function connect(input = {}) {
    const connection = await call("connect", input);
    catalogHash = connection.catalogHash;
    if (connection.onboarding?.knowledge?.policy === "required-on-first-handshake") {
      if (knowledge) {
        const { syncKnowledge } = await import("./knowledge-cache.mjs");
        knowledgeCache = await syncKnowledge(connection, knowledge);
        connection.knowledgeStatus = knowledgeCache;
      } else connection.knowledgeStatus = { status: "download_required", manifestUrl: connection.onboarding.knowledge.manifestUrl, reason: "Supply knowledge:{baseUrl,directory?} or use an authorized host storage adapter; no cache has been created." };
    }
    return connection;
  }
  async function run(steps, { context, idempotencyKey } = {}) {
    if (!Array.isArray(steps) || steps.length < 1 || steps.length > 20) throw failure("INPUT_INVALID", "A batch needs 1 to 20 explicit steps.");
    if (!context || !["sessionId", "documentId", "documentInstanceId"].every((field) => typeof context[field] === "string" && context[field]) || !Number.isInteger(context.expectedRevision)) throw failure("CONTEXT_REQUIRED", "Supply the requestContext used to plan these steps.");
    const connection = await connect();
    if (connection.canExecute !== true) throw failure("PAGE_BLOCKED", "The current page cannot execute this batch.", { blockers: connection.blockers || [] });
    if (connection.knowledgeStatus && connection.knowledgeStatus.status !== "ready") throw failure("KNOWLEDGE_CACHE_REQUIRED", "Download and verify the first-handshake static knowledge package before running this host helper.");
    const current = connection.requestContext;
    if (!current || !["sessionId", "documentId", "documentInstanceId", "expectedRevision"].every((field) => current[field] === context[field])) throw failure("STALE_CONTEXT", "The page changed after planning. Read state and replan; the helper will not silently adopt the new revision.", { plannedContext: context, currentContext: current });
    const key = idempotencyKey ?? keyFactory();
    if (typeof key !== "string" || !key.length || key.length > 80) throw failure("INPUT_INVALID", "The idempotency key must contain 1 to 80 characters.");
    const request = JSON.parse(encode({ context, idempotencyKey: key, steps }));
    try {
      return await call("run", request);
    } catch (cause) {
      throw failure("UNKNOWN_OUTCOME", "The batch may have committed. Read current state and the original receipt before any retry.", { cause, outcome: "unknown", request, idempotencyKey: key, recovery: "READ_STATE_AND_REPLAN" });
    }
  }
  return Object.freeze({
    call,
    connect,
    run,
    getBatchReceipt: (request) => call("getBatchReceipt", { idempotencyKey: request.idempotencyKey, documentInstanceId: request.context.documentInstanceId }),
    getState: () => call("getState"),
    readDocs: (docId, options = {}) => call("readDocs", { docId, ...options }),
    getTools: (ids, options = {}) => call("getTools", { ids, ...catalogHash ? { expectedCatalogHash: catalogHash } : {}, ...options }),
    route: async (query, options) => {
      const { routeKnowledge } = await import("./knowledge-cache.mjs");
      return routeKnowledge(knowledgeCache, query, options);
    },
    planSource: async (brief, options) => {
      const { routeProductSource } = await import("./knowledge-cache.mjs");
      return routeProductSource(knowledgeCache, brief, options);
    },
    readLocal: async (options) => {
      const { readLocalKnowledge } = await import("./knowledge-cache.mjs");
      return readLocalKnowledge(knowledgeCache, options);
    }
  });
}
function findRoutes(index, query, { limit = 10 } = {}) {
  if (typeof query !== "string" || !Number.isInteger(limit) || limit < 1 || limit > 50) throw failure("INPUT_INVALID", "Use a string query and a result limit from 1 to 50.");
  const routes = index?.routes ?? index;
  if (!routes || Array.isArray(routes) || typeof routes !== "object") throw failure("INPUT_INVALID", "Expected the generated route object.");
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  return Object.entries(routes).filter(([id, route]) => terms.every((term) => `${id} ${route.label || index.labels?.[id] || ""} ${(route.tools || []).join(" ")} ${route.method || ""} ${route.usage || ""}`.toLocaleLowerCase().includes(term))).slice(0, limit).map(([action, route]) => ({ action, ...index.labels?.[action] ? { label: index.labels[action] } : {}, ...route }));
}
async function findLocalRoutes(query, options = {}) {
  const { file = new URL("../routes.json", import.meta.url), ...searchOptions } = options;
  const { readFile: readFile2 } = await import("node:fs/promises");
  return findRoutes(JSON.parse(await readFile2(file, "utf8")), query, searchOptions);
}

// scripts/local-cad/stage-evidence.mjs
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
var stages = Object.freeze(["parts", "fit", "sharp", "trial", "plain", "detail"]);
var artifacts = Object.freeze({ step: "model.step", project: "model.webcad", image: "view.png" });
function hash(data) {
  return createHash("sha256").update(data).digest("hex");
}
function ensure(condition, code) {
  if (!condition) throw Object.assign(new Error(code), { code });
}
var stageDir = (root, i) => join(root, String(i + 1).padStart(2, "0") + "-" + stages[i]);
function validateReceipt(receipt, parent) {
  const { snapshot, stage, findings, cold, artifacts: artifacts2 } = receipt;
  const bodies = snapshot?.bodies;
  ensure(Array.isArray(bodies) && bodies.length && bodies.every((b) => b.solidCount === 1), "STAGE_BODY_NOT_SOLID");
  if (stage === "parts" || stage === "fit") {
    ensure(bodies.length >= 2, "STAGE_PARTS_REQUIRED");
    if (parent) {
      const previous = parent.receipt.snapshot.bodies;
      ensure(bodies.length === previous.length && bodies.every((b) => previous.some((old) => old.id === b.id)), "STAGE_PARTS_CHANGED");
    }
  } else ensure(bodies.length === 1, "STAGE_SINGLE_BODY_REQUIRED");
  if (parent) {
    const prior = parent.receipt;
    ensure(receipt.geometryHash !== prior.geometryHash, "STAGE_GEOMETRY_UNCHANGED");
    if (stage === "fit") {
      ensure(bodies.some((b) => JSON.stringify(b.bounds) !== JSON.stringify(prior.snapshot.bodies.find((x) => x.id === b.id).bounds)), "STAGE_GEOMETRY_UNCHANGED");
    }
  }
  ensure(cold?.verified === true && cold.projectSha256 === artifacts2.project.sha256, "STAGE_REOPEN_UNVERIFIED");
  ensure(findings?.verified === true && findings.stepSha256 === artifacts2.step.sha256 && Array.isArray(findings.sections) && findings.sections.length && Array.isArray(findings.protections) && findings.protections.length && Array.isArray(findings.unresolved) && !findings.unresolved.length, "STAGE_REVIEW_UNVERIFIED");
}
function geometryHash(step) {
  const start = step.indexOf("DATA;");
  ensure(start >= 0, "STAGE_ARTIFACT_INVALID");
  return hash(step.subarray(start));
}
async function readStageChain(root) {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const chain = [], numbered = entries.filter((e) => e.isDirectory() && /^\d{2}-/.test(e.name)).length;
  for (const [index, stage] of stages.entries()) {
    if (index >= numbered) break;
    const dir = stageDir(root, index);
    let bytes;
    try {
      bytes = await readFile(join(dir, "receipt.json"));
    } catch (error) {
      if (error.code === "ENOENT") ensure(false, "STAGE_RECEIPT_MISSING");
      throw error;
    }
    const receipt = JSON.parse(bytes), parent = chain.at(-1);
    ensure(receipt.schema === 2 && receipt.outcome === "verified" && receipt.stage === stage && receipt.sequence === index + 1 && receipt.parentSha256 === (parent?.sha256 ?? null), "STAGE_CHAIN_INVALID");
    if (parent) ensure(receipt.runId === parent.receipt.runId && receipt.caseId === parent.receipt.caseId && receipt.revision > parent.receipt.revision && receipt.instanceFingerprint === parent.receipt.instanceFingerprint, "STAGE_CHAIN_INVALID");
    validateReceipt(receipt, parent);
    for (const [kind, name] of Object.entries(artifacts)) {
      const data = await readFile(join(dir, name));
      const actual = { sha256: hash(data), bytes: data.length };
      if (kind === "step") ensure(geometryHash(data) === receipt.geometryHash, "STAGE_ARTIFACT_INVALID");
      ensure(receipt.artifacts[kind]?.sha256 === actual.sha256 && receipt.artifacts[kind]?.bytes === actual.bytes, "STAGE_ARTIFACT_INVALID");
    }
    chain.push({ receipt, sha256: hash(bytes), dir });
  }
  ensure(chain.length === numbered, "STAGE_CHAIN_INVALID");
  return chain;
}
async function readPage(page, { revision, instance }) {
  return page.evaluate(async ({ revision: revision2, instance: instance2 }) => {
    const api = window.webcad.api, before = api.getState(), ctx = before.requestContext;
    if (before.context.documentInstanceId !== instance2) throw Error("STAGE_INSTANCE_MISMATCH");
    if (before.context.revision !== revision2) throw Error("STAGE_REVISION_MISMATCH");
    if (before.display.rendered?.revision !== revision2) throw Error("STAGE_RENDER_PENDING");
    const identity = (state) => [state.context.documentInstanceId, state.context.revision].join("/");
    const detach = async (method, args) => {
      const result = await api.files[method]({ context: ctx, ...args });
      if (!result.resourceId) throw Error("STAGE_FILE_PENDING");
      try {
        const data = await api.files.read({ resourceId: result.resourceId, as: "bytes" });
        const base64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result.split(",")[1]);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(new Blob([data]));
        });
        return { base64, sha256: result.sha256.replace(/^sha256:/, "") };
      } finally {
        await api.files.release({ resourceId: result.resourceId });
      }
    };
    const measured = [];
    for (const b of before.bodies) {
      if (b.solidCount !== 1) throw Error("STAGE_BODY_NOT_SOLID");
      if (b.metricsDeferred || b.boundsSource !== "exact-brep") {
        const result = await api.measure({ context: ctx, bodyId: b.id });
        if (result.status !== "read" || !result.bounds || !Number.isFinite(result.volume)) throw Error("STAGE_MEASUREMENT_PENDING");
        measured.push({ ...b, bounds: result.bounds, volume: result.volume });
      } else measured.push(b);
    }
    const step = await detach("export", { format: "step" }), project = await detach("save", { mode: "editable" });
    const image = await api.capture({ context: ctx, format: "png", maxWidth: 1080 });
    if (image.status !== "read" || !image.dataUrl?.startsWith("data:image/png;base64,")) throw Error("STAGE_CAPTURE_PENDING");
    if (identity(before) !== identity(api.getState())) throw Error("STAGE_REVISION_MISMATCH");
    return {
      snapshot: { bodies: measured.map((b) => ({
        id: b.id,
        name: b.name,
        solidCount: b.solidCount,
        faceCount: b.faceCount,
        bounds: b.bounds,
        volume: b.volume
      })), operations: before.features.map((f) => ({ id: f.id, op: f.op })) },
      artifacts: { step, project, image: { base64: image.dataUrl.split(",")[1] } }
    };
  }, { revision, instance });
}
async function sealStage({ root, page, caseId, stage, revision, parameters, review, readback, jobId }) {
  if (jobId !== void 0) {
    const status = await page.evaluate(async (jobId2) => {
      const job = await window.webcad.api.getJob({ jobId: jobId2 });
      return job?.status;
    }, jobId);
    ensure(["completed", "committed"].includes(status), "STAGE_JOB_UNCONFIRMED");
  }
  const chain = await readStageChain(root), index = chain.length, parent = chain.at(-1);
  ensure(index < stages.length && stages[index] === stage, "STAGE_OUT_OF_ORDER");
  ensure(!parent || parent.receipt.caseId === caseId && parent.receipt.outcome === "verified", "STAGE_PARENT_UNVERIFIED");
  ensure(typeof caseId === "string" && caseId.length > 0 && caseId.length <= 80, "STAGE_CASE_INVALID");
  const actual = await page.evaluate(() => {
    const { documentInstanceId, revision: revision2 } = window.webcad.api.getState().context;
    return { instance: documentInstanceId, revision: revision2 };
  });
  const runId = parent?.receipt.runId ?? randomUUID();
  const instanceFingerprint = hash(runId + "/" + actual.instance);
  ensure(!parent || parent.receipt.instanceFingerprint === instanceFingerprint, "STAGE_INSTANCE_MISMATCH");
  ensure(Number.isSafeInteger(revision) && revision === actual.revision && (!parent || revision > parent.receipt.revision), "STAGE_REVISION_MISMATCH");
  const pageData = await readPage(page, { revision, instance: actual.instance });
  ensure(pageData.snapshot.bodies.length > 0 && pageData.snapshot.bodies.every((b) => b.solidCount === 1), "STAGE_BODY_NOT_SOLID");
  ensure(pageData.snapshot.operations.length > 0, "STAGE_SOURCE_REQUIRED");
  ensure(typeof readback === "function" && typeof review === "function", "STAGE_CALLBACK_MISSING");
  await mkdir(root, { recursive: true });
  const candidate = await mkdtemp(join(root, ".stage-"));
  try {
    const verified = {};
    for (const [kind, name] of Object.entries(artifacts)) {
      const item = pageData.artifacts[kind], bytes = Buffer.from(item.base64, "base64"), sha256 = hash(bytes);
      ensure(bytes.length > 0 && (!item.sha256 || item.sha256 === sha256), "STAGE_ARTIFACT_INVALID");
      ensure(kind !== "step" || !parent || parent.receipt.artifacts.step.sha256 !== sha256, "STAGE_ARTIFACT_UNCHANGED");
      await writeFile(join(candidate, name), bytes, { flag: "wx" });
      verified[kind] = { sha256, bytes: bytes.length };
    }
    const cold = await readback({ dir: candidate, artifacts: verified, snapshot: pageData.snapshot });
    const findings = await review({ dir: candidate, live: pageData.snapshot, cold, stepSha256: verified.step.sha256 });
    const receipt = {
      schema: 2,
      geometryHash: geometryHash(await readFile(join(candidate, artifacts.step))),
      runId,
      caseId,
      sequence: index + 1,
      stage,
      units: "mm",
      instanceFingerprint,
      parentSha256: parent?.sha256 ?? null,
      revision,
      snapshot: pageData.snapshot,
      parameters,
      artifacts: verified,
      cold,
      findings,
      outcome: "verified",
      at: (/* @__PURE__ */ new Date()).toISOString()
    };
    validateReceipt(receipt, parent);
    for (const [kind, name] of Object.entries(artifacts)) {
      ensure(hash(await readFile(join(candidate, name))) === verified[kind].sha256, "STAGE_ARTIFACT_INVALID");
    }
    const unchanged = await page.evaluate(({ revision: revision2, instance }) => {
      const live = window.webcad.api.getState().context;
      return live.revision === revision2 && live.documentInstanceId === instance;
    }, actual);
    ensure(unchanged, "STAGE_REVISION_MISMATCH");
    const current = await readStageChain(root);
    ensure(current.length === index && current.at(-1)?.sha256 === parent?.sha256, "STAGE_CHAIN_CHANGED");
    await writeFile(join(candidate, "receipt.json"), JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" });
    const dir = stageDir(root, index);
    await rename(candidate, dir);
    return { receipt, dir };
  } catch (error) {
    error.candidateDirectory = candidate;
    throw error;
  }
}

// <stdin>
var localCadSources = { "webcad.py": `"""Send local precise geometry to an explicitly selected localhost WebCAD tab."""
import base64
import io
import json
from pathlib import Path
import subprocess
import uuid


class WebCADError(RuntimeError):
    def __init__(self, receipt):
        self.receipt = receipt
        self.code = receipt.get("code", "EXCHANGE_FAILED")
        super().__init__(receipt.get("message", self.code))


def brep_bytes(model):
    """A build123d shape, CadQuery shape/workplane, OCP shape, or ASCII BRep bytes."""
    if isinstance(model, (bytes, bytearray, memoryview)):
        data = bytes(model)
        if not data:
            raise ValueError("Empty BRep")
        return data
    from OCP.BRepTools import BRepTools
    from OCP.TopAbs import TopAbs_SHAPE
    from OCP.TopoDS import TopoDS_Shape
    from OCP.TopTools import TopTools_FormatVersion
    if hasattr(model, "vals"):
        items = model.vals()
        if len(items) != 1:
            raise ValueError("Select one shape or construct a compound explicitly")
        model = items[0]
    shape = getattr(model, "wrapped", model)
    if not isinstance(shape, TopoDS_Shape) or shape.IsNull() or shape.ShapeType() == TopAbs_SHAPE:
        raise TypeError("Expected a nonempty OCP shape or a wrapped solid")
    stream = io.BytesIO()
    BRepTools.Write_s(shape, stream, False, False, TopTools_FormatVersion.TopTools_FormatVersion_VERSION_3)
    return stream.getvalue()


def read_brep(data):
    """Restore an OCP shape without an intermediate model file."""
    from OCP.BRep import BRep_Builder
    from OCP.BRepTools import BRepTools
    from OCP.TopoDS import TopoDS_Shape
    shape = TopoDS_Shape()
    BRepTools.Read_s(shape, io.BytesIO(data), BRep_Builder())
    if shape.IsNull():
        raise ValueError("WebCAD returned unreadable BRep")
    return shape


class Workspace:
    def __init__(self, space, page="p1", *, instance=None):
        self.space = int(space) if isinstance(space, str) and space.isdecimal() else space
        self.page = page
        self.instance = instance
        self.instance = self.state()["context"]["documentInstanceId"]

    def _call(self, action, **params):
        key = str(uuid.uuid4())
        data = dict(space=self.space, page=self.page, instance=self.instance,
                    action=action, key=key, **params)
        module = Path(__file__).with_name("exchange.mjs").as_uri().replace("'", "%27")
        # stdin keeps binary data and local paths off the process command line.
        payload = json.dumps(data, ensure_ascii=True, allow_nan=False, separators=(",", ":"))
        script = ("await (await import('" + module + "')).exchange(JSON.parse(" +
                  json.dumps(payload) + "));")
        proc = subprocess.run(["ego-browser", "nodejs"], input=script.encode("ascii"),
                              capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        for stream in (proc.stdout, proc.stderr):
            for line in stream.splitlines():
                if line.startswith(b"WEBCAD:"):
                    try:
                        result = json.loads(base64.b64decode(line[7:], validate=True))
                    except (ValueError, UnicodeError):
                        break
                    if result.get("error") and result.get("status") not in ("read", "partial"):
                        raise WebCADError(result["error"])
                    return result
        raise WebCADError(dict(code="RECEIPT_UNKNOWN", key=key,
                              message="No receipt. Inspect the current state before retrying."))

    def state(self):
        return self._call("state")

    def get_selection(self):
        return self.state()["selection"]

    def push(self, path):
        return self._call("push", path=str(Path(path).resolve(strict=True)))

    def update(self, feature_id, path, *, revision):
        return self._call("update", id=feature_id, revision=revision,
                          path=str(Path(path).resolve(strict=True)))

    def pull(self, body_id, path):
        return self._call("pull", id=body_id, path=str(Path(path).resolve()))

    def show(self, model, name="Model", *, replace=None, revision=None):
        """Append a new shape or replace exactly one import from an earlier receipt."""
        if not isinstance(name, str) or not name.strip() or any(c in name for c in "/\\\\:\\0"):
            raise ValueError("Use a model name without a directory")
        if isinstance(replace, dict):
            if replace.get("instance") != self.instance:
                raise ValueError("Receipt belongs to a different document instance")
            if revision is not None and revision != replace["revision"]:
                raise ValueError("Conflicting replacement revisions")
            revision, replace = replace["revision"], replace["id"]
        if replace is not None and (not isinstance(replace, str) or not replace or revision is None):
            raise ValueError("Replacement needs a feature ID and its reviewed revision")
        if not name.lower().endswith((".brep", ".brp")):
            name += ".brep"
        return self._call("update" if replace is not None else "push", name=name,
                          data=base64.b64encode(brep_bytes(model)).decode("ascii"),
                          id=replace, revision=revision)

    def pull_brep(self, body_id, *, revision):
        """Return verified BRep bytes for one world-space body."""
        import hashlib
        receipt = self._call("pull", id=body_id, revision=revision)
        data = base64.b64decode(receipt["data"], validate=True)
        if hashlib.sha256(data).hexdigest() != receipt["sha256"].removeprefix("sha256:"):
            raise ValueError("Corrupt BRep receipt")
        return data

    def pull_shape(self, body_id, *, revision):
        return read_brep(self.pull_brep(body_id, revision=revision))

    def read(self, method, **args):
        """Use read-only discovery, measurement and inspection methods."""
        return self._call("read", method=method, args=args)

    def read_many(self, requests, *, revision=None):
        """Read up to 20 page queries in order in one browser call, rejecting revision drift."""
        return self._call("readMany", requests=list(requests), revision=revision)

    def workbench(self, method, *, revision, **args):
        """Write a native WebCAD script draft, set parameters, preview, apply or cancel."""
        return self._call("workbench", method=method, revision=revision, args=args)

    def run(self, steps, *, revision):
        """Use WebCAD's native API batch. Inspect partial results before doing more."""
        return self._call("run", steps=steps, revision=revision)

    def add(self, op, params, *, refs=(), revision, name=None, placement=None):
        args = dict(op=op, params=params, refs=list(refs))
        if name is not None:
            args["name"] = name
        if placement is not None:
            args["placement"] = placement
        return self.run([dict(id="feature", method="add", args=args)], revision=revision)
`, "exchange.mjs": "import fs from 'node:fs/promises';\nimport path from 'node:path';\nimport {createHash} from 'node:crypto';\n\nconst digest=bytes=>createHash('sha256').update(bytes).digest('hex');\nconst problem=(code,message,details={})=>Object.assign(new Error(message),{code,...details});\nconst discovery=new Set(['getState','searchTools','getTool','getTools','readDocs','info']);\nconst inspection=new Set(['measure','measureRelation','surfaceAnalysis','queryGeometry','queryReferences',\n  'inspectFit','inspectThickness','inspectDraft','inspectPrintability','workbench.read','workbench.status',\n  'workbench.list','workbench.modelCapabilities','workbench.listDefinitions','workbench.readDefinition']);\n\nasync function transfer(page,req,state){\n  const {revision,...identity}=state.context;\n  const context={...identity,expectedRevision:revision};\n  const {key}=req;\n  const name=req.path?path.basename(req.path):req.name??'Model.brep';\n  const suffix=path.extname(name).toLowerCase();\n  const format=['.step','.stp'].includes(suffix)?'step':['.brep','.brp'].includes(suffix)?'brep':null;\n  if(!format)throw problem('FORMAT_UNSUPPORTED','Use STEP or BRep');\n  if(req.action==='pull'){\n    if(!state.bodies.some(b=>b.id===req.id))throw problem('STALE_REFERENCE','Unknown current body');\n    const out=await page.evaluate(async args=>{\n      const files=window.webcad.api.files;\n      let r;\n      try{r=await files.export(args);}\n      catch(e){return {error:{code:e.code??'EXPORT_FAILED',message:e.message,path:e.path}};}\n      if(!r.resourceId)return {error:r.error};\n      try{\n        const bytes=await files.read({resourceId:r.resourceId,as:'bytes'});\n        if(!(bytes instanceof Uint8Array))throw Error('Export read failed');\n        const data=await new Promise((resolve,reject)=>{\n          const reader=new FileReader();\n          reader.onload=()=>resolve(reader.result.split(',')[1]);\n          reader.onerror=()=>reject(reader.error);\n          reader.readAsDataURL(new Blob([bytes]));\n        });\n        return {data,sha256:r.sha256};\n      }finally{await files.release({resourceId:r.resourceId});}\n    },{context,format,ids:[req.id]});\n    if(out.error)return out;\n    const bytes=Buffer.from(out.data,'base64');\n    if(digest(bytes)!==out.sha256.replace(/^sha256:/,''))throw problem('CHECKSUM_MISMATCH','Export checksum mismatch');\n    if(req.path)await fs.writeFile(req.path,bytes,{flag:'wx'});\n    return {bytes:bytes.length,sha256:out.sha256,revision,...(!req.path?{data:out.data}:{})};\n  }\n  const update=req.action==='update';\n  if(!update&&req.action!=='push')throw problem('UNKNOWN_ACTION','Unknown operation');\n  if(update&&(!state.replace||!req.id||revision!==req.revision))\n    throw problem('STALE_REFERENCE','Check the target import and current revision');\n  if(update){\n    const affectedFeatureIds=state.features.filter(f=>f.refs?.includes(req.id)).map(f=>f.id);\n    if(affectedFeatureIds.length)throw problem('UNSAFE_LEGACY_REFERENCE',\n      'Downstream features reference this import. Append a comparison or edit the downstream features.',\n      {affectedFeatureIds,revision});\n  }\n  const bytes=req.path?await fs.readFile(req.path):Buffer.from(req.data,'base64');\n  const hash=digest(bytes);\n  if(!bytes.length||bytes.length>state.limits[format])throw problem('SIZE_LIMIT','Invalid model byte count');\n  // Only a temporary byte buffer crosses the browser boundary. Each chunk\n  // checks both the origin and the live page identity before being accepted.\n  const bufferKey='__webcadUpload_'+key;\n  let result;\n  try{\n    for(let offset=0;offset<bytes.length;offset+=524288){\n      const ok=await page.evaluate(({context,bufferKey,data,offset,total})=>{\n        if(location.origin!=='http://localhost'||!location.pathname.startsWith('/webcad/'))return false;\n        const live=window.webcad.api.createRequestContext();\n        if(Object.keys(context).some(k=>live[k]!==context[k]))return false;\n        if(!offset)window[bufferKey]=new Uint8Array(total);\n        window[bufferKey].set(Uint8Array.from(atob(data),c=>c.charCodeAt(0)),offset);\n        return true;\n      },{context,bufferKey,offset,total:bytes.length,data:bytes.subarray(offset,offset+524288).toString('base64')});\n      if(!ok)throw problem('REVISION_CONFLICT','Document changed during transfer');\n    }\n    result=await page.evaluate(async({context,key,bufferKey,name,hash,id})=>{\n      const api=window.webcad.api,files=api.files;\n      const data=window[bufferKey];\n      delete window[bufferKey];\n      let input;\n      try{input=await files.register({name,data});}\n      catch(e){return {error:{code:e.code??'REGISTER_FAILED',message:e.message}};}\n      if(!input.resourceId)return {error:input.error};\n      try{\n        if(input.sha256?.replace(/^sha256:/,'')!==hash)throw Error('Registered source checksum mismatch');\n        const target=id?{replaceFeatureId:id}:\n          {placement:{version:1,frame:{kind:'world'},sourceAnchor:{kind:'model-origin'}}};\n        const r=await files.import({context,resourceId:input.resourceId,idempotencyKey:key,...target});\n        if(r.status!=='committed')return {error:r.error??{code:r.status,message:'Check the current document before retrying'}};\n        const item=r.inserted.objects[0];\n        return {id:item?.id,replaced:r.inserted.replacedFeatureId,sha256:r.inserted.sourceSha256,\n          revision:r.context.revision,bounds:item?.bounds,objects:r.inserted.objects};\n      }catch(e){\n        return {error:{code:e.code??'RECEIPT_UNKNOWN',message:e.message,path:e.path,\n          affectedFeatureIds:e.affectedFeatureIds,details:e.details}};\n      }finally{await files.release({resourceId:input.resourceId});}\n    },{context,key,bufferKey,name,hash,id:update?req.id:null});\n  }finally{\n    await page.evaluate(k=>{delete window[k];},bufferKey).catch(()=>{});\n  }\n  if(result.error)return result;\n  if(!result.id||hash!==result.sha256||(update&&result.replaced!==req.id))\n    throw problem('RECEIPT_UNKNOWN','Unexpected import receipt. Inspect state before retrying.');\n  const rendered=await page.waitForFunction(({instance,revision})=>{\n    const f=window.webcad.api.getState().display?.rendered;\n    return f?.documentInstanceId===instance&&f.revision===revision;\n  },{instance:identity.documentInstanceId,revision:result.revision},{timeout:15000}).then(()=>true,()=>false);\n  return {...result,status:'committed',instance:identity.documentInstanceId,bytes:bytes.length,key,rendered};\n}\n\nasync function dispatch(req){\n  const task=await useTaskSpace(req.space),page=task.page(req.page);\n  const url=new URL(await page.url());\n  if(url.origin!=='http://localhost'||!url.pathname.startsWith('/webcad/'))\n    throw problem('WRONG_PAGE','Expected http://localhost/webcad/');\n  const state=await page.evaluate(action=>{\n    const api=window.webcad.api;\n    const c=api.connect();\n    const basic={context:c.context,ready:c.canExecute,blockers:c.blockers,version:c.pageApiVersion,buildId:c.buildId};\n    if(['run','read','readMany','workbench'].includes(action))return basic;\n    const caps=api.files.capabilities();\n    const full=action==='state';\n    const s=api.getState({compact:!full,include:full?['bodies','features','selection']:\n      action==='update'?['features']:action==='pull'?['bodies']:['summary'],\n      ...(full||action==='update'?{featureFields:['id','name','op','refs']}:{}),\n      ...(full||action==='pull'?{bodyFields:full?['id','name','bounds','volume','solidCount']:['id']}:{} )});\n    return {...basic,selection:s.selection,manualTask:c.manualTask??null,preview:s.previewInfo?.owner??null,\n      limits:caps.typedByteBudgets,replace:caps.replaceExactSource,renderRevision:s.display?.rendered?.revision,\n      bodies:s.bodies??[],features:s.features??[]};\n  },req.action);\n  req.sessionId=state.context.sessionId;\n  const {revision,documentInstanceId}=state.context;\n  if(req.instance&&req.instance!==documentInstanceId)\n    throw problem('INSTANCE_MISMATCH','Document changed. Reconnect explicitly.');\n  if(req.revision!=null&&req.revision!==revision)\n    throw problem('REVISION_CONFLICT','Read current state before editing.',{revision});\n  if(req.action==='state')return state;\n  if(req.action==='read'||req.action==='readMany'){\n    const many=req.action==='readMany';\n    const requests=many?req.requests:[req];\n    if(!Array.isArray(requests)||requests.length<1||requests.length>20)\n      throw problem('PARAM_SCHEMA_INVALID','Expected 1\u201320 read requests');\n    const queries=requests.map(({method,args={}})=>{\n      if(!discovery.has(method)&&!inspection.has(method))throw problem('UNKNOWN_ACTION','Not an inspection method');\n      const input={...args};\n      if(inspection.has(method))input.context=state.context;\n      if(method==='surfaceAnalysis'){\n        if(input.mode==='clear')throw problem('UNKNOWN_ACTION','Display changes are not read-only');\n        input.showInView=false;\n      }\n      return {method,args:input};\n    });\n    const receipt=await page.evaluate(async({queries,context})=>{\n      const a=window.webcad.api;\n      const {revision,...identity}=context;\n      const valid=()=>{\n        const live=a.createRequestContext();\n        return live.expectedRevision===revision&&Object.keys(identity).every(k=>live[k]===identity[k]);\n      };\n      const items=[];\n      for(const query of queries){\n        if(!valid())break;\n        items.push(await a.invoke(query));\n      }\n      if(items.length!==queries.length||!valid())\n        return {error:{code:'REVISION_CONFLICT',message:'Document changed during read. Refresh state.'}};\n      return {revision,items};\n    },{queries,context:state.context});\n    return many||receipt.error?receipt:receipt.items[0];\n  }\n  if(req.action==='workbench'){\n    if(req.revision!==revision)throw problem('REVISION_CONFLICT','An explicit revision is required');\n    if(!state.ready&&!['apply','cancel'].includes(req.method))\n      throw problem('NOT_READY','Review the active task or preview first.',{blockers:state.blockers});\n    if(!['importDefinition','putScript','setParameters','preview','apply','cancel'].includes(req.method))\n      throw problem('UNKNOWN_ACTION','Invalid workbench operation');\n    return page.evaluate(({method,args,context,key})=>{\n      const a=window.webcad.api;\n      a.getTool({id:method});\n      const {revision,...identity}=context;\n      return a.invoke({method,args:{...args,context:{...identity,expectedRevision:revision},idempotencyKey:key}});\n    },{method:'workbench.'+req.method,args:req.args,context:state.context,key:req.key});\n  }\n  if(!state.ready)throw problem('NOT_READY','WebCAD is busy or blocked',{blockers:state.blockers});\n  if(req.action==='run'){\n    if(req.revision!==revision)throw problem('REVISION_CONFLICT','An explicit revision is required');\n    return page.evaluate(async({steps,key,context})=>{\n      const a=window.webcad.api;\n      const ids=new Set(['run']);\n      for(const step of steps)ids.add(step.method==='add'?step.args.op:step.method);\n      for(const id of ids)a.getTool({id});\n      let cursor;\n      do{\n        const page=a.readDocs({docId:'api.run',...(cursor?{cursor}:{})});\n        if(!page.text||cursor&&cursor===page.nextCursor)throw Error('Cannot read api.run contract');\n        cursor=page.nextCursor;\n      }while(cursor);\n      const {revision,...identity}=context;\n      return a.run({steps,context:{...identity,expectedRevision:revision},idempotencyKey:key});\n    },{context:state.context,key:req.key,steps:req.steps});\n  }\n  return transfer(page,req,state);\n}\n\nexport async function exchange(req){\n  let result;\n  try{result=await dispatch(req);}\n  catch(e){result={error:{code:e.code||'RECEIPT_UNKNOWN',message:e.message,revision:e.revision,blockers:e.blockers,affectedFeatureIds:e.affectedFeatureIds}};}\n  if(result.error&&result.status!=='read')result={...result,error:{...result.error,key:req.key,runId:result.runId,revision:result.context?.revision??result.error.revision}};\n  const json=JSON.stringify(result,(k,v)=>k==='sessionId'&&v===req.sessionId?undefined:v);\n  console.log('WEBCAD:'+Buffer.from(json).toString('base64'));\n}\n", "demo.py": `"""Exercise a local OCP model, native WebCAD feature and editable script in a blank page."""
import argparse
import math

import build123d as bd
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps

from webcad import Workspace, WebCADError


BORE = """defineWorkbench({
  apiVersion: 1, title: '\u53EF\u8C03\u53F3\u5B54',
  fields(v, ui) {
    return [ui.body('stock',{label:'\u6765\u6E90'}), ui.number('diameter',{label:'\u5B54\u5F84 (mm)',min:1,max:6,default:3})];
  },
  build(v, cad) {
    const drill=cad.model('cylinder',{center:[8,0,-1],direction:[0,0,1],radius:v.diameter/2,height:5});
    const piece=cad.model('cut',{},[cad.input(v.stock),drill]);
    cad.output({key:'plate',name:'\u53CC\u5B54\u8FDE\u63A5\u7247',shape:piece,replaceInputs:[v.stock]});
  }
});"""


def plate(length):
    shape = bd.Box(length, 14, 3, align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN))
    return bd.fillet(shape.edges().filter_by(bd.Axis.Z), radius=5)


def demo(w):
    state = w.state()
    if state["features"] or state["bodies"] or not state["ready"]:
        raise RuntimeError("This example needs a blank, ready WebCAD document")
    first = w.show(plate(24), "\u8FDE\u63A5\u7247", revision=state["context"]["revision"])
    stock = plate(30)
    source = w.show(stock, replace=first)
    assert source["id"] == first["id"] and source["rendered"]
    try:
        w.show(stock, replace=first)
    except WebCADError as error:
        assert error.code == "REVISION_CONFLICT"
    else:
        raise AssertionError("A stale revision was accepted")
    w.read("getTool", id="hole")
    batch = w.add("hole", dict(radius=2, depth=5, x=-8, y=0, z=-1, axis="Z", direction=1),
                  refs=[source["id"]], revision=source["revision"])
    if batch["status"] != "completed":
        raise RuntimeError(batch)
    drilled = batch["results"][0]["result"]
    try:
        w.show(stock, replace=source["id"], revision=drilled["revisionAfter"])
    except WebCADError as error:
        assert error.code == "UNSAFE_LEGACY_REFERENCE"
    else:
        raise AssertionError("A dependent import was overwritten")
    draft = w.workbench("putScript", source=BORE, revision=drilled["revisionAfter"])
    wb = draft["workbenchId"]
    params = dict(stock=drilled["createdBodyIds"][0], diameter=3)
    edit = w.workbench("setParameters", workbenchId=wb, parameters=params,
                       revision=draft["context"]["revision"])
    preview = w.workbench("preview", workbenchId=wb, revision=edit["context"]["revision"])
    expected = stock.volume - math.pi * (2**2 + 1.5**2) * 3
    if abs(preview["outputs"][0]["volume"] - expected) > 1e-6:
        raise RuntimeError("Unexpected volume, leaving the preview uncommitted")
    applied = w.workbench("apply", workbenchId=wb, runId=preview["runId"],
                          revision=preview["context"]["revision"],
                          expectedSourceHash=preview["sourceHash"],
                          expectedParameterHash=preview["parameterHash"])
    body = applied["createdBodyIds"][0]
    revision = applied["context"]["revision"]
    assert w.read("workbench.read", workbenchId=wb)["committedParameters"] == params
    assert w.read("surfaceAnalysis", bodyId=body, mode="edgeAudit")["strictValid"]
    returned = w.pull_shape(body, revision=revision)
    assert BRepCheck_Analyzer(returned, True, False, True).IsValid()
    props = GProp_GProps()
    BRepGProp.VolumeProperties_s(returned, props)
    assert abs(props.Mass() - expected) < 1e-6
    print(f"WebCAD revision {revision}, volume {props.Mass():.6f} mm3, workbench {wb}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("space", help="Existing ego task space name or ID")
    parser.add_argument("page", help="Blank WebCAD page label")
    args = parser.parse_args()
    demo(Workspace(args.space, args.page))
` };
export {
  PAGE_CLIENT_FILE_METHODS,
  PAGE_CLIENT_METHODS,
  createPageClient,
  findLocalRoutes,
  findRoutes,
  localCadSources,
  readStageChain,
  sealStage,
  stages
};
