# recipes.round-corner-slot-tag

# 圆角槽牌

触发示例：四角倒圆的铭牌，中间开水平长圆贯穿槽。

使用范围：圆角槽牌的独立新建工程。反例：盲槽、竖直槽、矩形端槽。

必填参数（mm，count 为整数孔数）：width、depth、height、cornerRadius、slotLength、slotWidth。

从当前页面同源的 automation/adjustable-hardware-guide.js 可查询题意和缺项，从 automation/adjustable-hardware.js 获取执行入口。下列参数只用于合成样件。接到真实任务时，用已确认尺寸替换每个参数，缺项则先确认。

```js

const api = window.webcad.api;

const {runAdjustableHardware} = await import(new URL("automation/adjustable-hardware.js", document.baseURI));

await runAdjustableHardware(api, "round-corner-slot-tag", {"width":42,"depth":26,"height":3,"cornerRadius":5,"slotLength":18,"slotWidth":6});

```

验收：外形、四角圆弧半径、水平中心槽的总长、槽端半径、通透及周边材料。

使用 planAdjustableHardware 生成新尺寸参数，用同名步骤对应历史 featureId，按依赖顺序审查和编辑。每次编辑前重读当前上下文。中间尺寸会使依赖失效时，在副本通过 feature.edit 的 suppressed 与 params:{} 暂停受影响的孔或并集。更新尺寸及派生参数后恢复该工序，复核全部依赖。先在副本验证整链，记录原值，恢复时重新生成原参数。

失败：读取原批次回执、当前修订和 api.modeling.problems.recipe-recovery。批次可能已提交前序步骤。
