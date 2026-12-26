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
export {
  PAGE_CLIENT_FILE_METHODS,
  PAGE_CLIENT_METHODS,
  createPageClient,
  findLocalRoutes,
  findRoutes,
  readStageChain,
  sealStage,
  stages
};
