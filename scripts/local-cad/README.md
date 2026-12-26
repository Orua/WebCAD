# Python 直接连接 WebCAD

当 Codex 在本地使用 build123d、OCP、CadQuery 或其他 Python 资源生成精确模型，需要交给 WebCAD 展示、加工和回读时，用这里的 Workspace。它连接当前授权的 ego-browser 任务空间内指定的 http://localhost/webcad/ 顶层标签，不启动常驻进程，不扫描其他标签。它使用页面公开的 files、run、workbench 接口。不会自动把本机素材或脚本上传生产站。

## 连接一次

使用 ego-browser 技能，取得任务空间编号和目标页标签。已有工程直接使用其已授权的标签，不刷新。需要独立空白工程时，可在新任务执行以下 JavaScript，记录返回的实际编号与标签。

~~~js
const t=await createTaskSpace('本地作图');
const p=t.page('p1');
await p.goto('http://localhost/webcad/');
await p.waitForFunction(()=>window.webcad?.api?.connect()?.canExecute);
console.log(t.spaceId,p.label);
~~~

按页面作业指南读取当前版本工作流和已校验的知识包。Python 运行环境需要能调用 ego-browser。使用原有本地建模虚拟环境，把 scripts/local-cad 加入当前脚本的模块搜索路径。示例中的 42 和 p1 换成当前任务页。切换工程或刷新后，旧 Workspace 会拒绝继续写入。跨进程续做时传入之前保存的 instance，校验仍是原工程。

## 直接发送形状

在 build123d 建模函数末尾取得实际形状。若原来使用 text-to-cad 的 @model 包装，可复用其构造函数（例如 bracket_body），在本地 Python 中直接传递它返回的形状。插件的远程模型 ID 不等于本地几何对象。

~~~python
from webcad import Workspace
import build123d as bd

w = Workspace(42, "p1")
part = bd.Box(24, 14, 3)
first = w.show(part, "连接片")
second = w.show(bd.Box(30, 14, 3), replace=first)
print(second["id"], second["revision"], second["bounds"], second["rendered"])
~~~

show 接收 OCP TopoDS_Shape、带 wrapped 的形状、单结果 CadQuery Workplane 或 ASCII BRep bytes。OCP 序列化跳过三角网格。形状以 mm 为单位，保留建模原点。数据经本机标准输入交给浏览器助手，以 512 KiB 为单位传页面。注册前后核对 SHA-256，提交后检查同工程渲染修订。传输无须生成中间 STEP/BRep 文件，但两端仍持有完整模型，受本机内存、浏览器通道和页面文件预算约束。几何在当前工程内保留为精确导入件，不复制 Python 源码、装配约束、材质或参数历史。

## 继续用 WebCAD 加工，再取回几何

~~~python
card = w.read("getTool", id="hole")
batch = w.add("hole", dict(radius=2, depth=6, x=-8, y=0, z=-3, axis="Z", direction=1),
              refs=[second["id"]], revision=second["revision"])
if batch["status"] != "completed":
    raise RuntimeError(batch)
result = batch["results"][0]["result"]
body = result["createdBodyIds"][0]
check = w.read("surfaceAnalysis", bodyId=body, mode="edgeAudit")
print(check["strictValid"])
shape = w.pull_shape(body, revision=result["revisionAfter"])  # OCP TopoDS_Shape
~~~

- w.run(steps, revision=...) 使用原生批次协议。非原子批次可能部分提交，检查 results、status 和当前状态后再决定下一步。w.add 对应其中一个 add 步骤。
- w.read_many([{"method":"measure","args":{"bodyId":body}},{"method":"surfaceAnalysis","args":{"bodyId":body,"mode":"edgeAudit"}}], revision=result["revisionAfter"]) 在一次浏览器调用中按序读 1–20 项。返回 revision、items，逐项核对错误。跨修订或实例变化时拒绝混用结果。选择或视图可能在同一修订中变化。
- w.read 可读取 getState、searchTools、getTool、readDocs、measure、queryGeometry、surfaceAnalysis、workbench.read 等。曲面只读复核不覆盖用户正在看的标记。
- 设计人员要继续改参数时，用 w.workbench 写入 WebCAD 工作台定义，依次 putScript、setParameters、preview、核对后 apply。也可 importDefinition，或 cancel 预览。每次依据上一步回执的 context.revision 提交。原生工作台参数可保留在可编辑工程中。页面不会运行本地 Python。
- [双孔连接片示例](demo.py) 可在空白页执行 python scripts/local-cad/demo.py 42 p1。会新建并原位替换底件，钻左孔，增加可改直径的右孔，验证严格检查并取回精确体。示例主动检查过期修订及下游保护。要改右孔，打开「创建 → 脚本工作台」选择「可调右孔」，调整孔径、预览、应用，关闭面板后从 w.state() 读取最新实体和修订，再 pull_shape。
- w.get_selection() 读取当前选择。面号和边号只对应当前修订。pull_brep 返回内存字节，pull_shape 返回世界坐标几何。不要再次对它套用导入件放置。
- 原有文件入口 w.push(path)、w.update(feature_id, path, revision=...)、w.pull(body_id, path) 仍支持 STEP、STP、BREP、BRP。pull 不会覆盖现有文件。

## 失败处理

替换只支持未被后续特征引用的独立精确导入件，保留 ID、位置、名称、视角及撤销历史。已有下游加工时抛出 UNSAFE_LEGACY_REFERENCE，查看异常的 receipt.affectedFeatureIds，另行追加对照或编辑原生参数。UI_TASK_ACTIVE 时先处理正在编辑的面板。手工操作后重新读状态，不盲目使用旧修订。WebCADError.receipt 保留错误码、可用详情与调用键。rendered 为 false 仍可能已提交，回执未知或中断先查状态，不自动重发。正式保存仍由 WebCAD 完成。结束时按 ego-browser 技能释放控制，保留用户页。

## 分阶段实体复核

本机宿主从 `stage-evidence.mjs` 导入 `sealStage` 和 `readStageChain`。每条链使用独立的已授权目录，按 parts、fit、sharp、trial、plain、detail 依次保存独立体、摆位、锐接对照、局部试接、整件素面和细节。锐接阶段允许记录已知不连续，试接由复核函数判断对应接界有无改善。

`sealStage({root,page,caseId,stage,revision,parameters,readback,review,jobId})` 读取当前已渲染的页面修订，导出 STEP、可编辑工程和画面。可选 jobId 只核对原后台任务。parameters 仅提供可公开的参数摘要。readback 在独立页面打开目录 dir 下的 model.webcad，复核快照后返回 verified 和 projectSha256。review 读取 model.step，独立计算剖面、保护位和 SHA-256，返回 verified、stepSha256、sections、protections、unresolved。空证据或有未决项时保留临时目录，待复查。两个回调均只读，须在提交前确认画面和目标几何。

`await readStageChain(root)` 校验已有文件、顺序、修订、实例和父回执摘要，返回可继续工作的阶段记录。回到原页面按当前修订继续。改用其他工程实例或从早期版本重新建模时，另建目录保留已有证据。
