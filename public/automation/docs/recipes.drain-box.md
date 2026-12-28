# recipes.drain-box

# 排水盒

触发示例：矩形开口盒，等厚侧壁，底部中央钻排水通孔。

使用范围：排水盒的独立新建工程。反例：顶盖、侧排水口、侧壁拔模或厚度不一致。

必填参数（mm，count 为整数孔数）：width、depth、height、wall、bottom、holeDiameter。

从当前页面同源的 automation/adjustable-hardware-guide.js 可查询题意和缺项，从 automation/adjustable-hardware.js 获取执行入口。下列参数只用于合成样件。接到真实任务时，用已确认尺寸替换每个参数，缺项则先确认。

```js

const api = window.webcad.api;

const {runAdjustableHardware} = await import(new URL("automation/adjustable-hardware.js", document.baseURI));

await runAdjustableHardware(api, "drain-box", {"width":60,"depth":40,"height":18,"wall":2,"bottom":3,"holeDiameter":6});

```

验收：盒口敞开、四壁和底厚，中央排水孔心、孔径、Z 轴向及从腔体贯通。

使用 planAdjustableHardware 生成新尺寸参数，用同名步骤对应历史 featureId，按依赖顺序审查和编辑。每次编辑前重读当前上下文。中间尺寸会使依赖失效时，在副本通过 feature.edit 的 suppressed 与 params:{} 暂停受影响的孔或并集。更新尺寸及派生参数后恢复该工序，复核全部依赖。先在副本验证整链，记录原值，恢复时重新生成原参数。

失败：读取原批次回执、当前修订和 api.modeling.problems.recipe-recovery。批次可能已提交前序步骤。
