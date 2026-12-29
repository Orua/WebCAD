# api.modeling.workflows.path-section

# 沿路径的线材或型材

工作流path-section · 长度mm、角度degrees。示例尺寸只用于测试。

目的：用截面和中心路径表达弯线、框环和连续型材。

所需输入：源尺寸/坐标、目标部件、单位、用户指定的结构与要保持的部分；缺失会改变结果时先问清，不能借模板默认。前置状态：当前页面可执行、目标body及revision已知；改形后重查面边，选择集不能代替refs。

方案选择：先识别截面是圆/方/扁带，路径是中心线还是外轮廓；可用已保存截面和路径做profileSweep。显式线弧与非圆截面用curveSweep，可指定路径平面法向。沿程变宽用spine与stations.distribution=arcLength，见[布站与斜平面](api.guide.path-tools)。

容易走错：圆截面转弯外轮廓不能直接当中心路径；方线D扣不能用圆线torus或通用D模板代替。

如何验收：检查截面、路径尺寸、闭合连接和弯曲自交；失败先查源平面和路径断点，不盲目加密。

失败后：先查第一个失败步骤、raw error和已提交内容，再按[诊断表](api.modeling.problems.diagnosis)查证。只修正有证据的原因，不静默换尺寸/孔数/材料。批次非事务，原结果unknown先对账。

工具分支见 agent-routing.json 中对应 modeling.* 路线的 branches。先选择符合来源与几何的分支，再按工具 ID 通过 readLocal({toolIds:[...]}) 或当前页面 getTools 读取完整卡；不要运行旧独立库的加载脚本。例题只解释推理，不构成当前模型已通过的证据。

