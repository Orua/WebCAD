# recipes.four-hole-plate

# 四孔板

触发示例：矩形板的四角各钻一个通孔，按边距定位。

使用范围：四孔板的独立新建工程。反例：异形板、单边孔列、盲孔。

必填参数（mm，count 为整数孔数）：width、depth、height、holeDiameter、margin。

从当前页面同源的 automation/adjustable-hardware-guide.js 可查询题意和缺项，从 automation/adjustable-hardware.js 获取执行入口。下列参数只用于合成样件。接到真实任务时，用已确认尺寸替换每个参数，缺项则先确认。

```js

const api = window.webcad.api;

const {runAdjustableHardware} = await import(new URL("automation/adjustable-hardware.js", document.baseURI));

await runAdjustableHardware(api, "four-hole-plate", {"width":50,"depth":30,"height":5,"holeDiameter":4,"margin":5});

```

验收：板宽、板深、板厚，四孔各自的孔心、孔径、Z 轴向和贯通。

使用 planAdjustableHardware 生成新尺寸参数，用同名步骤对应历史 featureId，按依赖顺序审查和编辑。每次编辑前重读当前上下文。中间尺寸会使依赖失效时，在副本通过 feature.edit 的 suppressed 与 params:{} 暂停受影响的孔或并集。更新尺寸及派生参数后恢复该工序，复核全部依赖。先在副本验证整链，记录原值，恢复时重新生成原参数。

失败：读取原批次回执、当前修订和 api.modeling.problems.recipe-recovery。批次可能已提交前序步骤。
