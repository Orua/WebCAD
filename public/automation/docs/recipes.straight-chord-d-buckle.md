# recipes.straight-chord-d-buckle

# 直弦 D 扣

触发示例：上半圆下直弦的圆线 D 扣，接受接头直接相交。

使用范围：直弦 D 扣的独立新建工程。反例：底边带弧度应另看 template.dBuckle。相切过渡须另定转接几何。

必填参数（mm，count 为整数孔数）：radius、chord、wireDiameter。

从当前页面同源的 automation/adjustable-hardware-guide.js 可查询题意和缺项，从 automation/adjustable-hardware.js 获取执行入口。下列参数只用于合成样件。接到真实任务时，用已确认尺寸替换每个参数，缺项则先确认。

```js

const api = window.webcad.api;

const {runAdjustableHardware} = await import(new URL("automation/adjustable-hardware.js", document.baseURI));

await runAdjustableHardware(api, "straight-chord-d-buckle", {"radius":12,"chord":24,"wireDiameter":3});

```

验收：直段与弧段避开接头至少 8 个截面，量线径、检查内外材料及中心开口，输出一个闭合实体。

使用 planAdjustableHardware 生成新尺寸参数，用同名步骤对应历史 featureId，按依赖顺序审查和编辑。每次编辑前重读当前上下文。中间尺寸会使依赖失效时，在副本通过 feature.edit 的 suppressed 与 params:{} 暂停受影响的孔或并集。更新尺寸及派生参数后恢复该工序，复核全部依赖。先在副本验证整链，记录原值，恢复时重新生成原参数。

失败：读取原批次回执、当前修订和 api.modeling.problems.recipe-recovery。批次可能已提交前序步骤。
