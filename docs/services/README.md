# 服务边界与历史原生参考

静态页面不使用几何服务。保留的标志文件转换客户端只接受标志资产及识别、转换作业。历史原生程序用于比对、服务维护和读取既有验收记录。任何工程的重建、定位、拟合和几何导出都不得要求运行该程序。

浏览器由 Emscripten 编译原生目录的 browser.cpp，共享算法和精确测量代码。构建输入见 vendor/replicad-opencascadejs/README.md。页面行为以 PROJECT.md 和 docs/browser-kernel.md 为准。

## 历史原生协议记录

下文只记录旧服务的协议、样件和历史限制。旧地址、分流、任务恢复以及服务端配对仅适用于旧版本对照，不是当前客户端的工作步骤。

## Central shoulder upgrade (2026-10-11)

`reliefShoulder` / `relief.central-shoulder-1.0` is a separate bounded Native operation. Select an interior point on the upper/lower four-edge planar step or a straight axial side between two coaxial outward cylindrical supports. Set a transition width (axial on upper/lower steps, circumferential on sides) and retained length at both ends. The source dimensions are inferred, including a rigidly rotated or translated body. Central support seams are G1; the two retained planar end caps are G0. This is not a fixed-R or full-boundary fillet. Fragmented arcs, multiple supports and unsupported source geometry reject without retry or approximation. Whole-boundary continuous shoulders remain TBD.

Side width must not exceed twice the radial layer height or 10% of the support radius. Sides use an extruded tangent cubic cutter, with exact planar area integration and a material-volume gate. Canonical shared-edge lower source geometry uses direct boundary replacement. Projected rectangular relief uses one native revolved cubic cutter within the common arc interior, retaining the original end regions. Python proof precedes the implementation. Actual single-layer and nested `buildRelief` fixtures verify result validity, central tangency, retained lower layers and an existing through-hole. Page commit, edited preview/cancel, v3 save and zero-request cold offline reopen passed for the projected single-layer case. An exact compiled checkpoint is saved for offline reopening; editing/recomputing requires Services. Lower then left side sequential page processing, save and zero-request cold reopen also passed (one body, three features). All-four-side sequential processing is not accepted: earlier side cuts may fragment circular support boundaries and cause explicit rejection. Upper/right and nested steps have native fixture acceptance only. The current local production site is `http://127.0.0.1:17686/`; the prior accepted round/cut release remains on 17685.

Run `tests/services-shoulder-native.test.mjs` with `WEBCAD_NATIVE_WORKER` pointing to the actual build output (beside `WebCADShoulderCheck.exe`) and `WEBCAD_NATIVE_TEST_ROOT` on external storage. For an installed worker, set `WEBCAD_NATIVE_SHOULDER_CHECK` to the build helper, or use `test-services.ps1 -NativeShoulderCheck` explicitly. No generated proof artifact is committed.

## Current upgrade scope (2026-10-11)

Configured Services routes complex cut operations (including a target plus at least 12 tools) to `boolean.cut-1.0`. A job binds every ordered source SHA; up to 32 solid tools are supported, each input at most 20 MiB and total inputs at most 64 MiB. Results must remain one valid solid. Heavy union/intersection and unsupported operations stop explicitly. Editing an upstream source that would invalidate a complex downstream result requires removing/recreating that downstream step; a batch does not silently recompute it locally.

Whole-face rounding now has a bounded native `round.planar-boundary-1.0` route for a rectangular planar face on a box with one existing full-span convex R edge. It retains that radius and the lower vertical ribs. The four side sections are exact R; corner patches have regular G1 joins and four isolated termination points. They are not constant-R surfaces in every direction. Other shapes, holes, radius changes and ambiguous face intent reject explicitly. UI and page API use the same preview/apply path and saved `roundReport`.

Checkpoint sources and defensive calculation copies use the same frozen pre-display BRep in both hot and cold history rebuilds. Display polygons must not change source hashes. v3 projects retain original features, recipes, all input hashes and exact result bytes for offline reopening. Continuous shoulders, full sculpture and 3D interweave remain TBD; Python/native local repair experiments do not enable production tools.

The isolated acceptance site is `http://127.0.0.1:17685/`, with Services at `/cadservices/api.ashx`: parent root bin plus ordinary handler directory, no child application or installed Host. This does not deploy to 10.0.0.8. Earlier dated notes below describe previous releases and are superseded by this section and the current deployment model.

## Previous usable release scope (2026-10-10)

The shared contracts/services/v1/tbd-capabilities.json is the current disabled-capability list: continuous shoulder, 3D interweave and dense open-stroke production machining are TBD. Native semantic strokes-1.2 cannot be submitted in this release. Previously saved exact checkpoints remain readable without re-running the operation. Standard contour layers, accepted local patches and translation retain their accepted scope; no full-product completion is claimed. This release only closes DLL Logo conversion, project write/readback and cold offline reopen.

# Current deployment: original LogoVector DLL + ASHX pattern

User correction (2026-10-10) supersedes the older Host/IIS-pipe deployment described below. The deployed api.ashx loads WebCADServices.Gateway.IisHandler from compiled DLLs. `scripts/package-iis-dll.ps1 -ParentApplication` mounts the handler directly in the existing ERP application like LogoVector: new WebCADServices DLLs go in the parent bin, workers remain under cadservices/runtime, and shared dependencies are supplied separately under parent-dependencies/bin. Follow services/WebCADServices/deploy/PARENT-APPLICATION-INSTALL.md and the version/SHA inventory before merging dependencies; do not assume an existing same-version DLL is compatible. It does not require creating an IIS child application, changing the ERP web.config, installing a Windows Host service or using named pipes. The default package still supports an existing child application. Runtime paths resolve from the handler directory; default persistent data is ../../WebCADServices-data, outside the web root. Explicit existing runtime settings retain precedence. The exact request origin is the default when no AllowedOrigin is configured; authorization uses the existing configured Services credential or COAKey. IIS application recycle reconciles interrupted work from SQLite without silently retrying it. Packages contain neither credentials nor live data. Existing Host installers are legacy rollback tools.

Local HTTP service address: http://10.0.0.223/cadservices/api.ashx. The only maintained local WebCAD page is http://localhost/webcad/ (2026-10-23). The frontend origin is http://localhost; the page path is not part of an Origin header. Public HTTPS pages must use an HTTPS service endpoint; browsers prohibit direct HTTPS-to-LAN-HTTP active requests. Historical Host rollback documents retain their original recorded origin and are not the current frontend deployment procedure.

For a direct ERP mount, build with `scripts/build-services.ps1 -ParentApplication` before packaging with the same switch. Managed DLLs use AnyCPU so the existing ERP pool bitness is retained; native workers still run as separate x64 executables. Do not overwrite existing shared dependency DLLs or machine credentials.

# Unified Services

当前运行与授权边界（2026-11-07）：同域 `/cadservices/api.ashx` 不要求网站登录。浏览器计算使用独立、不可猜测且签名校验的 HttpOnly / SameSite=Strict 访客 Cookie，服务端不信任网站 Cookie 或用户输入的 userId；每个浏览器会话的 job、asset、artifact 和幂等键相互隔离。显式 Services Bearer 仍访问原有内部主体和旧作业，不迁移或删除内部数据。跨域保留专用 Bearer 和 Origin 边界。公开版设置独立存储且默认关闭，不读取内部旧设置或助手地址；只允许用户显式开启同源计算。Agent 工作台仍有原有账号权限要求。

访客会话有效期2小时，响应带 `computeSessionExpiresAt`；能力返回 `anonymousCompute`。访客每个上传最多20 MiB，累计64 MiB；结果累计128 MiB；同时2个任务、累计10个；每分钟180次请求/20次写入。全局访客临时输入/产物上限1 GiB、活动任务32、会话128。过期先取消排队/运行任务，等待受控工作进程结束后清理该访客的输入、结果与作业目录；内部持久数据不参与清理，访客不写长期层缓存。保留现有操作/参数白名单、资源类型及Worker限制，不接受脚本、可执行路径或任意URL。请在会话过期前将已安装几何保存为工程。

The browser remains the sole document authority. Optional Services computes immutable snapshots; the UI and Agent share one Services setting, client, public page API and existing CommandService. Supported local modeling continues without Services.

## Configuration and migration

Use Settings → Services. The deployment default is the same-origin `cadservices/api.ashx` with no client authorization or cookies. The stored `siteSession` mode name is retained for compatibility and now means this same-origin connection; old website-compute URLs migrate to the direct endpoint. Custom HTTPS or private-LAN HTTP endpoints retain dedicated authorization. Address/mode are in `webcad.services.v1`; custom credentials are only in the tab's `sessionStorage`, never in a project or API readback. Change address, disable Services or clear authorization to remove custom credentials.

The old `webcad.logoConverter.v1` is preserved only as migration backup. Its endpoint and Key are never guessed/promoted. Old API getters delegate to Services without secrets; old setters reject with `SERVICES_MIGRATION_REQUIRED`.

Logical routes use `?route=/v1/...`. The current IIS handler loads the compiled Services runtime, which persists SQLite jobs and controls separate Logo/native worker processes. It does not require named pipes or an installed Host service. Historical geometry acceptance below remains scoped to its original fixtures: world-coordinate pure translation, gated uniform cylindrical emboss, protected local patches and preflight results do not establish full-product acceptance. General sculpt and 3D weaving are not advertised by that evidence.

`feature.compileServices` compiles an existing eligible feature through CommandService. Upload requires explicit authorization. The result preserves its ID, operation, parameters and dependencies, validates the document instance/revision, source and result hashes, and installs an exact BRep checkpoint atomically. v3 ZIP projects contain the raw content-addressed BRep and reopen without Services. Changing upstream geometry invalidates the checkpoint. Legacy numeric downstream topology indices are rejected across kernels rather than guessed.

`curvePolicy: preserveTopology` checks the shared line/arc plan before material computation. It records near-contact and self-intersection decisions and retains exact supplied segments on dangerous rings, without moving source points, filling holes or relaxing the fit tolerance. Missing policy retains the legacy recipe. New UI recipes explicitly select this policy and `faceWithHolesExtrude`; no failed-solid strategy loop occurs. Native executes the same compiled primitives. Source-spline error remains unknown; sampled contour deviation is not a global error certificate.

`compileLayers: groupCompatible` groups contiguous uniform compatible layers while retaining every original member ID and history layer. Different modes, heights, starts or sculpt fields do not merge. Per-session local layer caches own bounded serialized BRep bytes (20 MiB), not shared builders/wrappers. Later layer changes reuse the unchanged prefix. Naming/appearance and display remeshing retain physical geometry; exact measurements are cached separately from display meshes. Native exact intermediate-layer persistence is implemented and tested across Host restart (64 entries / 256 MiB per owner/kernel).

Persistent computation reuse is separate from installation identity. `/v1/requests/<key>/result` returns the accepted request's stored document/instance/revision/recipe binding over the existing immutable artifact. It does not rerun the kernel or rewrite an execution result locally. Same-key payload conflicts and known failed physical fingerprints remain blocked.

## Logo flow

Local `.logo.json` and restricted SVG continue locally. For PDF/PDF-compatible AI, restricted DXF or supported raster, explicitly confirm upload, dimensions and page. Services uploads/inspects/converts through persistent jobs. The client verifies source SHA, manifest fingerprint and artifact SHA and consumes the standard regions directly. Conversion reports/review reasons remain attached; source contour confirmation precedes 3D modeling.

## Local build and acceptance

```powershell
./scripts/build-services.ps1 -BuildRoot F:/WebCADServices-local/build
./scripts/test-services.ps1 -BuildRoot F:/WebCADServices-local/build -DataRoot G:/CAD-Workspace/WebCAD/services/tests -RealLogoPdf <private-source.pdf>
```

Add `-NativeWorker <actual-exe> -NativeAcceptance <kernel-pair-proof.json>` for actual native bridge and original-feature/offline-save tests. Missing binaries or evidence fail the gate; they never count as skipped successes. Native builds use `scripts/build-occt.ps1` and `scripts/build-native-worker.ps1`, with source/SDK/toolchain/build/runtime under fixed F:/WebCADServices-local.

The independent Host uses `--service --config <absolute host.json>`. Installer-generated Host JSON and the Gateway's external, token-free appSettings share one pipe name, exact Origin and bounded deadlines. Service mode ignores DEV_HTTP and environment credentials. Explicit console development keeps the existing environment/CurrentUser DPAPI path. See [R1 infrastructure installation](R1-INFRASTRUCTURE.md) for identity provisioning, verified site inputs and acceptance boundaries.

Services runtime, required dependencies and persistent jobs use fixed F:/WebCADServices-local. Private test evidence and backups remain on G:. Start locally using scripts/start-services-local.ps1; it uses a dedicated session token or per-user DPAPI authorization created by scripts/initialize-services-local.ps1 and does not install a Windows Service. Current stage evidence: `G:/CAD-Workspace/WebCAD/reports/unified-upgrade/STAGE-STATUS.md`. This entry is documentation, not a deployment or complete native/relief acceptance claim.

Layer caching uses exact intermediate BRep checkpoints keyed by owner, engine, original source SHA, semantic version, mask strategy, geometric support intent and the complete ordered physical prefix. Receipts are published only after successful native completion, hash verified before reuse, and retained across Host restart; 64 entries / 256 MiB per owner/kernel. No wrappers or half-completed Boolean builders are cached.
Source upload and saved checkpoint hashes use the precise source snapshot frozen before display triangulation. Pre-snapshot v3 checkpoints may reuse only after reconstructing the original source representation and matching its exact original SHA; no geometric hash check is waived.
Protected local patch semantics are separately advertised as relief.compiled-contours-local-patch-1.1. Local millimetre domains retain source contours/holes/global controls, stable ID, two zero boundary control rows and a required contour protection band. The typed plan supplies the exact spline BRep tool; both executors preserve the same mask and original host binding. The real nine-support scene passed original-feature raise/lower, neighboring material protection, UI undo/redo and offline project reopening. Full sculpture and continuous shoulder geometry remain pending.

## Local use and independent package

Run initialize-services-local.ps1 once, then start-services-local.ps1. copy-services-local-credential.ps1 copies the dedicated authorization for pasting into the single Services setting (no credential is printed). The current accepted native slot is native-a06 with separately scoped kernel-pair-a06-local.json proof.

For an existing supported relief feature, use Properties → Services 精确计算, explicitly authorize upload, and compute/apply at the original feature. This uses the same CommandService as feature.compileServices. Ordinary transforms are fixed local and no longer advertise this action.
Failed operations retain the real error code, jobId, stage, diagnosticsRef and commit state in the UI/API. An observation disconnect retains the accepted task identity for querying and never resubmits computation. Each current IIS upload resource is limited to 20 MiB. The auto label explicitly says that routing currently remains conservative and local.

build-all.ps1 builds the actual frontend and net48 modules. package-all.ps1 creates a hash-inventoried package on G:, excluding credentials and job data. install-services.ps1 defaults to dry-run and distinguishes Preflight, LocalIntegration and Production. Actual installation requires explicit `-Apply`, verified site inputs, a dedicated virtual service account and an isolated net48/x64 cadservices pool. `-ApplyLocal` is rejected because its former copy-only behavior did not install IIS/SCM. start-package.ps1 reports the installed service and recorded IIS URL by default; its former console/Node startup requires `-DevelopmentConsole` and is labelled development only. Installer rollback restores the product child application, service command, ACLs and pointer without copying a live SQLite database. The canonical rollback-all.ps1 now defaults to verified read-only R0 preflight and supports bounded rollback of the existing local cadservices gateway, independent service, external configuration selection and pointer to current.previousReleaseId. Historical scripts inside immutable packages retain their old behavior; use the reviewed canonical source and [R0 rollback guide](R0-ROLLBACK.md). Real native switch/restore acceptance remains separate. See the R1 guide before native installation.

Cold startup, interrupted jobs, idempotency conflicts, owner isolation, cancelled queues, corrupt artifacts, orphan cache recovery and interrupted uploads have focused actual net48 tests. A second Host cannot own the same data root or mark an active Host's jobs interrupted. Production restricted identity/network/IIS gates and continuous shoulder geometry remain pending.

## Training acceptance boundaries

Product numbers identify read-only fixtures and experiment ledgers; they never select a business implementation branch. EXAMPLE-3B188E12 passed one actual complete two-hole glyph with its own 0.30/0.65 mm levels and 0.29 mm start: 507 material samples, retained openings and offline raw-checkpoint reuse. This is a partial fixture, not full product acceptance. EXAMPLE-9B9044D7 first native attempt failed during source support binding before Boolean; the generic compiler now binds the original clicked trimmed face rather than the image center, proven by a small actual dual-kernel opening fixture. The user deferred an additional EXAMPLE-9B9044D7 attempt, so its real stage remains pending.

Continuous shoulders remain blocked by an invalid trimmed planar face after exact Boolean; the exported Pro reproduction contains synthetic baseline/cutter/failure geometry, not an accepted tool. Failed geometry is not enabled in the frontend or service capabilities. No tolerance, source contour, hole or radius is relaxed to pass a gate.

## R1 next-stage local implementation (2026-10-10)

Settings preserves one Services URL and tab-only authorization. New/edited eligible exact features and explicit `feature.compileServices` use the same `chooseExecutor`. Deterministic operation-specific scale thresholds select the executor; timing history and queue state are diagnostic only. `getServicesRouting` reads the operation policy, latest decision and its document/revision identity. Network or remote execution failure never starts an implicit second local computation.

`prepareReliefTopologyUpgrade` is a read-only plan. Missing mask strategy must be explicitly selected. The UI shows strategy differences and unchanged design/tolerance before revision-checked `feature.edit`; original feature/refs/placement remain. Successful contour reports retain every ring under existing 64000-primitive/1024-region bounds, with supplied-polyline sampled errors and unknown original-spline deviation. Current params fingerprint rejects stale compiled plans. Old native checkpoints on the edited feature and its dependents are cleared in the candidate transaction; undo preserves the original.

Native support-binding diagnostics are separate from physical layer stages. The fixed 16-sample whitelist records candidate/rejection counts and tolerances, without transferring numerical face IDs or private paths. New binary hashes isolate old native result and prefix caches. Generic 1.0/1.1/1.2 evidence does not approve EXAMPLE-195CDD9B full geometry, EXAMPLE-9B9044D7 paused calculations, continuous shoulder or undefined 3D weaving.

`recoverServicesJob` requires a readback, explicit interrupted-state approval, a reason and an idempotency key. It allows one reviewed environment interruption under unchanged engine/physical input, only after prior processes are stopped and no unpublished result remains. Original failure and linked supersedes/reason are retained. Known geometry failures, unknown/running state and a second recovery remain blocked. No active real task was recovered by this construction run.

## Production execution policy — supersedes earlier timing/parity policy

User override (2026-10-14), `complexity-routing-2.0`: all quick models, including threaded sleeves, screws, springs and scripted presets, plus ordinary primitives, sketch/profile work, drilling/grooves/turning, threading/coils, chamfers, transforms/copies, extraction and instance patterns remain local. Their source size never authorizes automatic Services execution. Simple sweeps, lofts, shells and offsets also remain local; only explicitly registered complex geometry candidates crossing measured source thresholds become remote candidates. Relief uses contour/layer/grid thresholds; R tools use source/selection thresholds and the accepted preexisting-boundary rule. The Native relief shoulder is a specifically registered complex reconstruction. Unknown tools require explicit routing registration; unavailable source measurements alone do not establish complexity. Candidate routing is not a claim of Native capability: unsupported complex semantics still fail explicitly. Existing mesh relief retains its local capacity gate and disabled Native capability boundary. `getServicesRouting().operationPolicy` lists fixed-local and conditional groups. Fixed-local tools cannot be forced remote by `feature.compileServices`.

The user (2026-10-10) chose one deterministic split: no configured/enabled Services => local; configured Services => simple local, complex Native OCCT. Existing computeMode/upload-toggle fields remain readable for compatibility but do not override this split. Configuration authorizes processing at that one endpoint. Missing authorization, Native semantic or placement support stops a complex request without local fallback. The browser still owns the document, and valid compiled checkpoints reuse without recomputation.

Settings/API setServices exposes localTimeoutMs (1000–600000, default60000) and serverWaitMs (1000–900000, default180000), saved in existing browser settings and applied to the next operation. Local deadline is absolute despite progress, and terminates its Worker while retaining committed state. After server reminder, UI and decideServicesWait share continue/stop: continue observes the same job; stop sends cancellation and checks actual terminal status. Agent callers without a wait-decision handler receive SERVICES_WAIT_DECISION_REQUIRED with job identity. Native hard limits are CPU600 seconds, wall900 seconds and1GiB process memory.

Native algorithms are maintained independently from the local simple path. No dual-kernel geometry equality release gate; validate the executing end against declared geometry/design requirements and retain actual codec/import, source/recipe/revision binding, original-history installation and offline-save compatibility. Continuous shoulder and unspecified 3D weaving remain unavailable.

## 2026-10-22 浮雕 Services

`reliefSourceConvert / relief.source-convert-1 / rgba-area-average` 将 RGBA8 资产转换为经过加工精度平滑的 u16le 高度网格。`reliefDesign / relief.design-fit-brep-1 / masked-bspline-face-replacement` 接收绑定来源平面、放置、支撑、真实孔和保护区的数值场，完成拟合与按宿主真实边界裁剪的 BRep 面替换。能力须由匹配原生二进制哈希的验收证明开放；柱面及自由曲面替换仍未开放。

`reliefDesign.fit.controlDeltasF64LE` 是控制增量的 base64 f64le 原始字节，长度必须等于 columns × rows × 8，SHA-256 必须等于 controlDeltasSha256。消费端解码后验证有限数值、锁点零值和原场采样误差，再接受 BRep。controlDeltasMm 数组为旧消费端保留；Windows .NET Framework JSON 解析及序列化可能改变极小 double 的末位，带二进制字段时不得用该数组替代校验字节。旧结果无二进制字段时仍严格核对数组哈希。

本机 OCCT 7.8.1 SDK 未包含 STEP 头文件，新原生构建使用 WEBCAD_RELIEF_STEP=OFF，只返回精确 BRep；页面导入后可沿既有浏览器 STEP 导出通道生成交换文件。体积质量检查始终执行，不接受环境变量跳过。
