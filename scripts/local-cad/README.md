# 本地 Python 与 WebCAD 交换模型

适用范围为本机 ego-browser 已授权、由当前任务控制的 http://localhost/webcad/ 顶层页面。使用 Python 3 和 PATH 中的 ego-browser。客户端不启动常驻服务，不扫描或接管其他标签页。只操作给定空间、标签和连接时的工程实例。换工程或刷新后要重新连接。

按 ego-browser 技能选择任务空间和目标页面，记录实际 spaceId 和 page.label。新空白工作台可在新任务里用以下 PowerShell 命令打开。已有工程直接使用其已授权的标签，勿重新导航。

```powershell
ego-browser nodejs -e "const t=await taskSpace('CAD exchange');const p=t.page('p1');await p.goto('http://localhost/webcad/');await p.waitForFunction(()=>window.webcad?.api?.getState().summary.kernelReady);console.log(t.spaceId,p.label)"
```

将本目录放在 Python 导入路径。text-to-cad 脚本运行后用 cad model export 导出 STEP，再调用客户端。下例中的空间编号和路径换成实际值。

```python
from webcad import Workspace

cad = Workspace(42, "p1")
first = cad.push("heart.step")
print(first["id"], first["bounds"])
# 本地改参数，重新生成 heart-v2.step
second = cad.update(first["id"], "heart-v2.step", revision=first["revision"])
print(second["revision"])

# 人工操作后读当前状态。选择面或边时同时取得所属实体。
state = cad.state()
selection = state["selection"]
print(selection)
if len(selection["bodyIds"]) == 1:
    cad.pull(selection["bodyIds"][0], "edited.brep")
```

- push 按世界原点追加。update 使用原导入特征的 ID 和经核对的修订号，保留名称、位置、视角和历史。撤销可恢复上一版。重算期间有人修改工程时先比对 state()，避免直接覆盖。
- 有后续引用时拒绝替换。可另行 push 新版本作对比。加工后实体 ID 可能变化，pull 使用当前实体 ID。导出的是世界坐标几何，不要把已经变换的几何再次套用原放置。
- get_selection() 返回 bodyIds 和 topology。面边编号仅适用于当前修订。pull 导出指定完整实体，文件必须不存在。只交换 STEP/STP 和 BREP/BRP，不传 Python 源码、特征树或自动回写脚本。
- 只在显式调用时同步。页面通过 files.register/import/export/read/release 交换字节，传输采用整件 Base64，适合中小模型。超时或没有确认回执时先读状态，勿盲目重发。正式保存工程仍由 WebCAD 完成。
- 结束工作时按 ego-browser 技能释放控制。只关闭任务测试页并保留用户页面。

## 分阶段实体复核

本机宿主从 `stage-evidence.mjs` 导入 `sealStage` 和 `readStageChain`。每条链使用独立的已授权目录，按 parts、fit、sharp、trial、plain、detail 依次保存独立体、摆位、锐接对照、局部试接、整件素面和细节。锐接阶段允许记录已知不连续，试接由复核函数判断对应接界有无改善。

`sealStage({root,page,caseId,stage,revision,parameters,readback,review,jobId})` 读取当前已渲染的页面修订，导出 STEP、可编辑工程和画面。可选 jobId 只核对原后台任务。parameters 仅提供可公开的参数摘要。readback 在独立页面打开目录 dir 下的 model.webcad，复核快照后返回 verified 和 projectSha256。review 读取 model.step，独立计算剖面、保护位和 SHA-256，返回 verified、stepSha256、sections、protections、unresolved。空证据或有未决项时保留临时目录，待复查。两个回调均只读，须在提交前确认画面和目标几何。

`await readStageChain(root)` 校验已有文件、顺序、修订、实例和父回执摘要，返回可继续工作的阶段记录。回到原页面按当前修订继续。改用其他工程实例或从早期版本重新建模时，另建目录保留已有证据。
