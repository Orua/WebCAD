# recipes.bolt-circle-flange

# 圆法兰

触发示例：圆法兰带中心通孔，节圆上均布螺栓通孔。

使用范围：圆法兰的独立新建工程。反例：方形法兰、非均布孔、带颈法兰。

必填参数（mm，count 为整数孔数）：outerDiameter、height、boreDiameter、pcd、count、holeDiameter。

从当前页面同源的 automation/adjustable-hardware-guide.js 可查询题意和缺项，从 automation/adjustable-hardware.js 获取执行入口。下列参数只用于合成样件。接到真实任务时，用已确认尺寸替换每个参数，缺项则先确认。

```js

const api = window.webcad.api;

const {runAdjustableHardware} = await import(new URL("automation/adjustable-hardware.js", document.baseURI));

await runAdjustableHardware(api, "bolt-circle-flange", {"outerDiameter":50,"height":6,"boreDiameter":16,"pcd":36,"count":6,"holeDiameter":4});

```

验收：外径、厚度、中心通孔及各安装通孔，节圆直径、首孔 +X 和等分角。

使用 planAdjustableHardware 生成新尺寸参数，用同名步骤对应历史 featureId，按依赖顺序审查和编辑。每次编辑前重读当前上下文。中间尺寸会使依赖失效时，在副本通过 feature.edit 的 suppressed 与 params:{} 暂停受影响的孔或并集。更新尺寸及派生参数后恢复该工序，复核全部依赖。先在副本验证整链，记录原值，恢复时重新生成原参数。

失败：读取原批次回执、当前修订和 api.modeling.problems.recipe-recovery。批次可能已提交前序步骤。
