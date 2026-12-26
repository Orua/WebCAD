export const LOCAL_CAD = Object.freeze({
  docId:'api.local-cad', routeId:'local-cad', host:'ego-browser', target:'http://localhost/webcad/',
  client:'scripts/local-cad/webcad.py', transport:'host-python-memory-brep',
  requires:'Authorized local task space, tab and host Python.',
});

export const LOCAL_CAD_GUIDE = `Codex 本地建模 → WebCAD 加工 → Python 取回精确实体

适用场景：本机 Python、build123d、OCP、CadQuery 或 text-to-cad 构造函数已经算出形状，想在 WebCAD 展示、加工或交给设计人员改参数。使用本地宿主客户端 Workspace。网页不能执行 Python，也不接受本机路径。无需中间 STEP 文件、text-to-cad 查看器或常驻服务。

前提与定位
1. 仅用于已授权的 ego-browser 任务空间和指定 http://localhost/webcad/ 顶层标签。不得扫描或接管别的页面。新建时用 createTaskSpace(name)，取 task.spaceId 和 task.page("p1").label，导航到上述地址。现有页面只用 useTaskSpace 和既有标签，不刷新。遵循宿主任务空间控制与释放规则。
2. 先在实际页面 connect()，核对 canExecute、blockers 和 onboarding.knowledge，按 api.knowledge-cache 校验知识包。优先从同版本源码库 scripts/local-cad 导入 webcad.py，exchange.mjs 必须在同一目录。集成版离线包 webcad-page-api/scripts/page-client.mjs 另提供 localCadSources，可在宿主审查并核验归档和模块 SHA-256 后，从导出对象按原文件名取出 webcad.py、exchange.mjs、demo.py 的 UTF-8 源码到新的宿主目录。只在用户授权的本机执行，不要在网页中运行或自动安装。没有本地环境时，说明限制，改用获准的页面工具。公开精简版不含该模块。
3. 需要 Python 3.9+、PATH 中的 ego-browser。传 OCP 形状需要 OCP，示例需要 build123d。传 ASCII BRep bytes 不依赖建模库。复用 text-to-cad 的普通 Python 构造函数返回值，不能传远程模型 ID。

本机 Python 示例（space_id、page_label 来自已确认的标签，单位 mm）
    from webcad import Workspace
    import build123d as bd
    w = Workspace(space_id, page_label)
    s = w.state()
    stock = w.show(bd.Box(30,14,3), "连接片", revision=s["context"]["revision"])
    w.read("getTool", id="hole")
    run = w.add("hole", dict(radius=2,depth=6,x=-8,y=0,z=-3,axis="Z",direction=1),
                refs=[stock["id"]], revision=stock["revision"])
    if run["status"] != "completed": raise RuntimeError(run)
    r = run["results"][0]["result"]
    body = r["createdBodyIds"][0]
    check = w.read("surfaceAnalysis", bodyId=body, mode="edgeAudit")
    if not check["strictValid"]: raise RuntimeError(check)
    shape = w.pull_shape(body, revision=r["revisionAfter"])

接口和回执
- show(model,name="Model",replace=None,revision=None) 追加或原位替换。精确形状经 files.register/import/release，核对 SHA-256。返回 status、instance、revision、id、objects、bounds、bytes、sha256、key、rendered。rendered=false 仍可能已提交。跨进程恢复 Workspace(space_id,page_label,instance=stock["instance"])。
- 只在没有下游引用时用 w.show(new_shape,replace=stock)。不要把修改后的整个实体回灌到有后续加工的原特征。更新后重新查 ID、选择和修订。pull_brep 与 pull_shape 按当前实体 ID 和 revision 通过 files.export/read/release 读世界坐标，别重复变换。传形状不会带入 Python 参数历史。
- 批量读 w.read_many([{"method":"measure","args":{"bodyId":body}},{"method":"surfaceAnalysis","args":{"mode":"edgeAudit","bodyId":body}}],revision=r["revisionAfter"])。每次 1–20 项，一次宿主调用；按 items 原顺序检查每项错误。修订或实例变化会整批拒绝。视口不改动，选面和草稿仍是逐次读到的即时值。
- w.read("getState",fields=["inspection"]) 查面板，get_selection() 查选面选边，read("measure",bodyId=body) 量测。w.run(steps,revision=...) 一次调用多个允许的步骤，结果可能部分提交，参见 api.run。可编辑参数走 w.workbench(method,revision=...,**args)，putScript 或 importDefinition → setParameters → preview → 核对后 apply 或 cancel。按每一步 context.revision 接续，绑定 runId、expectedSourceHash 和 expectedParameterHash，read("workbench.read",workbenchId=...) 复核。完整可调孔示例在 demo.py。
- WebCADError.receipt 提供错误码和详情。INSTANCE_MISMATCH 重新绑定，REVISION_CONFLICT 先读状态，UNSAFE_LEGACY_REFERENCE 查 affectedFeatureIds，UI_TASK_ACTIVE 先处理人工任务。RECEIPT_UNKNOWN、超时或断开后先核对状态和批次回执，禁止盲目重发。显式操作，不自动保存、发布或回写源脚本。`;
