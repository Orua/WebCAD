# recipes.variable-wire-ring

# 闭合变径环

触发示例：整圈闭合的圆线环，从 +X 最细对称渐粗到 −X 最粗。

使用范围：闭合变径环的独立新建工程。反例：恒径用 template.ring；禁止用 segments 加 widthLaw，或向 sections 传 closed:true。

必填参数（mm，count 为整数孔数）：radius、minDiameter、maxDiameter。

从当前页面同源的 automation/adjustable-hardware-guide.js 可查询题意和缺项，从 automation/adjustable-hardware.js 获取执行入口。下列参数只用于合成样件。接到真实任务时，用已确认尺寸替换每个参数，缺项则先确认。

```js

const api = window.webcad.api;

const {runAdjustableHardware} = await import(new URL("automation/adjustable-hardware.js", document.baseURI));

await runAdjustableHardware(api, "variable-wire-ring", {"radius":10,"minDiameter":2,"maxDiameter":4});

```

验收：至少 32 站（基准 128 站）各 4 向，直径误差 ≤0.02 mm，检查粗细方向、两个接头、单闭合实体与开口。

使用 planAdjustableHardware 生成新尺寸参数，用同名步骤对应历史 featureId，按依赖顺序审查和编辑。每次编辑前重读当前上下文。中间尺寸会使依赖失效时，在副本通过 feature.edit 的 suppressed 与 params:{} 暂停受影响的孔或并集。更新尺寸及派生参数后恢复该工序，复核全部依赖。先在副本验证整链，记录原值，恢复时重新生成原参数。

失败：读取原批次回执、当前修订和 api.modeling.problems.recipe-recovery。批次可能已提交前序步骤。
