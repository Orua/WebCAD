# 注册建模操作的独立验收

保留原目录名。以当前操作注册表和已验收能力清单为准，每一项都要在 cases.mjs 明确选择样件。驱动在写盘前检查重号、漏项、多余配方、参数和引用。每项生成一个独立工程。必须使用本机隔离的空白浏览器页。驱动会反复新建工程，拒绝在已有页面启动。运行前关闭对该测试页的其他自动操作，并保持其他用户页原状。

只验证配方、输出清单及路径阵列实体时，在仓库根目录运行 `node --test --test-name-pattern="geometry matrix" tests/accepted-capabilities.test.mjs`。此检查不打开浏览器，不导出文件。

## 浏览器执行

由本机 ego-browser 的 Node 环境导入 run.mjs，传入新任务空间的初始空白页、仅限 localhost 的 WebCAD 静态入口、尚不存在的绝对输出路径。仅使用本机部署或经确认的本机静态挂载。注册表与页面必须来自同一构建。示例中的模块路径相对运行脚本。请将路径替换为本机仓库和输出目录的绝对路径。

~~~js
const task = await createTaskSpace("geometry-validation");
const {runGeometryMatrix} = await import("./tests/acceptance122/run.mjs");
console.log(await runGeometryMatrix(task.page("p1"),"http://localhost/webcad/","C:/Temp/geometry-validation-run"));
~~~

输出的 matrix.json 保留注册操作 ID、每项执行的实际参数来源、工程中的特征序列、实体身份、内存、耗时、精确测量、撤销重做和重开状态。inputs.json 保留样件配方。每项应有同名可编辑工程。除删除操作外，每项还应有同名的 STEP 或 STL。删除操作检查撤销、重做和重开后的空工程。路径阵列样件按两个连续直段排列 5 件，检查实体数、总体积、包围盒和逐件质心。结束时在独立一轮完成该浏览器任务空间。

页面禁用计算接口并观察页面与几何工作线程的请求。操作从页面接口进入。脚本实体使用工作台脚本、预览和应用，导入经过文件接口，网格重建使用当前源哈希和严格的 0.02 mm 偏差门槛。输入来自自动化样件。source.webcad 只有一项实体导入，保存用于本地加工的圆柱基体，未含生成肩部的加工结果。球面和孔位保留另见 tests/step-export-colors.test.mjs 与 tests/services-shoulder-native.test.mjs。

## 独立几何检查

使用 Python 3.12、cadquery-ocp 7.9.3.1 和 trimesh 5.1.0。将 matrix.json 的实际路径传给 verify.py。脚本默认重新读取所有交换件，必须开启 Python 断言。对弹簧和圆杆交接的自交检查可能耗时数分钟。仅在核对同一批本地结果时可加 --reuse，要求已通过的独立记录和当前文件 SHA-256 一致。

~~~text
python tests/acceptance122/verify.py geometry-validation-run/matrix.json
~~~

检查实体数量、BRep 有效性、包围盒、体积及自交。开放曲面检查面积，曲线检查长度。面边界、截面和三种分割分别核对子件、共端点、接触长度或面积、无同维重叠。保留 OCCT 对整个组合的原始接触计数。网格核对闭合、绕向、体积、连通分量及三角形数量。独立包围盒使用按需精确测量值，避免将带网格余量的显示框当作加工尺寸。

## 内存和性能对照

在待测版本的仓库根目录分别运行相同的 profile.mjs，参数为上一步输出目录和本次运行名称。脚本在同一个内核实例中连续做 60 次圆角重建、200 次 STEP 导出和 60 次 STEP 导入。每 10 次记录 WASM 线性内存分配量、进程常驻内存和 JS 堆。WASM 线性内存分配量只反映堆容量。对照时使用同一件 subdBody.step、同一机器和 Node 版本，交替测量并报告中位数。

这套检查覆盖每个注册操作至少一个实际正向样件。额外形状、边界条件、失效保护和极限容量仍由专项回归覆盖。
