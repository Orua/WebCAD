import {deformDialog} from './ui/forms/deform.js';
import {renderDraftReport} from './ui/draft-report.js';
import {showParameterEditor} from './ui/freeform/parameter-editor.js';
import {showBodyResizeDialog,renderBodyResizeProperties} from './ui/body-resize.js';
import {renderBodySurfaceProperties} from './ui/body-surface-properties.js';
import {PUBLIC_EDITION,requireIntegratedCapability} from './edition.js';
import {logoOperationData} from './logo-model.js';
import {setLogoButtonIcon} from './ui/logo-icons.js';
import {humanError} from './error-recovery.js';
import {debugJournal} from './debug-journal.js';
import {showDebugPanel,closeDebugPanel,debugPanelOpen} from './ui/settings/debug-panel.js';
import {showReliefDesignDialog} from './ui/forms/relief-design-dialog.js';
import {isChain,normalizeChainSize,chainLayout} from './quick-models/chain-size.js';
import {hostControlAllowed} from '#webcad-host';
import {legacyReliefParams} from './relief-param-migration.js';
import {vectorIcon,iconButtonContent} from './ui/vector-icon.js';
import {mountModelLibrary} from './ui/model-library-workspace.js';
import {modelLibrary} from './model-library.js';
import {layeredReliefProperties} from './ui/forms/relief-layer-properties.js';
import {showQuickDrawing,showAlignBodies} from './ui/forms/quick-workbench-dialogs.js';
import {showMeshReconstruction} from './ui/forms/mesh-reconstruction.js';
import {askModelInsertion} from './ui/forms/model-insert.js';
import {timelineList} from './document-timeline.js';
import {uiPatternIntent} from './machining-intent.js';
import {showReliefPlateDialog} from './ui/forms/relief-plate-dialog.js';
import {showHeightfieldReliefDialog,showHeightfieldSculptDialog,showMeshBooleanDialog} from './ui/forms/heightfield-relief-dialog.js';
import {showMeshReliefDialog} from './ui/forms/mesh-relief-dialog.js';
import {showReliefDialog} from './ui/forms/relief-dialog.js';
import {showReliefSculptDialog} from './ui/forms/relief-sculpt-dialog.js';
import {showRoundTool} from './ui/forms/round-tool-dialog.js';
import {createVectorImportUI} from './vector-import-ui.js';
import {showLocalCalculation} from './ui/settings/local-calculation.js';
import {showLogoConverterSettings} from './ui/settings/logo-converter-dialog.js';
import {showContourUpgrade} from './ui/forms/contour-upgrade.js';
import {configureSliderJunctionChoice} from './ui/forms/slider-junction-choice.js';
import {printabilityDialog as showprintabilityDialog} from './ui/inspection/printabilityDialog.js';
import {detailDialog} from './ui/forms/details.js';
import {stageReviewDialog} from './ui/inspection/stage-review.js';
import {layoutCheck,showExactRange} from './ui/inspection/layout-check.js';
import {inspectFitDialog as showinspectFitDialog} from './ui/inspection/inspectFitDialog.js';
import {inspectThicknessDialog as showinspectThicknessDialog} from './ui/inspection/inspectThicknessDialog.js';
import {measureRelationDialog as showmeasureRelationDialog} from './ui/inspection/measureRelationDialog.js';
import {showDisplaySettings} from './ui/settings/display-dialog.js';
import {showWorkspaceSettings,applyWorkspaceTheme} from './ui/settings/workspace-settings.js';
import {renderWorkspaceRibbon} from './ui/ribbon/render-ribbon.js';
import { createMessagePresenter, displayMessage } from './message-dialog.js';
import { DISPLAY_DEFAULTS, DISPLAY_PRESETS, DISPLAY_RANGES } from './display-preferences.js';
import { TOOL_CATEGORIES } from './ui-toolbars.js';
import {UI_LAYOUT} from './ui-layout.js';
import {placementPolicy} from './placement-policy.js';
import {localPoint,worldPoint} from './work-frame.js';
import {frameFromThreePoints,rotateLocalFrame} from './frame-orientation.js';
import { TOOL_LABELS } from './tool-labels.js';
import {mechanicalFields,mechanicalNotes,profileSolidIds} from './mechanical-tool-contracts.js';
import {showSurfaceSculpt} from './ui/forms/surface-sculpt-dialog.js';
import {showSurfaceFill,surfaceFillPreviewSummary} from './ui/forms/surface-fill-dialog.js';
import {showFreeformDialog,freeformPreviewSummary,mountConstructionEdit} from './ui/forms/freeform-dialog.js';
import {isSurfaceSolve,mountFittedForm} from './ui/forms/surface-solve.js';
import {showSurfaceAnalysisDialog} from './ui/inspection/surface-analysis-dialog.js';
import {showSlopeContinueDialog} from './ui/inspection/slope-continue-dialog.js';
import {showWorkbenchPanel} from './ui/forms/workbench-panel.js';
import {freeformIds} from './modeling/freeform/freeform-contracts.js';
import {showProfileSolidDialog} from './ui/forms/profile-solid-dialogs.js';
import {showDirectModelingDialog} from './ui/forms/direct-modeling-dialogs.js';
import {mountTapSchematic} from './ui/forms/tap.js';
import {configureChamferOptions,configureDrillPointOptions,packCommonToolOptions} from './ui/forms/common-tool-options.js';
import {showProfileConstraintsDialog} from './ui/forms/profile-constraints-dialog.js';
import {renderConstraintProperties} from './ui/forms/constraint-properties.js';
import { toolDisabledReason } from './tool-state.js';
import { referenceProfileFields, referenceProfileNotes } from './reference-profile-tools.js';
import { requireUIRoute } from './ui-api-coverage.js';
import { METAL_FINISHES } from './metal-materials.js';
import {showMaterialSettings,renderMaterialProperties} from './ui/settings/material-settings.js';
import {formatBodyCount} from './count-summary.js';
import { QUICK_MODELS, QUICK_MODEL_VISIBLE_KINDS } from './quick-models.js';
import { quickModelIcon } from './quick-model-icons.js';
import {modelPreview} from './ui/model-preview.js';
import { mountAIPanel } from './ai-panel.js';
import { createLogoImportUI } from './browser-logo-input.js';

import { createDimensionCalculator } from './parameter-calculator-ui.js';
import { mountProfileEditor } from './profile-editor-ui.js';
import { mountPositionTable } from './position-table.js';
import { inspectProfileModel } from './profile-inspection.js';
import { usesDiameter, displayDimension, geometryDimensions } from './dimension-adapter.js';
import {featureImpact} from './feature-dependencies.js';
import {suppressionPlan} from './feature-suppression.js';
import {formatSubdDetailReport,mountSubdDetail} from './ui/subd-detail-fields.js';
import {mountCageTemplates,subdEditValue} from './ui/subd-template-fields.js';
import {isPathTool, mountPathForm, mountPatternSource, profileFields} from './ui/forms/path-tools.js';
import { advancedFields, advancedNotes } from './advanced-tool-fields.js';
import { referenceFields, referenceNotes } from './reference-tool-fields.js';
import { addAdvancedField, readAdvancedJson } from './advanced-form-fields.js';
import { t, getLanguage, setLanguage, addTranslations, watchTranslations } from './i18n.js';
export { t } from './i18n.js';
addTranslations({
 '槽总长须大于或等于槽宽':'Overall slot length must be at least the slot width','创建':'Create','加工':'Modify','快速开始':'Start','布尔运算':'Boolean','孔与槽':'Holes & slots','面与边':'Faces & edges','拆分':'Separate','交互手柄':'Interactive transform','标准视角':'Standard views','显示方式':'Display','投影':'Projection','显示辅助':'Display aids','网格':'Grid','几何吸附':'Geometry snap',
 '清除选择':'Clear selection','外观与尺寸':'Appearance & dimensions','正在计算，请稍候':'Computing, please wait','建模内核尚未就绪':'Modeling kernel is not ready','按 Ctrl 或 Shift 依次选择至少两个实体':'Ctrl or Shift-select at least two bodies in order','此工具需要恰好选择一个实体':'Select exactly one body for this tool','请先选择要删除的实体':'Select bodies to remove','切换到选面，然后选择一个平面':'Switch to Face and select exactly one planar face','切换到选面，选择需要移除的开口面':'Switch to Face and select the opening faces to remove','请选择包含多个实体的复合体':'Select a compound containing multiple solids','请先创建或打开模型':'Create or open a model first',
 '从快捷模型、基本实体或打开 STEP 开始':'Start with a quick model, primitive, or open a STEP file','选择实体后可加工；Ctrl / Shift 多选':'Select a body to modify; Ctrl / Shift to select multiple','已选多个实体：可进行布尔运算或删除；其他加工请只选一个':'Multiple bodies: Boolean or delete; select one for other modifications','已选面：可打孔、面拉伸或抽壳':'Faces selected: drill, push/pull or shell','已选边：圆角和倒角仅处理这些边':'Edges selected: fillet and chamfer affect these edges only','已选一个实体：可加工、变换或编辑参数':'One body selected: modify, transform or edit parameters','正在编辑历史步骤；应用后会重建后续模型':'Editing a history step; applying rebuilds the dependent model',
 '相减顺序：先选保留主体，再选切除刀具':'Subtract in selection order: target first, then cutters','选面后移除开口面并生成壁厚':'Select opening faces to remove, then define wall thickness','选择指定边，或明确勾选全部边':'Fillet selected edges, or all edges when no edges are selected','选择指定边，或明确勾选全部边':'Modify selected edges, or all edges when none are selected','绘制闭合轮廓，随后拉伸成实体':'Draw a closed profile, then extrude it','在选定平面上向实体内部打孔':'Drill inward from the selected planar face','沿选定平面的法向增加或切除材料':'Add or cut material along the planar face normal'
});
addTranslations({"选择":"Select","移动":"Move","位置方式":"Position mode","相对位移":"Relative offset","绝对位置（包围盒中心）":"Absolute position (bounding-box center)","孔中心 X（全局）":"Hole center X (world)","孔中心 Y（全局）":"Hole center Y (world)","孔中心 Z（全局）":"Hole center Z (world)","X 位移 / 目标坐标":"X offset / target","Y 位移 / 目标坐标":"Y offset / target","Z 位移 / 目标坐标":"Z offset / target","目标中心 X":"Target center X","目标中心 Y":"Target center Y","目标中心 Z":"Target center Z","明确处理全部边":"Apply to all edges explicitly","请先选边，或明确勾选全部边。":"Select edges, or explicitly choose all edges.","选择指定边，或明确勾选全部边":"Select specific edges, or explicitly choose all edges","选择实体，关闭移动或旋转手柄":"Select bodies and turn off transform handles","先用鼠标点击平面的孔中心，再打开工具。下方显示点击位置的全局 X、Y、Z，可精确修改；孔中心必须位于所选平面内。先预览再确认。":"Click the hole center on a planar face first. Edit the picked world X/Y/Z below; the center must lie inside the selected face. Preview before applying.","相对位移：输入 X、Y、Z 移动量。绝对位置：将实体包围盒中心放到指定全局坐标。旋转和缩放以全局原点为基点；单位 mm / °。":"Relative offset: enter X/Y/Z movement. Absolute position: place the bounding-box center at the world coordinates. Rotation and scaling use the world origin; units mm / degrees.","保留原实体，并按全局 X、Y、Z 位移创建副本；旋转和缩放以全局原点为基点。":"Keep the source and copy using world X/Y/Z offsets. Rotation and scaling use the world origin.","沿经过全局原点的坐标平面镜像：YZ 为 X=0，XZ 为 Y=0，XY 为 Z=0；保留原实体。":"Mirror about a world-origin plane: YZ is X=0, XZ is Y=0, XY is Z=0. Keep the original.","先切换到边并选择需要倒圆的边；如需整件处理，请明确勾选全部边。半径过大可能无法生成。":"Select the edges to fillet, or explicitly choose all edges. Excessive radius may fail.","先切换到边并选择需要倒角的边；如需整件处理，请明确勾选全部边。":"Select the edges to chamfer, or explicitly choose all edges.","平面位置是全局坐标：XY 对应 Z，XZ 对应 Y，YZ 对应 X。分割保留两侧实体，结果为复合体。":"Plane position is a world coordinate: XY uses Z, XZ uses Y, YZ uses X. Keep both sides as a compound.","围绕指定全局 X、Y、Z 轴心和轴方向复制实体。数量包含原件；360° 均匀环绕，部分角度包含起点与终点；结果作为一个复合实体保存。":"Copy about the specified world X/Y/Z center and axis. Count includes the original. Full 360 degrees spaces evenly; partial angles include both ends. Save as a compound."});
addTranslations({'长方体从全局原点沿正 X、Y、Z 方向生成；创建后使用移动设置具体位置。':'Create from the world origin along positive X/Y/Z. Use Move afterward to set its position.','底面圆心位于全局原点，沿正 Z 方向生成；创建后使用移动设置具体位置。':'Base center is at the world origin; extend along positive Z. Use Move afterward to set its position.','球心位于全局原点；创建后使用移动设置具体位置。':'Sphere center is at the world origin. Use Move afterward to set its position.','圆环中心位于全局原点，轴向为 Z；创建后使用移动设置具体位置。':'Torus center is at the world origin, with axis Z. Use Move afterward to set its position.','面中心局部 X 偏移':'Local X offset from face center','面中心局部 Y 偏移':'Local Y offset from face center'});
addTranslations({'尺寸沿来源局部 XYZ；启用工作基准时，底面中心放在当前基准。':'Dimensions follow source-local XYZ; with the work frame enabled, the bottom center is placed at the current frame.','底面圆心是来源局部基点；启用工作基准时放在当前基准，轴向跟随基准 Z。':'The base center is the source-local anchor; with the work frame enabled it is placed at the current frame and its axis follows frame Z.','球心是来源局部基点；启用工作基准时放在当前基准。':'The sphere center is the source-local anchor; with the work frame enabled it is placed at the current frame.','圆环中心是来源局部基点；启用工作基准时放在当前基准，轴向跟随基准 Z。':'The torus center is the source-local anchor; with the work frame enabled it is placed at the current frame and its axis follows frame Z.','输入刀具起点、轴和深度；启用工作基准时坐标与轴向按局部框架解释，否则按世界坐标。刀具必须与选中实体相交。':'Enter the cutter start point, axis and depth. With the work frame enabled, coordinates and axis use its local frame; otherwise they use world coordinates. The cutter must intersect the selected body.','完整使用手册':'Full user guide','9. 多位置打孔：先选择实体，输入 1 至 100 个钻孔起点；启用工作基准时按局部坐标，否则按世界坐标。':'9. Multiple holes: select a body and enter 1–100 cutter start points. Work-frame mode uses local coordinates; otherwise world coordinates.'});
const names = {spatialLine:'空间直线',resizeBody:'实体尺寸',debug:'Debug',materialSettings:'材料密度与重量',...TOOL_LABELS,reliefDesign:'浮雕设计草稿',transform:'变换',moveTool:'移动',rotateTool:'旋转',copy:'克隆',copySelection:'复制',pasteSelection:'黏贴',sketch:'绘制草图',new:'新建',open:'打开',importAtFrame:'定位导入',replaceExactImport:'替换所选导入件',save:'保存工程',saveEditable:'保存可重算工程',export:'导出',parameters:'命名参数',precisionSettings:'尺寸与角度精度',themeSettings:'风格',snapSettings:'拖动吸附',languageSettings:'语言',agentGuide:'Agent 配置',quickModel:'快捷模型',help:'使用帮助',displayPreferences:'渲染设置',localCalculation:'本地计算设置',logoFileSettings:'标志文件转换',inspectPrintability:'成型检查',inspectFit:'干涉 / 间隙',inspectThickness:'指定位置壁厚',inspectDraft:'拔模检查',measureRelation:'关系测量',section:'剖切',screenshot:'截图',measure:'测量',jsWorkbenchSolid:'脚本工作台',workbenchPanel:'脚本工作台',scriptWorkbench:'脚本工作台'};
addTranslations({'面贴合 / 轴对齐':'Face mate / axis align','来源点（世界坐标）':'Source point (world)','来源轴（世界方向）':'Source axis (world)','来源面内方向（世界方向）':'Source in-plane direction (world)','目标点（基准局部）':'Target point (frame local)','目标轴（基准局部）':'Target axis (frame local)','目标面内方向（基准局部）':'Target in-plane direction (frame local)','轴向关系':'Axis relation','同向':'Same direction','反向':'Opposite direction','沿目标轴间隙 mm':'Gap along target axis (mm)','面内扭转角 °':'In-plane twist (degrees)','sourcePoint':'Source point','sourceAxis':'Source axis','sourceUp':'Source in-plane direction','targetPoint':'Target point','targetAxis':'Target axis','targetUp':'Target in-plane direction'});
function configureBadgeForm(form){for(const option of form.elements.side.options)option.textContent=option.value==='single'?'单面':'双面（两侧各半）';for(const option of form.elements.direction.options)option.textContent=option.value==='1'?'沿法向':'反向';const update=()=>{form.elements.direction.closest('label').hidden=form.elements.side.value==='double';};form.elements.side.addEventListener('change',update);update();}
const fields = {
 badge:[['thicknessMm','总厚度 mm',2,'positive'],['side','增厚方式','single',['single','double']],['direction','单面方向','1',['1','-1']],['radiusMm','R 角 mm（0 = 自动）',0,'nonnegative']],
 reliefShoulder:[['widthMm','肩部过渡宽度 mm',.3,'positive'],['endProtectionMm','两端保留长度 mm',.3,'positive'],['endPolicy','端部处理','retained-step-with-planar-caps',['retained-step-with-planar-caps']]],
 round:[['mode','处理方式','auto',['auto','edge','end']],['strength','边缘圆润程度',.5,'positive']],
 roundEnd:[['axis','杆身延伸轴','Y',['X','Y','Z']],['direction','端头朝向','1',['1','-1']],['profileAxis','截面厚度轴','Z',['X','Y','Z']],['depthMm','端部重建深度 mm',1.5,'positive']],
  profileOffset:[['distanceMm','等距偏移 mm',2,'positive'],['side','偏移方向','inside',['inside','outside']],['join','转角连接','intersection',['intersection','round']],['output','结果','band',['band','face','wire']]],
  profileExtrude:profileFields,
 vectorProfile:[['output','生成类型','solid',['solid','face']],['height','拉伸高度（负数反向）',5,'nonzero'],['plane','草图平面','XY',['XY','XZ','YZ']],['x','轮廓中心 X',0],['y','轮廓中心 Y',0],['z','轮廓中心 Z',0],['scale','轮廓比例',1,'positive'],['angle','平面内旋转角',0]],
 arcProfile:[['outer','外轮廓连续线弧 JSON','[{"type":"line","points":[[0,0],[10,0]]},{"type":"line","points":[[10,0],[10,5]]},{"type":"line","points":[[10,5],[0,5]]},{"type":"line","points":[[0,5],[0,0]]}]','json'],['holes','孔轮廓数组 JSON','[]','json'],['height','拉伸高度（负数反向）',3,'nonzero']],
 logo:[['pointX','放置点 X（全局）',''],['pointY','放置点 Y（全局）',''],['pointZ','放置点 Z（全局）',''],['mode','LOGO 加工方式','engrave',['engrave','emboss']],['projectionMode','加工范围','singleFace',['singleFace','connectedFaces']],['depth','凹凸深度（须确认）','','positive'],['draftAngle','脱模斜度（°）',0,'nonnegative'],['scale','LOGO 比例',1,'positive'],['angle','LOGO 旋转角',0],['offsetX','放置点局部 X 偏移',0],['offsetY','放置点局部 Y 偏移',0],['mirrorX','水平镜像',false,'boolean']],
 slot:[['length','槽总长',20,'positive'],['width','槽宽',6,'positive'],['depth','切入深度',5,'positive'],['x','起点 X',0],['y','起点 Y',0],['z','起点 Z',0],['axis','切入轴','Z',['X','Y','Z']],['direction','切入方向','1',['1','-1']],['angle','槽旋转角',0]],
 multiHole:[['radius','孔半径',2.5,'positive'],['depth','孔深',10,'positive'],['axis','钻孔轴','Z',['X','Y','Z']],['direction','钻孔方向','1',['1','-1']],['points','钻孔起点列表','10,10,0\n30,10,0','holePoints3']],
 multiPocket:[['depth','统一切入深度',0.5,'positive'],['axis','切入轴','Z',['X','Y','Z']],['direction','切入方向','-1',['1','-1']],['pockets','凹槽列表 JSON','[{"x":10,"y":10,"z":3,"width":6,"height":4},{"x":25,"y":10,"z":3,"width":6,"height":4,"cornerRadius":0.5}]','json']],
 multiBoss:[['radius','凸台半径',2,'positive'],['height','凸台高度',3,'positive'],['axis','凸台轴','Z',['X','Y','Z']],['direction','生成方向','1',['1','-1']],['points','底面中心列表','10,10,3\n30,10,3','bossPoints3']],
 tap:[['pointX','孔中心 X（全局）',''],['pointY','孔中心 Y（全局）',''],['pointZ','孔中心 Z（全局）',''],['threadSize','螺牙规格','M3',['M2','M2.5','M3']],['depthMm','攻牙深度 mm',4,'positive']],
 faceHole:[['pointX','孔中心 X（全局）',''],['pointY','孔中心 Y（全局）',''],['pointZ','孔中心 Z（全局）',''],['radius','孔半径',2.5,'positive'],['depth','孔深',10,'positive'],['through','贯穿实体',false,'boolean'],['followFace','孔心跟随外平面（沿法向）',false,'boolean']],
 faceExtrude:[['height','拉伸高度（负数反向）',5,'nonzero']],
 sweep:[['profile','轮廓','circle',['circle','rectangle']],['radius','轮廓半径',2,'positive'],['width','轮廓宽度',4,'positive'],['depth','轮廓深度',4,'positive'],['points','折线路径','0,0,0\n0,0,20\n15,0,30','points3']],
 loft:[['profile','轮廓','circle',['circle','rectangle']],['radius','轮廓半径',10,'positive'],['width','轮廓宽度',20,'positive'],['depth','轮廓深度',15,'positive'],['endRadius','末截面半径',5,'positive'],['endWidth','末截面宽度',10,'positive'],['endDepth','末截面深度',8,'positive'],['height','截面距离',30,'positive'],['offsetX','末截面 X 偏移',0],['offsetY','末截面 Y 偏移',0]],
 split:[['plane','分割平面','XY',['XY','XZ','YZ']],['offset','平面位置',0]],
 extractSolid:[['solidIndex','实体索引（从 0 开始）',0,'integer'],['keepOriginal','保留原复合体',true,'boolean']],
 section:[['axis','轴方向','Z',['X','Y','Z']],['position','平面位置',0],['enabled','启用',true,'boolean']],
 hole:[['radius','孔半径',2.5,'positive'],['depth','孔深',10,'positive'],['x','起点 X',0],['y','起点 Y',0],['z','起点 Z',0],['axis','钻孔轴','Z',['X','Y','Z']],['direction','钻孔方向','1',['1','-1']]],
  holeWizard:[['drillPoint','盲孔底部','flat',['flat','angled']],['drillPointAngleDeg','钻尖包含角 °',118],['depthReference','孔深基准','cylindricalLength',['cylindricalLength','tipDepth']],['kind','孔型','plain',['plain','counterbore','countersink']],['diameterMm','小孔直径 Ø mm',4,'positive'],['depthMm','盲孔深度 mm',6,'positive'],['through','贯穿',false,'boolean'],['recessDiameterMm','沉孔/沉头大直径 Ø mm',7,'positive'],['recessDepthMm','圆柱沉孔深度 mm',2,'positive'],['includedAngleDeg','锥体包含角 °',90,'positive'],['x','孔入口 X',10],['y','孔入口 Y',10],['z','孔入口 Z',10],['axis','钻孔轴','Z',['X','Y','Z']],['direction','钻孔方向','-1',['1','-1']]],
  draftFaces:[['faceIds','待拔模四个侧面 ID','[0,1,2,3]','json'],['neutralFaceId','固定底面 ID',4,'integer'],['pullDirection','拉出方向向量','[0,0,1]','json'],['angleDeg','向内拔模角度 °',2,'positive']],
 linearPattern:[['outputMode','阵列结果','compound',['compound','fuse']],['count','数量（包含原件）',3,'count'],['dx','每步 X 位移',30],['dy','每步 Y 位移',0],['dz','每步 Z 位移',0]],
 circularPattern:[['outputMode','阵列结果','compound',['compound','fuse']],['count','数量（包含原件）',6,'count'],['angle','分布角度',360,'angle'],['axis','旋转轴方向','Z',['X','Y','Z']],['cx','轴心 X',0],['cy','轴心 Y',0],['cz','轴心 Z',0]],
 box:[['width','宽度',40,'positive'],['depth','深度',20,'positive'],['height','高度',10,'positive']],
 cylinder:[['radius','半径',10,'positive'],['height','高度',30,'positive']],sphere:[['radius','半径',15,'positive']],
 cone:[['radius1','底部半径',15,'nonnegative'],['radius2','顶部半径',0,'nonnegative'],['height','高度',30,'positive']],
 torus:[['majorRadius','主半径',20,'positive'],['minorRadius','管半径',5,'positive']],
 extrude:[['profile','轮廓','rectangle',['rectangle','circle','polygon','roundedRectangle','arc']],['cornerRadius','外轮廓圆角',3,'nonnegative'],['startAngle','起始角',0],['endAngle','结束角',90],['closure','封闭方式','sector',['sector','segment']],['plane','草图平面','XY',['XY','XZ','YZ']],['width','轮廓宽度',30,'positive'],['depth','轮廓深度',20,'positive'],['radius','轮廓半径',10,'positive'],['points','多边形顶点','0,0\n30,0\n30,20\n0,20','points'],['height','拉伸高度（负数反向）',10,'nonzero']],
 revolve:[['profile','轮廓','rectangle',['rectangle','circle','polygon']],['plane','草图平面','XY',['XY','XZ','YZ']],['width','轮廓宽度',10,'positive'],['depth','轮廓深度',20,'positive'],['radius','轮廓半径',5,'positive'],['points','多边形顶点','0,0\n10,0\n10,20\n0,20','points'],['offset','距旋转轴',15,'nonnegative'],['angle','旋转角度',360,'angle']],
 transform:[['positionMode','位置方式','relative',['relative','absolute']],['x','X 位移 / 目标坐标',0],['y','Y 位移 / 目标坐标',0],['z','Z 位移 / 目标坐标',0],['rx','绕 X 轴旋转',0],['ry','绕 Y 轴旋转',0],['rz','绕 Z 轴旋转',0],['scale','等比缩放',1,'positive']],
 copy:[['x','X 位移',50],['y','Y 位移',0],['z','Z 位移',0],['rx','绕 X 轴旋转',0],['ry','绕 Y 轴旋转',0],['rz','绕 Z 轴旋转',0],['scale','等比缩放',1,'positive']],
 mirror:[['plane','镜像平面','YZ',['YZ','XZ','XY']],['offsetMm','平面坐标偏置 mm',0],['keepOriginal','保留原件（创建镜像副本）',false,'boolean']],rounding:[['mode','模式','constant',['constant','variable','width']],['radiusMm','标准 R · mm',0.5,'positive'],['propagateTangent','沿相切锐边链延续（先预览完整范围）',true,'boolean'],['radiusStartMm','变 R 起点 · mm',0.5,'positive'],['radiusEndMm','变 R 终点 · mm',1.5,'positive'],['stationRows','变 R 中间站点 s,R · mm','','stationRows'],['chainDirection','变 R 边方向','forward',['forward','reverse']],['widthAMm','A 侧接合宽度 · mm',1,'positive'],['widthBMm','B 侧接合宽度 · mm',1,'positive'],['allEdges','处理整个实体的全部锐边',false,'boolean'],['excludeEdgeIds','排除的源边序号','','edgeIds']],fillet:[['radius','圆角半径',0.3,'positive'],['allEdges','处理整个实体的全部边',false,'boolean']],chamfer:[['mode','倒角方式','equalDistance',['equalDistance','twoDistances','distanceAngle']],['distance2','另一侧距离 mm',0.5,'positive'],['angleDeg','相对支撑面角度 °',45],['flipDirection','交换两侧支撑方向',false,'boolean'],['distance','倒角距离',0.3,'positive'],['allEdges','处理整个实体的全部边',false,'boolean']],shell:[['thickness','壁厚（正值向内，负值向外）',1,'nonzero']]
};
const choiceNames={fitted:'采样拟合',exactRegular:'规则面精确转换',adaptive:'按误差自适应加密','retained-step-with-planar-caps':'保留阶梯端帽（G0）',newBody:'新建实体',join:'加料合并',cut:'切除',intersect:'保留交集',distance:'指定距离',throughSelected:'贯穿所选实体',toPlane:'到指定平面',rectangle:'矩形',circle:'圆形',polygon:'多边形',roundedRectangle:'圆角矩形',arc:'圆弧',sector:'扇形',segment:'弓形','1':'轴正方向','-1':'轴负方向'};
 Object.assign(choiceNames,{compound:'独立实体组合',fuse:'融合为单实体',equalDistance:'等距离',twoDistances:'双距离',distanceAngle:'距离加角度',flat:'平底',angled:'钻尖锥底',cylindricalLength:'圆柱段长度（钻尖另加）',tipDepth:'入口到钻尖总深度'});
const legacyRoundingFields=fields.rounding;
const legacyUnifiedRoundingFields=[['sizeMm','圆润大小 · mm',0.5,'positive']];
fields.rounding=[['strength','打磨强度 · 比例（0 < 比例 ≤ 1）',1,'ratio']];
Object.assign(choiceNames,{adaptiveSmooth:'光顺加密',adaptiveStrict:'严格光顺加密'});
Object.assign(choiceNames,{singleFace:'单面 · 法向等深',connectedFaces:'跨相连面 · 投影凹刻',constant:'标准 R',variable:'变 R',width:'宽圆润',forward:'沿源边方向',reverse:'反向'});
Object.assign(fields,advancedFields);
Object.assign(fields,referenceFields); Object.assign(advancedNotes,referenceNotes);
Object.assign(fields,referenceProfileFields); Object.assign(advancedNotes,referenceProfileNotes);
Object.assign(fields,mechanicalFields);Object.assign(advancedNotes,mechanicalNotes);
Object.assign(choiceNames,{external:'外螺纹',internal:'内螺纹',intersection:'尖角连接',round:'圆弧连接',transformed:'保持变换',right:'直角过渡'});
Object.assign(choiceNames,{shell:'曲面壳（未封口）',spline:'样条逼近'});
Object.assign(choiceNames,{solid:'实体',face:'平面'});
addTranslations({'脱模斜度（°）':'Draft angle (degrees)','默认脱模斜度 7°，0° 为直壁；凹字向底部收窄，凸字向顶部收窄，承载面处轮廓保持原尺寸。':'Default draft is 7 degrees; 0 gives straight walls. Engraving narrows toward the bottom, embossing toward the top; the contour at the supporting face stays unchanged.'});
addTranslations({'导入路径':'Import paths','生成类型':'Generate','实体':'Solid','平面':'Face','轮廓中心 X':'Profile center X','轮廓中心 Y':'Profile center Y','轮廓中心 Z':'Profile center Z','轮廓比例':'Profile scale','平面内旋转角':'Rotation in plane','导入 .logo.json 标准闭合轮廓，直接生成面或实体。轮廓包围盒中心放置于指定全局 XYZ；平面内缩放和旋转围绕此中心。':'Import or paste closed vector paths to create faces or solids. Place the profile bounding-box center at world XYZ; scale and rotate about this center.','请先导入或粘贴有效的闭合路径。':'Import or paste valid closed paths first.','独立路径成型，可修改平面、位置、比例及生成类型。':'Independent profile; edit its plane, position, scale and output type.'});

Object.assign(choiceNames,{relative:'相对位移',absolute:'绝对位置（包围盒中心）',engrave:'凹字 / 刻入',emboss:'凸字 / 浮雕'});
addTranslations({'LOGO':'Logo','LOGO 加工方式':'Logo operation','凹凸深度（核对尺寸）':'Depth (verify dimension)','LOGO 比例':'Logo scale','LOGO 旋转角':'Logo rotation','面内 X 偏移':'Face X offset','面内 Y 偏移':'Face Y offset','水平镜像':'Mirror horizontally','凹字 / 刻入':'Engrave / recessed','凸字 / 浮雕':'Emboss / raised','导入 LOGO 轮廓':'Import logo contours','选择 .logo.json':'Choose .logo.json','仅支持选中平面的凹凸加工；曲面环绕暂不支持。':'Engraving and embossing support planar faces only. Curved-surface wrapping is not supported.','请使用原 DWG 中经核对的闭合 LOGO 轮廓，不得用客户栏文字替代。':'Use verified closed logo contours from the original DWG, not text from the customer title-block field.','默认深度 0.2 mm 仅为示例，实际尺寸、比例与方向请在加工前核对。':'The default depth of 0.2 mm is an example. Verify actual dimensions, scale and orientation before applying.','请先导入有效的 .logo.json 文件。':'Import a valid .logo.json file first.','LOGO 文件必须为 .logo.json，且不超过 2 MB。':'Choose a .logo.json file no larger than 2 MB.','LOGO JSON 格式无效。':'Invalid logo JSON.','LOGO 文件须为 webcad-logo v1，单位 mm。':'The file must use webcad-logo v1 with mm units.','LOGO 缺少名称、来源或有效尺寸。':'The logo is missing its name, source or valid size.','LOGO 必须包含有效的闭合轮廓。':'The logo must contain valid closed contours.','LOGO 坐标必须是有限的二维数值，且闭合轮廓面积不能为零。':'Logo coordinates must be finite 2D numbers; closed contours must have nonzero area.','文件名':'File name','轮廓尺寸':'Contour dimensions','文件标注尺寸':'Declared dimensions','填充区域':'Filled regions','闭合轮廓数':'Closed contours','来源':'Source','仅显示导入轮廓；加工位置以三维预览为准。':'This view shows imported contours only. Use the 3D preview to verify placement.','在一个选定平面上导入闭合 LOGO 轮廓并凹刻或凸起':'Import closed logo contours to engrave or emboss on one selected planar face'});
addTranslations({'选择 .logo.json / SVG / DXF / DWG / PDF / AI':'Choose .logo.json / SVG / DXF / DWG / PDF / AI','识别轮廓 / Inspect':'Inspect contours','页码必须是大于等于 1 的整数。':'Page must be an integer of 1 or greater.','毫米 / native unit 必须为正数。':'Millimeters per native unit must be positive.','请输入有效的范围：xmax > xmin 且 ymax > ymin。':'Enter a valid range: xmax > xmin and ymax > ymin.','本机服务未提供 LOGO 转换接口（404）。请重启本机 WebCAD 服务；Vite 开发服务器不能转换这些文件。':'The local service has no LOGO conversion endpoint (404). Restart the local WebCAD service; the Vite dev server cannot convert these files.','本机 LOGO 转换失败':'Local logo conversion failed','本机服务返回了无效的轮廓识别结果。':'The local service returned invalid contour inspection data.','LOGO 源文件不能超过 20 MiB。':'Logo source files must be 20 MiB or smaller.','LOGO JSON 必须不超过 2 MiB。':'Logo JSON files must be 2 MiB or smaller.','无法读取所选本地文件。':'Could not read the selected local file.','请先识别矢量轮廓。':'Inspect vector contours first.','本机服务未返回可用的 LOGO 数据。':'The local service returned no usable logo data.','页码':'Page','选全部 / Select all':'Select all','提取所选轮廓 / Extract selection':'Extract selection','当前选区：—':'Selection: —'});
addTranslations({'保留原复合体':'Keep source compound','贯穿实体':'Through body','末截面半径':'End radius','末截面宽度':'End width','末截面深度':'End depth','末截面 X 偏移':'End X offset','末截面 Y 偏移':'End Y offset','分割平面':'Split plane','截面尺寸按字段定义。内尺寸、外尺寸和线径不同，请核对后生成。':'Dimensions follow the field definitions. Check inner dimensions, outer dimensions and section sizes before creating.','面操作需要先选择一个平面。':'Select a planar face before using face tools.','由两个平行 XY 截面生成实体。':'Create a solid between two parallel XY sections.','沿三维折线路径扫掠截面。路径转折过急或自交时可能失败。':'Sweep a profile along a 3D polyline. Sharp turns and self-intersections may fail.','分割保留平面两侧的实体，结果是一个复合体。':'Split keeps solids on both sides as a compound.','索引从 0 开始。可保留原复合体并提取副本，或仅保留指定实体；操作可撤销。':'Index starts at 0. Keep the source compound for a copy, or retain only the extracted solid. The operation can be undone.','视图剖切仅影响显示，不修改导出几何。':'View sectioning only changes the display, not exported geometry.'});
addTranslations({'长圆槽':'Capsule slot','槽总长':'Overall slot length','槽宽':'Slot width','切入深度':'Cut depth','切入轴':'Cut axis','切入方向':'Cut direction','槽旋转角':'Slot rotation','总长包含两端半圆；总长须不小于槽宽。起点是刀具入口中心。Z 轴长边沿 X，X 轴沿 Y，Y 轴沿 Z；角度绕正切入轴按右手旋转。':'Overall length includes both semicircles and must be at least the width. Start is the cutter entry center. Long direction: Z axis uses X, X uses Y, Y uses Z. Rotation follows the right-hand rule around the positive cut axis.'});
 const symbols={rounding:'◜',autoRound:"◉",smoothTransition:'∿',box:'▱',cylinder:'▥',sphere:'◉',cone:'△',torus:'◎',extrude:'↥',revolve:'⟳',sketch:'✎',sketchProfile:'✎',profileOffset:'⇆',profileRepair:'✦',profileExtrude:'↥',transform:'✥',copy:'⧉',mirror:'◧',union:'∪',cut:'−',intersect:'∩',fillet:'◜',chamfer:'◩',shell:'▣',hole:'⊙',multiHole:'⠿',slot:'⊖',linearPattern:'⋮',circularPattern:'⁙',remove:'⌫'};
symbols.multiPocket='▤';
symbols.multiBoss='◉';
addTranslations({'批量圆柱凸台':'Multiple cylindrical bosses','凸台半径':'Boss radius','凸台高度':'Boss height','凸台轴':'Boss axis','生成方向':'Growth direction','底面中心列表':'Boss base centers','每行一组 X,Y,Z，共 1 至 64 个凸台底面中心；每个凸台必须与主体连成单一实体并增加材料。':'One world XYZ base center per line, 1–64 bosses. Each boss must fuse into one solid and add material.'});
addTranslations({'每个凹槽用全局 XYZ 指定刀具入口中心。切入轴 Z 时宽/高沿 X/Y；轴 X 时沿 Y/Z；轴 Y 时沿 Z/X。cornerRadius 可省略或为 0；每个凹槽都必须实际去除材料。':'Each pocket uses a world XYZ cutter start center. Width/height directions: Z axis X/Y, X axis Y/Z, Y axis Z/X. cornerRadius is optional or zero. Every pocket must remove material.'});
addTranslations({'批量矩形凹槽':'Multiple rectangular pockets','统一切入深度':'Shared cut depth','凹槽列表 JSON':'Pocket list JSON','每个凹槽用全局 XYZ 指定刀具入口中心，宽沿 X、高沿 Y；从 XY 平面沿 Z 正向或反向切入。cornerRadius 可省略或为 0。每个凹槽都必须实际去除材料。':'Each world XYZ is a pocket cutter start center. Width follows X, height Y; cut along signed Z. cornerRadius is optional or zero. Every pocket must remove material.'});

Object.assign(symbols,{group:'▣',explode:'▦',vectorProfile:'◇',arcProfile:'◠',logo:'Aa',quickModel:'▦',sweep:'↝',loft:'⋈',split:'◫',extractSolid:'▧',faceHole:'⊡',faceExtrude:'↦',gizmoTranslate:'✥',gizmoRotate:'⟲',gizmoOff:'⊗'});
function element(tag,attrs={},text){const el=document.createElement(tag);for(const [k,v]of Object.entries(attrs)){if(k==='class')el.className=v;else el.setAttribute(k,v);}if(text!==undefined)el.textContent=text;return el;}
function button(text,action,className=''){const b=element('button',{type:'button',class:className},text);const symbols={'×':['close',''],'↶ 撤销':['undo','撤销'],'↷ 重做':['redo','重做'],'↶':['undo','']};if(symbols[text]){iconButtonContent(b,...symbols[text]);if(text==='×')b.setAttribute('aria-label','关闭');else if(symbols[text][1])b.setAttribute('aria-label',symbols[text][1]);}b.addEventListener('click',action);return b;}
export function validateLogoDocument(data){
 if(!data||data.type!=='webcad-logo'||data.version!==1||data.units!=='mm')throw new Error('LOGO 文件须为 webcad-logo v1，单位 mm。');
 const dimensions=Array.isArray(data.sizeMm)?data.sizeMm:[data.sizeMm?.width,data.sizeMm?.height];
 if(typeof data.name!=='string'||!data.name.trim()||!data.source||!['string','object'].includes(typeof data.source)||dimensions.length!==2||dimensions.some(n=>typeof n!=='number'||!Number.isFinite(n)||n<=0))throw new Error('LOGO 缺少名称、来源或有效尺寸。');
 if(!Array.isArray(data.regions)||!data.regions.length)throw new Error('LOGO 必须包含有效的闭合轮廓。');
 const ring=points=>{if(!Array.isArray(points)||points.length<3||points.some(p=>!Array.isArray(p)||p.length!==2||p.some(n=>typeof n!=='number'||!Number.isFinite(n))))throw new Error('LOGO 坐标必须是有限的二维数值，且闭合轮廓面积不能为零。');let area=0;for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length];area+=a[0]*b[1]-b[0]*a[1];}if(!Number.isFinite(area)||Math.abs(area)<1e-12)throw new Error('LOGO 坐标必须是有限的二维数值，且闭合轮廓面积不能为零。');return points.map(p=>[p[0],p[1]]);};
 const regions=data.regions.map(region=>{if(!region||!Array.isArray(region.holes??[]))throw new Error('LOGO 必须包含有效的闭合轮廓。');return {outer:ring(region.outer),holes:(region.holes||[]).map(ring)};});
 return {name:data.name.trim(),source:data.source,sizeMm:data.sizeMm,regions};
}
function logoSummary(logo,profile=false){
 const box=element('div',{class:'logo-summary'}),info=element('dl',{class:'logo-facts'});let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity,loops=0;
 for(const region of logo.regions||[])for(const ring of [region.outer,...(region.holes||[])]){loops++;for(const [x,y]of ring){minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}}
 const width=maxX-minX,height=maxY-minY,declared=Array.isArray(logo.sizeMm)?logo.sizeMm:[logo.sizeMm?.width,logo.sizeMm?.height];
 for(const [label,value]of [['名称',logo.name||(profile?'路径轮廓':'LOGO')],['轮廓尺寸',`${width.toFixed(3)} × ${height.toFixed(3)} mm`],['文件标注尺寸',declared.every(Number.isFinite)?`${declared[0]} × ${declared[1]} mm`:'—'],['填充区域',String(logo.regions?.length||0)],['闭合轮廓数',String(loops)],['来源',typeof logo.source==='string'?logo.source:(logo.source?.fileName||logo.source?.name||logo.source?.original?.fileName||logo.source?.kind||'—')]]){info.append(element('dt',{},label),element('dd',{'data-no-translate':''},value));}
 const provenance=logo.source?.original||logo.source,report=provenance?.conversionReport||provenance?.conversion;if(report){for(const [label,value]of [['复核状态',provenance.reviewed===true?'已确认轮廓':'待人工核对轮廓和尺寸'],['曲线离散公差',report.requestedToleranceMm===undefined?'—':report.requestedToleranceMm+' mm'],['接线公差',provenance.joinToleranceMm===undefined?'—':provenance.joinToleranceMm.toFixed(6)+' mm'],['来源重建误差',report.sourceReconstructionErrorMm===null?'未知，须人工复核':report.sourceReconstructionErrorMm??'—']])info.append(element('dt',{},label),element('dd',{},String(value)));for(const warning of (report.warnings||report.reviewReasons||[]).slice(0,5))box.append(element('p',{class:'property-footnote'},String(warning)));}
 box.append(info);if(Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0){const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),pad=Math.max(width,height)*.07;svg.setAttribute('class','logo-contour-preview');svg.setAttribute('viewBox',`${minX-pad} ${-maxY-pad} ${width+2*pad} ${height+2*pad}`);svg.setAttribute('role','img');svg.setAttribute('aria-label',profile?'路径轮廓':'LOGO');const fill=logo.source?.displayColor||logo.source?.original?.displayColor||logo.source?.fillColor||logo.source?.original?.fillColor||'#177c79';for(const region of logo.regions){const path=document.createElementNS(ns,'path');path.setAttribute('fill-rule','evenodd');path.setAttribute('d',[region.outer,...(region.holes||[])].map(points=>points.map(([x,y],i)=>`${i?'L':'M'}${x} ${-y}`).join(' ')+' Z').join(' '));path.style.fill=fill;path.setAttribute('stroke','#173b49');path.setAttribute('stroke-width',String(Math.max(width,height)*.003));svg.append(path);}box.append(svg,element('p',{class:'property-footnote'},profile?'填充显示轮廓区域；深色边线标识闭合路径。':'填充显示 SVG 原色；深色边线标识字形外框。'));}return box;
}
function logoPlacementControls(form,getLogo,element,button){
 const wrap=element('div',{class:'logo-placement-controls wide'}),anchor=element('select',{'aria-label':'LOGO 锚点'}),step=element('input',{type:'number',min:'0.001',step:'any',value:'0.1','aria-label':'微调步长 mm'});
 for(const [value,label] of [['center','中心'],['top-left','左上'],['top','上中'],['top-right','右上'],['left','左中'],['right','右中'],['bottom-left','左下'],['bottom','下中'],['bottom-right','右下']])anchor.append(element('option',{value},label));
 const offset=(axis,delta)=>{const field=form.elements.namedItem(axis);field.value=String(Number(field.value||0)+delta);field.dispatchEvent(new Event('input',{bubbles:true}));};
 let previous=[0,0];anchor.addEventListener('change',()=>{const logo=getLogo();if(!logo)return;const points=logo.regions.flatMap(r=>r.outer),xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);const [vertical,horizontal]=anchor.value==='center'?['middle','center']:anchor.value.includes('-')?anchor.value.split('-'):['middle',anchor.value];const x=horizontal==='left'?minX:horizontal==='right'?maxX:(minX+maxX)/2,y=vertical==='top'?maxY:vertical==='bottom'?minY:(minY+maxY)/2,scale=Number(form.elements.namedItem('scale')?.value||1),angle=Number(form.elements.namedItem('angle')?.value||0)*Math.PI/180,mx=form.elements.namedItem('mirrorX')?.checked?-1:1;const next=[-scale*(mx*x*Math.cos(angle)-y*Math.sin(angle)),-scale*(mx*x*Math.sin(angle)+y*Math.cos(angle))];offset('offsetX',next[0]-previous[0]);offset('offsetY',next[1]-previous[1]);previous=next;});
 const anchorLabel=element('label',{},'位置锚点 '),stepLabel=element('label',{},'微调步长 mm ');anchorLabel.append(anchor);stepLabel.append(step);wrap.append(anchorLabel,stepLabel);const nudge=(label,axis,sign)=>wrap.append(button(label,()=>{const amount=Number(step.value);if(!Number.isFinite(amount)||amount<=0)return;offset(axis,sign*amount);},'secondary'));nudge('←','offsetX',-1);nudge('→','offsetX',1);nudge('↓','offsetY',-1);nudge('↑','offsetY',1);wrap.append(element('p',{class:'property-footnote'},'锚点设定局部 X/Y 偏移；箭头按步长微调。预览后应用，历史步骤可继续修改偏移。'));return wrap;
}
export function createUI(root,callbacks={}) {
 const state={document:{name:callbacks.initialDocumentName||'新建工程',features:[],hidden:[]},bodies:[],selectedIds:[],busy:false,kernelReady:false,snapEnabled:true};
 let activeCategory=UI_LAYOUT.tabs.find(tab=>tab.id===UI_LAYOUT.defaultTab).label, propertyId=null,dialog=null,lastTreeKey='',lastPropKey='', previewActive=false,logoDraft=null,logoTargetRefresh=null,taskTargetRefresh=null,uiTaskSubmitting=false,propertyDraftDirty=false,propertyDraftForm=null,propertyTask=null;
 const translator=watchTranslations(root);
 const toolButtons=[];
 root.innerHTML=`<div class="webcad-app"><header class="app-header"><div class="brand"><span class="brand-mark">W</span><div>WebCAD<small>精确实体设计</small></div></div><button class="document-title" title="重命名工程"><span id="document-name">新建工程</span><span class="title-edit">✎</span></button><div class="header-actions"></div><span class="local-badge"><i></i>本机计算 · 毫米</span></header><nav class="ribbon-tabs" aria-label="工具类别"><div class="tab-list" role="tablist" aria-label="工具类别"></div><div class="quick-history"></div></nav><section class="ribbon" aria-label="建模工具"></section><div class="selection-context"><span class="context-text" role="status"></span><button class="clear-selection" type="button">清除选择</button></div><main class="workspace"><aside class="left-panel"><div class="panel-heading"><span>设计树</span><span class="body-count">0 个实体</span></div><div class="document-tree"><div class="tree-title">实体 <span class="selection-hint">Ctrl 多选</span></div><div class="body-tree"></div><div class="tree-title history-title">建模历史 <span class="feature-count"></span></div><div class="feature-tree"></div></div><div class="sidebar-note">工程保存为 .webcad<br>可保留参数与完整建模历史</div></aside><section class="canvas-panel"><div class="viewport-topbar"><div class="selection-modes" aria-label="选择模式"></div><div class="view-actions"><button class="selection-only" type="button">仅看选中</button><button class="selection-transparent" type="button">其余透明</button><button class="selection-restore" type="button">恢复显示</button></div></div><div id="viewport"></div><div class="empty-state"><h1>开始设计</h1><p>从顶部菜单创建模型，或打开已有文件。</p><small>拖入文件以打开 · 单位 mm</small></div><div class="viewport-bottom"><span class="viewport-hint">左键选择 · 拖动旋转 · 滚轮缩放 · 右键平移</span><span class="view-label">透视视图</span></div><div class="busy-overlay" hidden role="status" aria-live="polite"><span class="spinner"></span><span class="busy-message">准备模型</span><small class="busy-elapsed"></small><details class="busy-details"><summary>任务详情</summary><pre></pre></details><div class="busy-progress" role="progressbar" aria-label="载入进度" aria-valuemin="0" aria-valuemax="100" hidden><i></i></div></div></section><aside class="right-panel"><div class="panel-heading"><span class="panel-title">属性</span> <span class="unit-pill">mm / °</span></div><div class="properties"></div></aside></main><footer class="statusbar"><span class="status-dot"></span><span class="status-message" role="status" aria-live="polite">正在初始化建模内核…</span><span class="status-detail"></span><span class="kernel-state">内核加载中</span></footer></div>`;
 const app=root.querySelector('.webcad-app'),q=s=>root.querySelector(s);q('.title-edit').replaceChildren(vectorIcon(UI_LAYOUT.icons.pathEdit));
 const cadMark=['m12 3 8 4.5v9L12 21l-8-4.5v-9ZM4 7.5l8 4.5 8-4.5M12 12v9'];q('.brand-mark').replaceChildren(vectorIcon(cadMark));
 const agentToggle=button('进入 Agent 模式',async()=>{const page=window.webcad.api;const result=await page.setAgentPanel({context:page.getState().context,visible:!window.webcad.assistantPanel.get().visible});if(result.status==='failed')api.showError(result.error);},'agent-mode-button');
 agentToggle.replaceChildren(vectorIcon([...cadMark,'M20 1v4M18 3h4']));agentToggle.dataset.commandId='agentPanel';agentToggle.title='进入 Agent 模式';agentToggle.setAttribute('aria-label','进入 Agent 模式');if(!PUBLIC_EDITION)q('.header-actions').prepend(agentToggle);
 const hostStatus=element('span',{class:'host-control-status',role:'status','aria-label':'Agent 未连接 · 可编辑'});
 hostStatus.innerHTML='<span class="host-connection" aria-hidden="true"></span><span class="host-state-label"></span>';
 if(!PUBLIC_EDITION)q('.app-header').append(hostStatus);
 let hostControlState={locked:false,connected:false};const hostDisabled=new Map();let agentPanelVisible=false,agentFocusArmed=false,agentFocusOwned=false,agentPanelPhase='closed';
 function syncHostControl(){
  app.classList.toggle('is-host-locked',hostControlState.locked);
  hostStatus.dataset.connected=String(hostControlState.connected);hostStatus.dataset.locked=String(hostControlState.locked);
  const offline=agentPanelVisible&&agentPanelPhase==='agent_offline';
  hostStatus.dataset.agent=offline?'offline':'online';
  hostStatus.hidden=!offline&&!hostControlState.connected&&!hostControlState.locked;
  const label=offline?'助手已断开，请在助手面板重新连接':hostControlState.locked?'Agent 控制中，仅可旋转、缩放、平移':hostControlState.connected?'Agent 已连接，可编辑':'Agent 未连接，可编辑';
  hostStatus.title=label;hostStatus.setAttribute('aria-label',label);hostStatus.querySelector('.host-state-label').textContent=offline?'助手已断开':hostControlState.locked?'控制中':'已连接';
  if(hostControlState.locked){for(const control of hostDisabled.keys())if(!control.isConnected)hostDisabled.delete(control);for(const control of root.querySelectorAll('button,input,select,textarea')){if(hostControlAllowed(control)){if(hostDisabled.has(control)){control.disabled=hostDisabled.get(control);hostDisabled.delete(control);}continue;}if(!hostDisabled.has(control))hostDisabled.set(control,control.disabled);control.disabled=true;}}
  else{for(const [control,disabled]of hostDisabled)if(control.isConnected)control.disabled=disabled;hostDisabled.clear();}
 }
 const anchorLabel=label=>label==='世界原点'?'初始位置':label||'初始位置';
 const startActions=element('div',{class:'empty-actions'});
 for(const [label,action]of []){const start=button(label,()=>run(action),action==='quickModel'?'primary':'secondary');start.dataset.commandId=action;startActions.append(start);}
 q('.empty-state').append(startActions);
 const viewportNav=element('div',{class:'viewport-nav',role:'group','aria-label':'标准视角'});
 viewportNav.hidden=true;
 for(const direction of ['top','front','right']){const [label]=UI_LAYOUT.controls.directions.items.find(([,value])=>value===direction),control=button(label.slice(0,1),()=>emit('view',{direction}),'secondary');control.title=label;control.setAttribute('aria-label',label);control.dataset.commandId='view';viewportNav.append(control);}
 q('.canvas-panel').append(viewportNav);
 const frameBar=element('div',{class:'work-frame-bar','aria-label':'参考锚点'});
 frameBar.hidden=true;
 const frameTitle=element('strong',{},'工作基准 XYZ'),frameMode=element('select',{'aria-label':'工作基准输入方式'});
 for(const [value,label] of [['world','世界位置'],['relative','相对位移']]){const option=element('option',{value},label);frameMode.append(option);}
 let frameInputDirty=false;
 const frameInputs=['X','Y','Z'].map(axis=>{const label=element('label',{},axis),input=element('input',{type:'number',step:'any','aria-label':`工作基准世界位置 ${axis}`});input.value='0';input.addEventListener('input',()=>{frameInputDirty=true;});label.append(input);return {label,input};});
 frameMode.addEventListener('change',()=>{const relative=frameMode.value==='relative',origin=state.document.referenceSystem?.workFrame.origin||[0,0,0];frameInputDirty=false;frameInputs.forEach(({input},i)=>{input.value=relative?'0':String(origin[i]);input.setAttribute('aria-label',`工作基准${relative?'相对位移':'世界位置'} ${'XYZ'[i]}`);});});
 const applyFrame=button('设置基准',async()=>{const values=frameInputs.map(({input})=>Number(input.value));if(frameInputs.some(({input})=>!input.value.trim())||values.some(v=>!Number.isFinite(v)))throw new Error('工作基准 XYZ 必须是有限数字');const work=state.document.referenceSystem?.workFrame;if(!work)throw new Error('工作基准未就绪');const origin=frameMode.value==='relative'?worldPoint({origin:work.origin,quaternion:work.quaternion},values):values;const result=await emit('reference.setWorkFrame',{origin,quaternion:[...work.quaternion]});if(!result)return result;frameInputDirty=false;frameInputs.forEach(({input},i)=>{input.value=frameMode.value==='relative'?'0':String(origin[i]);});return result;},'secondary');
 const resetFrame=button('全部归零',()=>emit('reference.resetWorkFrame',{scope:'all'}),'secondary'),resetPosition=button('位置归零',()=>emit('reference.resetWorkFrame',{scope:'position'}),'secondary'),resetOrientation=button('方向归零',()=>emit('reference.resetWorkFrame',{scope:'orientation'}),'secondary'),orientationButton=button('方向设置',()=>showOrientationDialog(),'secondary'),lockFrame=button('锁定',()=>emit('reference.setLocked',{locked:!state.document.referenceSystem?.workFrame.locked}),'secondary'),dragFrame=button('拖动锚点',()=>emit('anchorDrag',{}),'secondary'),snapFrame=button('吸附选点',async()=>{const result=await emit('reference.snapNearest',{});if(result?.candidates)showReferenceCandidates(result.candidates);},'secondary');
 let frameDraft=null,frameTaskSync=null;
 function syncEmptyState(){q('.empty-state').hidden=true;}
 const frameSummary=element('span',{class:'frame-summary'}),frameEdit=button('编辑',()=>openFrameEditor(),'secondary'),frameVisibility=button('隐藏锚点',()=>emit('anchorVisibility',{visible:!state.viewState?.anchorVisible}),'secondary');
 frameEdit.dataset.commandId='reference.setWorkFrame';frameVisibility.dataset.commandId='anchorVisibility';
 frameBar.append(frameSummary,frameEdit,frameVisibility);q('.viewport-bottom').append(frameBar);
 function previewFrame(){if(frameDraft)callbacks.onFrameDraft?.({origin:[...frameDraft.origin],quaternion:[...frameDraft.quaternion],locked:false});}
 function closeFrameEditor(){if(!frameDraft)return;frameDraft=null;frameTaskSync=null;callbacks.onFrameCancel?.();q('.frame-task')?.remove();q('.properties').hidden=false;syncEmptyState();}
 function openFrameEditor(){
  if(frameDraft)return;
  if(propertyDraftDirty){discardDraft(()=>{api.clearPropertyDraft();openFrameEditor();});return;}
  if(dialog?.dataset.taskPanel==='true'){discardDraft(()=>{closeDialog();openFrameEditor();});return;}
  const work=state.document.referenceSystem?.workFrame;if(!work)return;
  revealTaskPanel();
  frameDraft={origin:[...work.origin],quaternion:[...work.quaternion],base:{origin:[...work.origin],quaternion:[...work.quaternion]},locked:work.locked};
  q('.properties').hidden=true;syncEmptyState();
  const dock=element('section',{class:'frame-task','data-panel-id':'work-frame','data-task-state':'editing'}),head=element('div',{class:'task-heading'});
  head.append(element('strong',{},'编辑参考锚点'),button('×',closeFrameEditor,'close-button'));dock.append(head,element('p',{class:'property-footnote'},'新实体将从锚点位置插入；已有模型不会移动。'));
  const mode=element('select',{'aria-label':'锚点坐标输入方式',hidden:true});for(const [value,label] of [['world','直接输入坐标'],['relative','相对位移']])mode.append(element('option',{value},label));dock.append(mode);
  const coordinates=element('div',{class:'frame-coordinate-fields'}),inputs=['X','Y','Z'].map((axis,i)=>{const label=element('label',{class:'form-field'}),input=element('input',{type:'number',step:'any','aria-label':`锚点 ${axis}`,value:String(frameDraft.origin[i])});label.append(element('span',{},axis),input,element('small',{},'mm'));coordinates.append(label);input.addEventListener('input',()=>{if(!frameDraft||!input.value.trim())return;const values=inputs.map(item=>Number(item.value));if(values.some(v=>!Number.isFinite(v)))return;frameDraft.origin=mode.value==='relative'?worldPoint(frameDraft.base,values):values;previewFrame();position.textContent=`锚点位置：${frameDraft.origin.map(v=>Number(v.toFixed(5))).join(', ')} mm`;});return input;});
  const position=element('p',{class:'property-footnote'},'');dock.append(coordinates,position);
  const orientation=element('section',{class:'frame-orientation-draft'}),axis=element('select',{'aria-label':'本地旋转轴'}),angle=element('input',{type:'number',step:'any',value:'90','aria-label':'旋转角度'});
  for(const value of ['X','Y','Z'])axis.append(element('option',{value},value));
  const orientationValue=element('p',{class:'property-footnote'});
  const syncOrientation=()=>{orientationValue.textContent=`方向四元数：${frameDraft.quaternion.map(n=>Number(n.toFixed(6))).join(', ')}`;};
  orientation.append(element('strong',{},'插入方向'),orientationValue,axis,angle,button('绕本地轴旋转',()=>{const degrees=Number(angle.value);if(!angle.value.trim()||!Number.isFinite(degrees)){api.showError('请输入有效角度');return;}frameDraft.quaternion=rotateLocalFrame(frameDraft.quaternion,axis.value,degrees);syncOrientation();previewFrame();},'secondary'),button('恢复默认方向',()=>{frameDraft.quaternion=[0,0,0,1];syncOrientation();previewFrame();},'secondary'),button('与选中平面对齐',async()=>{try{const aligned=await callbacks.onFrameAlign?.({origin:[...frameDraft.origin],quaternion:[...frameDraft.quaternion]});if(aligned){frameDraft.quaternion=aligned.quaternion;syncOrientation();previewFrame();}}catch(error){api.showError(error);}},'secondary'));
  dock.append(orientation);syncOrientation();
  const sync=()=>{inputs.forEach((input,i)=>{input.value=mode.value==='relative'?'0':String(frameDraft.origin[i]);input.setAttribute('aria-label',`锚点 ${'XYZ'[i]}`);});position.textContent=`锚点位置：${frameDraft.origin.map(v=>Number(v.toFixed(5))).join(', ')} mm`;};frameTaskSync=sync;mode.addEventListener('change',sync);sync();
  const actions=element('div',{class:'frame-task-actions'});
  const reset=element('select',{'aria-label':'重置参考锚点'});for(const [value,label] of [['','重置锚点…'],['position','位置归零'],['orientation','方向复位'],['all','全部复位']])reset.append(element('option',{value},label));reset.addEventListener('change',()=>{if(!reset.value||!frameDraft)return;if(reset.value!=='orientation')frameDraft.origin=[0,0,0];if(reset.value!=='position')frameDraft.quaternion=[0,0,0,1];reset.value='';sync();syncOrientation();previewFrame();});
  const drag=button('沿坐标轴拖动',()=>emit('anchorDrag',{}),'secondary');drag.dataset.commandId='anchorDrag';
  const lock=button(work.locked?'解锁锚点':'锁定锚点',async()=>{const result=await emit('reference.setLocked',{locked:!state.document.referenceSystem.workFrame.locked});if(result){closeFrameEditor();openFrameEditor();}},'secondary');
  const apply=button('应用锚点',async()=>{if(!frameDraft)return;const result=await emit('reference.setWorkFrame',{origin:[...frameDraft.origin],quaternion:[...frameDraft.quaternion]});if(result)closeFrameEditor();},'primary');apply.dataset.commandId='reference.setWorkFrame';
  actions.append(reset,drag,lock);dock.append(actions);
  const footer=element('div',{class:'task-footer'});footer.append(apply,button('取消',closeFrameEditor,'secondary'));dock.append(footer);q('.right-panel').append(dock);dock.querySelectorAll('input,select').forEach(el=>{el.disabled=work.locked;});apply.disabled=work.locked;drag.disabled=work.locked;sync();previewFrame();
 }
 const fileMenu=element('details',{class:'file-menu','data-panel-id':'file-menu'}),fileSummary=element('summary',{'aria-label':'文件',title:'文件'},'');fileSummary.append(vectorIcon(UI_LAYOUT.icons.folder));fileMenu.append(fileSummary);
 const fileItems=element('div',{class:'file-menu-items'});
 for(const item of UI_LAYOUT.fileMenu){const entry=button(item.label,()=>{fileMenu.open=false;run(item.action);});if(item.title)entry.title=item.title;entry.prepend(actionIcon(item.action));entry.dataset.action=item.action;entry.dataset.commandId=item.action;fileItems.append(entry);}
 function attachViewportPanels(roots){
  const launchers=element('div',{class:'viewport-tool-launchers',role:'group','aria-label':'视口工具'});
  const panels=UI_LAYOUT.viewportPanelMenu.items.map(({id,label,icon})=>{
   const panel=roots[id];
   panel.id='viewport-panel-'+id;
   panel.classList.add('viewport-tool-panel');
   panel.querySelector('summary').hidden=true;
   panel.hidden=true;
   const launcher=element('button',{type:'button','aria-label':label,title:label,'aria-controls':panel.id,'aria-expanded':'false'});
   launcher.append(vectorIcon(icon));
   launcher.dataset.viewportPanel=id;
   launcher.addEventListener('click',()=>{
    const next=panel.open?null:panel;
    fileMenu.open=false;
    reveal(next);
    (next?dismiss:fileSummary).focus();
   });
   const dismiss=element('button',{type:'button',class:'viewport-tool-dismiss','aria-label':'关闭'+label,title:'关闭'+label});
   dismiss.append(vectorIcon(UI_LAYOUT.icons.close));
   dismiss.addEventListener('click',()=>{reveal(null);fileSummary.focus();});
   panel.querySelector('section').prepend(dismiss);
   panel.addEventListener('toggle',()=>{
    if(panel.open&&panel.hidden){
     reveal(panel);
     dismiss.focus();
    }else if(!panel.open&&!panel.hidden){
     panel.hidden=true;
     launcher.setAttribute('aria-expanded','false');
     if(panel.contains(document.activeElement)||document.activeElement===document.body)fileSummary.focus();
    }
   });
   launchers.append(launcher);
   return {panel,launcher};
  });
  function reveal(active){
   for(const {panel,launcher} of panels){
    const visible=panel===active;
    panel.hidden=!visible;
    panel.open=visible;
    launcher.setAttribute('aria-expanded',String(visible));
   }
  }
  fileItems.append(launchers);
 }
 fileMenu.append(fileItems);q('.app-header').insertBefore(fileMenu,q('.document-title'));
 q('.app-header').insertBefore(q('.quick-history'),q('.document-title'));
 const sideTabs=element('div',{class:'browser-tabs',role:'tablist','aria-label':'工程浏览器'});
 for(const [label,id] of [['对象','objects'],['历史','history']]){const tab=button(label,()=>{q('.left-panel').dataset.browserTab=id;for(const entry of sideTabs.children){const active=entry.dataset.browserTab===id;entry.setAttribute('aria-selected',String(active));entry.classList.toggle('active',active);}},'browser-tab');tab.dataset.browserTab=id;tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(id==='objects'));sideTabs.append(tab);}
 q('.document-tree').prepend(sideTabs);q('.left-panel').dataset.browserTab='objects';
 const treeSearch=element('input',{type:'search',class:'tree-search',placeholder:'搜索对象或步骤','aria-label':'搜索对象或步骤'});sideTabs.after(treeSearch);
 function filterTree(){const term=treeSearch.value.trim().toLocaleLowerCase();for(const row of q('.body-tree').children)row.hidden=!!term&&!row.textContent.toLocaleLowerCase().includes(term);for(const row of q('.feature-tree').children)row.hidden=!!term&&!row.textContent.toLocaleLowerCase().includes(term);}
 treeSearch.addEventListener('input',filterTree);
 for(const [key,className]of [['leftCollapsed','left-collapsed'],['rightCollapsed','right-collapsed'],['leftOpenNarrow','left-open'],['rightOpenNarrow','right-open']])app.classList.toggle(className,localStorage.getItem(`webcad.ui.${key}`)==='true');
 const persistPanel=(key,value)=>localStorage.setItem(`webcad.ui.${key}`,String(value));
 // Keep the edge slots outside the middle scroller. Existing controls keep their handlers.
 const viewportBar=q('.viewport-topbar'),viewportControls=element('div',{class:'viewport-control-scroll'}),leftRail=element('div',{class:'viewport-edge viewport-edge-left'}),rightRail=element('div',{class:'viewport-edge viewport-edge-right'});
 viewportControls.append(...viewportBar.childNodes);viewportBar.append(leftRail,viewportControls,rightRail);
 for(const [selector,icon,label]of [['.selection-only','focusCanvas','仅看选中'],['.selection-transparent','eyeOff','其余透明'],['.selection-restore','eye','恢复显示']]){const control=q(selector);iconButtonContent(control,icon);control.title=label;control.setAttribute('aria-label',label);}
 const syncPanelButtons=()=>{leftToggle.dataset.expanded=String(!(app.clientWidth<1280&&!app.classList.contains('left-open')||app.clientWidth>=1280&&app.classList.contains('left-collapsed')));iconButtonContent(leftToggle,leftToggle.dataset.expanded==='true'?'panelLeftClose':'panelLeftOpen');leftToggle.title=leftToggle.dataset.expanded==='true'?'收起工程浏览器':'展开工程浏览器';leftToggle.setAttribute('aria-label',leftToggle.title);rightToggle.dataset.expanded=String(!(app.clientWidth<960&&!app.classList.contains('right-open')||app.clientWidth>=960&&app.classList.contains('right-collapsed')));iconButtonContent(rightToggle,rightToggle.dataset.expanded==='true'?'panelRightClose':'panelRightOpen');rightToggle.title=rightToggle.dataset.expanded==='true'?'收起属性面板':'展开属性面板';rightToggle.setAttribute('aria-label',rightToggle.title);for(const [side,toggle]of [['left',leftToggle],['right',rightToggle]]){const expanded=toggle.dataset.expanded==='true';app.classList.toggle(side+'-panel-hidden',!expanded);toggle.setAttribute('aria-expanded',String(expanded));const target=expanded?q('.'+side+'-panel .panel-heading'):(side==='left'?leftRail:rightRail);if(toggle.parentElement!==target)target.append(toggle);}app.style.setProperty('--rail-left',(app.clientWidth<1280||leftToggle.dataset.expanded==='false'?0:UI_LAYOUT.panels.left)+'px');app.style.setProperty('--rail-right',(app.clientWidth<960||rightToggle.dataset.expanded==='false'?0:UI_LAYOUT.panels.right)+'px');};
 const leftToggle=button('工程浏览器',()=>{if(app.clientWidth<1280){const open=app.classList.toggle('left-open');app.classList.remove('right-open');persistPanel('leftOpenNarrow',open);persistPanel('rightOpenNarrow',false);}else{persistPanel('leftCollapsed',app.classList.toggle('left-collapsed'));}syncPanelButtons();},'panel-toggle left-toggle'),rightToggle=button('属性面板',()=>{if(app.clientWidth<960){const open=app.classList.toggle('right-open');app.classList.remove('left-open');persistPanel('rightOpenNarrow',open);persistPanel('leftOpenNarrow',false);}else{persistPanel('rightCollapsed',app.classList.toggle('right-collapsed'));}syncPanelButtons();},'panel-toggle right-toggle');syncPanelButtons();
 function revealTaskPanel(){app.classList.remove('right-collapsed');if(app.clientWidth<960)app.classList.add('right-open');syncPanelButtons();}
 const panelResizeObserver=new ResizeObserver(syncPanelButtons);panelResizeObserver.observe(app);
 syncPanelButtons();
 app.style.setProperty('--panel-left',UI_LAYOUT.panels.left+'px');app.style.setProperty('--panel-right',UI_LAYOUT.panels.right+'px');
 const messages=createMessagePresenter(root);
 let workspaceLayout={version:1,workspace:'modeling',toolbar:true,libraryMode:'cards',focus:false,header:true};
 try{const saved=JSON.parse(localStorage.getItem('webcad.workspace.v1')||'null');if(saved?.version===1)workspaceLayout={...workspaceLayout,toolbar:typeof saved.toolbar==='boolean'?saved.toolbar:true,libraryMode:['cards','list'].includes(saved.libraryMode)?saved.libraryMode:'cards'};}catch{}
 let beforeFocus=null;
 const libraryRoot=element('section',{class:'central-workspace model-library-workspace',hidden:true,'aria-label':'快捷模型',role:'dialog','aria-modal':'false'});
 q('.canvas-panel').append(libraryRoot);
 libraryRoot.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();switchWorkspace('modeling');}});
 async function switchWorkspace(workspace){
  if(state.busy){api.setStatus('计算中，请完成或停止当前任务后切换。');return;}
  if(frameDraft||propertyDraftDirty||dialog?.dataset.taskPanel==='true'){api.showWarning('请先应用或取消当前任务，再切换工作区。','当前任务尚未完成');return;}
  if(workspace==='modeling'&&libraryRoot.contains(document.activeElement))q('.ribbon [data-action=quickModel]')?.focus();applyWorkspaceLayout({workspace});
 }
 const toolbarToggle=button('收起工具',()=>applyWorkspaceLayout({toolbar:!workspaceLayout.toolbar}),'secondary workspace-toolbar-toggle');toolbarToggle.dataset.commandId='workspace';
 const focusToggle=button('专注画布',()=>{if(api.hasActiveTask()){api.setStatus('请先应用或取消当前任务。');return;}applyWorkspaceLayout({focus:!workspaceLayout.focus});},'secondary workspace-focus-toggle');focusToggle.dataset.commandId='workspace';
 q('.header-actions').prepend(toolbarToggle,focusToggle);
 const gallery=mountModelLibrary(libraryRoot,{element,button,onClose:()=>switchWorkspace('modeling'),onChoose:entry=>{applyWorkspaceLayout({workspace:'modeling',focus:false});quickModelDialog(entry.kind,{...entry.defaults},entry.label);},getMode:()=>workspaceLayout.libraryMode,setMode:libraryMode=>applyWorkspaceLayout({libraryMode})});
 function openAgentSettings(){requireIntegratedCapability();showWorkspaceSettings('agentGuide',{openDialog,element,button,state,emit,closeDialog,getLanguage,setLanguage,translator,api});}
 function applyWorkspaceLayout(input={}){
  const openingLibrary=input.workspace==='library'&&workspaceLayout.workspace!=='library';
  if(input.workspace==='agent'){applyWorkspaceLayout({...input,workspace:'modeling'});openAgentSettings();return;}
  if((input.workspace!==undefined||input.focus===true)&&dialog?.dataset.agentSettings==='true')closeDialog();
  if(input.workspace!==undefined&&input.workspace!==workspaceLayout.workspace&&(frameDraft||propertyDraftDirty||dialog?.dataset.taskPanel==='true'))throw Object.assign(new Error('请先应用或取消当前任务，再切换工作区'),{code:'UI_TASK_ACTIVE'});
  if(input.focus===false&&workspaceLayout.focus&&beforeFocus){api.setPanels(beforeFocus.panels);input={toolbar:beforeFocus.toolbar,...input};beforeFocus=null;}
  if(input.focus===true){if(api.hasActiveTask())throw Object.assign(new Error('请先结束当前任务'),{code:'UI_TASK_ACTIVE'});if(!workspaceLayout.focus)beforeFocus={toolbar:workspaceLayout.toolbar,panels:api.getPanels()};input={...input,workspace:'modeling',toolbar:false};api.setPanels({left:false,right:false});}
  for(const key of ['workspace','toolbar','libraryMode','focus','header'])if(input[key]!==undefined)workspaceLayout[key]=input[key];
  app.dataset.workspace=workspaceLayout.workspace;app.classList.toggle('header-hidden',workspaceLayout.header===false);app.classList.toggle('tools-hidden',!workspaceLayout.toolbar);app.classList.toggle('canvas-focus',workspaceLayout.focus);
  syncPanelButtons();
  libraryRoot.hidden=workspaceLayout.workspace!=='library';
  iconButtonContent(toolbarToggle,workspaceLayout.toolbar?'toolbarHide':'toolbarShow');toolbarToggle.title=workspaceLayout.toolbar?'收起工具':'展开工具';toolbarToggle.setAttribute('aria-label',toolbarToggle.title);toolbarToggle.setAttribute('aria-expanded',String(workspaceLayout.toolbar));iconButtonContent(focusToggle,workspaceLayout.focus?'exitFocus':'focusCanvas');focusToggle.title=workspaceLayout.focus?'退出专注':'专注画布';focusToggle.setAttribute('aria-label',focusToggle.title);focusToggle.setAttribute('aria-pressed',String(workspaceLayout.focus));
  try{localStorage.setItem('webcad.workspace.v1',JSON.stringify(workspaceLayout));}catch{}
  if(workspaceLayout.workspace==='library'){gallery.render();if(openingLibrary)libraryRoot.querySelector('input[type=search]')?.focus();}
 }
 const libraryStorageChanged=event=>{if(event.key==='webcad.model-library.v1'&&workspaceLayout.workspace==='library')gallery.render();};window.addEventListener('storage',libraryStorageChanged);

 function convertFramePointFields(form,toLocal){const frame=state.document.referenceSystem?.workFrame,inputs=['pointX','pointY','pointZ'].map(key=>form.elements.namedItem(key));if(!frame||inputs.some(input=>!input||!input.value.trim()))return;const values=inputs.map(input=>Number(input.value));if(values.some(v=>!Number.isFinite(v)))return;const converted=toLocal?localPoint(frame,values):worldPoint(frame,values);inputs.forEach((input,i)=>{input.value=String(converted[i]);const label=input.closest('label')?.querySelector('span');if(label)label.textContent=(label.textContent||'').replace(/（全局）|（局部）/g,'')+(toLocal?'（局部）':'（全局）');});}
 function actionIcon(action){const span=element('span',{class:'tool-icon','aria-hidden':'true'});span.append(vectorIcon(UI_LAYOUT.icons[action]||UI_LAYOUT.icons.box));return span;}
 const finishControl=element('label',{class:'form-field scene-finish'});
 finishControl.append(element('span',{},'当前工程材质覆盖（随工程保存）'));
 const finishSelect=element('select',{'aria-label':'工程默认渲染','data-metal-finish':'follow',title:'跟随工程的实体使用此材质；随工程保存，可撤销'});
 finishSelect.append(element('option',{value:''},'跟随全局默认'));
 for(const [key,preset] of Object.entries(METAL_FINISHES))finishSelect.append(element('option',{value:key},preset.label));
 finishSelect.addEventListener('change',()=>{const key=finishSelect.value||null;finishSelect.value=state.document?.renderFinish||'';emit('metalFinish',{key});});
 finishControl.append(finishSelect);
 async function emit(action,params){const task=dialog?.dataset.taskPanel==='true';try{requireUIRoute(action);if(task)uiTaskSubmitting=true;return await callbacks.onAction?.(action,params);}catch(e){api.showError(e);return false;}finally{if(task)uiTaskSubmitting=false;}}
 function closeDialog(cancelPreview=true){const tracked=!!dialog?._panelInspection;const shouldCancel=previewActive||dialog?.dataset.previewCapable==='true',wasTask=dialog?.dataset.taskPanel==='true';dialog?._onClose?.();dialog?.remove();dialog=null;if(tracked)callbacks.inspectionChanged?.();queueMicrotask(syncAgentFocus);logoTargetRefresh=null;taskTargetRefresh=null;if(wasTask)q('.properties').hidden=false;syncEmptyState();if(cancelPreview&&shouldCancel){previewActive=false;emit('cancelPreview',{});}}
 function openDialog(title,description,{returnToSelect=false}={}){closeDialog();dialog=element('dialog',{class:'cad-dialog'});const task=!!returnToSelect;if(task){revealTaskPanel();dialog.dataset.taskPanel='true';dialog.dataset.taskState='editing';q('.properties').hidden=true;syncEmptyState();}const head=element('div',{class:'dialog-header'});head.append(element('h2',{},title));head.append(button('×',closeDialog,'close-button'));dialog.append(head);if(description)dialog.append(element('p',{class:'dialog-description'},description));(task?q('.right-panel'):root).append(dialog);dialog.addEventListener('click',e=>{if(!task&&e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeDialog();}});dialog.addEventListener('cancel',e=>{e.preventDefault();closeDialog();});if(task)dialog.show();else dialog.showModal();return dialog;}
 function trackInspection(panel,key,read){
  const context=callbacks.inspectionContext();
  const change=()=>{if(dialog===panel&&panel.isConnected)callbacks.inspectionChanged?.();};
  panel._panelInspection={key,context,read};
  panel.addEventListener('input',change);
  panel.addEventListener('change',change);
  change();
  return change;
 }
 function readPanelInspection(context){
  const entries={surfacePanel:null,quickDrawing:null,fit:null,layoutCheck:null,printability:null};
  const active=dialog?._panelInspection;
  if(active&&['sessionId','documentId','documentInstanceId','revision'].every(key=>active.context[key]===context[key])){
   entries[active.key]={context:active.context,...active.read()};
  }
  return structuredClone(entries);
 }
 function setPropertyDraft(form){
  const wasDirty=propertyDraftDirty;
  propertyDraftDirty=!!form;
  propertyDraftForm=form;
  if(form&&!wasDirty)propertyTask={kind:'propertyDraft',featureId:propertyId||state.selectedIds[0]||null,context:callbacks.inspectionContext()};
  if(!form)propertyTask=null;
  if(form||wasDirty)callbacks.inspectionChanged?.();
 }
 function readPropertyDraft(context){
  if(!propertyTask||!propertyDraftForm?.isConnected)return null;
  const fields=[...propertyDraftForm.querySelectorAll('input[name],select[name],textarea[name]')]
   .filter(input=>!['file','password','button','submit','reset'].includes(input.type))
   .map(input=>({name:input.name,value:input.type==='checkbox'?input.checked:input.type==='number'&&Number.isFinite(input.valueAsNumber)?input.valueAsNumber:input.value,valid:input.validity.valid}));
  return {...structuredClone(propertyTask),status:propertyTask.context.revision===context.revision&&propertyTask.context.documentInstanceId===context.documentInstanceId?'editing':'stale',fields};
 }
 function discardDraft(onDiscard){q('[data-discard-prompt]')?.remove();return onDiscard();}
 function configureDraftFaces(form,targetId,{newTask=false}={}){
  const side=form.elements.namedItem('faceIds'),neutral=form.elements.namedItem('neutralFaceId'),direction=form.elements.namedItem('pullDirection');for(const input of [side,neutral,direction])input.closest('label').hidden=true;
  neutral.required=false;neutral.type='hidden';if(newTask){side.value='[]';neutral.value='';}
  const summary=element('p',{class:'property-callout wide'}),axes=element('select',{'aria-label':'拔模拉出方向'});
  for(const [value,label] of [['[0,0,1]','+Z'],['[0,0,-1]','−Z'],['[1,0,0]','+X'],['[-1,0,0]','−X'],['[0,1,0]','+Y'],['[0,-1,0]','−Y']])axes.append(element('option',{value},label));
  const directionValue=JSON.stringify(JSON.parse(direction.value));if([...axes.options].some(option=>option.value===directionValue))axes.value=directionValue;else {axes.append(element('option',{value:directionValue},'保存的历史方向'));axes.value=directionValue;}
  axes.addEventListener('change',()=>{direction.value=axes.value;form.dispatchEvent(new Event('input',{bubbles:true}));});
  let capturedTarget=targetId();const refresh=()=>{if(capturedTarget!==targetId()){side.value='[]';neutral.value='';capturedTarget=targetId();}const ids=JSON.parse(side.value||'[]');summary.textContent=`侧面：${ids.length?ids.map(id=>'面 '+id).join('、'):'未确认'}；固定面：${neutral.value===''?'未确认':'面 '+neutral.value}。选择后点击下方按钮，普通选择不会替换已确认范围。`;};form.addEventListener('input',refresh);
  const capture=role=>{try{const top=state.selectedTopology;if(top?.bodyId!==targetId()||top.type!=='face'||top.ids.length!==(role==='sides'?4:1))throw new Error(role==='sides'?'请在锁定实体上选择四个侧面。':'请在锁定实体上选择一个固定底面。');if(role==='sides')side.value=JSON.stringify(top.ids);else neutral.value=String(top.ids[0]);refresh();form.dispatchEvent(new Event('input',{bubbles:true}));}catch(error){api.showError(error);}};
  form.append(summary,button('使用当前四个面作为侧面',()=>capture('sides'),'secondary'),button('使用当前面作为固定底面',()=>capture('neutral'),'secondary'),element('span',{},'拉出方向 · 世界坐标'),axes);refresh();
 }
 function showReferenceCandidates(candidates){const d=openDialog('选择精确参考点','同一条边可能有多个有效参考点；请明确选择。坐标为世界毫米。'),list=element('div',{class:'reference-candidate-list'});for(const candidate of candidates){const label=`${candidate.label} · ${candidate.point.map(v=>Number(v.toFixed(5))).join(', ')}`;list.append(button(label,async()=>{const work=state.document.referenceSystem?.workFrame;if(!work)return;const result=await emit('reference.setWorkFrame',{origin:[...candidate.point],quaternion:[...work.quaternion],sourceLabel:candidate.sourceLabel});if(result)closeDialog(false);},'secondary'));}d.append(list);}
 function showOrientationDialog(){const work=state.document.referenceSystem?.workFrame;if(!work)return;const d=openDialog('工作基准方向','世界方向、绕本地轴旋转、与选中平面对齐，或用三点 O/A/B 确定右手坐标系。'),form=element('div',{class:'frame-orientation-form'}),axis=element('select',{'aria-label':'本地旋转轴'}),angle=element('input',{type:'number',step:'any',value:'90','aria-label':'旋转角度'}),points=element('textarea',{rows:'3','aria-label':'三点世界坐标'});for(const key of ['X','Y','Z'])axis.append(element('option',{value:key},key));points.value=`${work.origin.join(', ')}\n${[work.origin[0]+1,work.origin[1],work.origin[2]].join(', ')}\n${[work.origin[0],work.origin[1]+1,work.origin[2]].join(', ')}`;const apply=async frame=>{const result=await emit('reference.setWorkFrame',{...frame,sourceLabel:'方向设置'});if(result)closeDialog(false);};form.append(element('strong',{},'绕本地轴旋转'),axis,angle,button('旋转',()=>{try{if(!angle.value.trim())throw Error('请输入角度');apply({origin:[...work.origin],quaternion:rotateLocalFrame(work.quaternion,axis.value,Number(angle.value))});}catch(error){api.showError(error);}},'secondary'),element('strong',{},'三点：O 原点、A 正 X、B 位于正 XY 半平面'),points,button('应用三点',()=>{try{const lines=points.value.trim().split(/\r?\n/),parsed=lines.map(line=>line.trim().split(/[，,\s]+/).map(Number));if(parsed.length!==3||parsed.some(row=>row.length!==3||row.some(v=>!Number.isFinite(v))))throw Error('请按三行输入 O、A、B，每行三个有限数字');apply(frameFromThreePoints(...parsed));}catch(error){api.showError(error);}},'secondary'),button('与当前选中平面对齐',async()=>{const result=await emit('reference.alignSelectedFace',{});if(result)closeDialog(false);},'secondary'));d.append(form);}
 function addBasicField(form,spec,value){const [key,label,def,kind]=spec,wrap=element('label',{class:'form-field','data-field':key});wrap.append(element('span',{},label));let input;if(Array.isArray(kind)){input=element('select',{name:key});kind.forEach(v=>input.append(element('option',{value:v},choiceNames[v]||v)));input.value=value??def;}else if(kind==='boolean'){input=element('input',{name:key,type:'checkbox'});input.checked=value??def;}else if(kind==='points'||kind==='points3'||kind==='holePoints3'){input=element('textarea',{name:key,rows:4,spellcheck:'false'});input.value=Array.isArray(value)?value.map(p=>p.join(',')).join('\n'):value??def;wrap.classList.add('wide');wrap.append(element('small',{},kind==='holePoints3'?'每行一组 X,Y,Z，共 1 至 100 个钻孔起点':kind==='points3'?'每行一组 X,Y,Z，至少两个点':'每行一组 X,Y，至少三个顶点'));}else{input=element('input',{name:key,type:'number',step:'any',required:''});input.value=value??def;if(kind==='positive')input.min='0.000001';if(kind==='ratio'){input.min='0';input.max='1';}if(kind==='integer'){input.min='0';input.step='1';}if(kind==='count'){input.min='2';input.max='100';input.step='1';}if(kind==='nonnegative')input.min='0';if(kind==='angle'){input.min='0.000001';input.max='360';}}wrap.append(input);form.append(wrap);return input;}
 function addField(form,spec,value){
  if(spec[3]==='stationRows'){
   const [key,label,def]=spec,wrap=element('label',{class:'form-field wide','data-field':key});
   const input=element('textarea',{name:key,rows:3,spellcheck:'false'});
   input.value=Array.isArray(value)?value.map(item=>`${item.s}, ${item.radiusMm}`).join('\n'):value??def;
   wrap.append(element('span',{},label),input,element('small',{},'可选；每行 s,R，例如 0.4, 1.2。s 为整条已选直边的弧长比例，严格递增；最多 14 个中间站点。'));
   form.append(wrap);return input;
  }
  if(spec[3]==='edgeIds'){
   const [key,label,def]=spec,wrap=element('label',{class:'form-field wide','data-field':key});
   const input=element('input',{name:key,type:'text','aria-label':label,placeholder:'例如 2, 5, 8'});
   input.value=Array.isArray(value)?value.join(', '):value??def;
   wrap.append(element('span',{},label),input,element('small',{},'从当前来源实体的几何查询读取边序号；仅恒 R 使用。传播遇到排除边时会拒绝。'));
   form.append(wrap);return input;
  }
  if(spec[3]==='bossPoints3'){
   const [key,label,def]=spec,wrap=element('label',{class:'form-field wide','data-field':key});
   const input=element('textarea',{name:key,rows:4,spellcheck:'false'});
   input.value=Array.isArray(value)?value.map(p=>p.join(',')).join('\n'):value??def;
   wrap.append(element('span',{},label),input,element('small',{},'每行一组 X,Y,Z，共 1 至 64 个凸台底面中心'));
   form.append(wrap);return input;
  }
  const control=addAdvancedField(form,spec,value,element)||addBasicField(form,spec,value);
  if(spec[0]==='cage'&&spec[3]==='jsonObject')mountCageTemplates(form,control,element);
  if(spec[0]==='detailLayer')mountSubdDetail(form,control,element);
  return control;
 }
 function readParams(form,specs,base={}){
  const params=readBasicParams(form,specs.filter(spec=>!['json','jsonObject','jsonObjectOptional','bossPoints3','edgeIds','stationRows'].includes(spec[3])),base);
  if(specs.some(spec=>spec[3]==='stationRows')&&params.mode==='variable'){
   const raw=form.elements.namedItem('stationRows')?.value.trim()||'';
   const rows=raw?raw.split(/[;；\n]+/).map(line=>line.trim()).filter(Boolean):[];
   if(rows.length>14)throw new Error('变 R 中间站点最多 14 个。');
   params.intermediateStations=rows.map(line=>{const parts=line.split(/[,，\s]+/).filter(Boolean);if(parts.length!==2||parts.some(part=>!Number.isFinite(Number(part))))throw new Error('变 R 站点每行必须是 s,R 两个有限数字。');return {s:Number(parts[0]),radiusMm:Number(parts[1])};});
   if(params.intermediateStations.some((item,i)=>item.s<=0||item.s>=1||item.radiusMm<=0||i>0&&item.s<=params.intermediateStations[i-1].s))throw new Error('变 R 中间站点必须在 0..1 内严格递增，且 R>0。');
  }
  if(specs.some(spec=>spec[3]==='edgeIds')){
   const raw=form.elements.namedItem('excludeEdgeIds')?.value.trim()||'';
   if(raw){
    if(params.mode!=='constant')throw new Error('排除边只适用于恒 R 范围。');
    const parts=raw.split(/[,，\s]+/);
    if(parts.some(part=>!/^(0|[1-9]\d*)$/.test(part)))throw new Error('排除边序号必须是以逗号分隔的非负整数。');
    params.excludeEdgeIds=parts.map(Number);
    if(new Set(params.excludeEdgeIds).size!==parts.length)throw new Error('排除边序号不能重复。');
   }
  }
  for(const [key,label,,kind] of specs){
   if(kind!=='bossPoints3')continue;
   const input=form.elements.namedItem(key);
   const points=input.value.trim().split(/[\n;]+/).map(row=>row.trim().split(/[,，\s]+/).map(Number));
   if(points.length<1||points.length>64||points.some(point=>point.length!==3||point.some(v=>!Number.isFinite(v))))throw new Error(`${label}：请输入 1 至 64 个有效的 X,Y,Z 坐标。`);
   params[key]=points;
  }
  return readAdvancedJson(form,specs,params);
 }
 function readFeatureParams(form,specs,base,op){if(op==='quickModel')return readChainForm(form,specs,base);const params=packCommonToolOptions(op,geometryDimensions(op,readParams(form,specs,base)));if(op==='rounding'){if(base.specVersion===3)return {strength:params.strength};if(base.specVersion===2)return {sizeMm:params.sizeMm};if(params.allEdges!==(base.scope?.kind==='body'))throw new Error('更换圆角范围请重新选择并预览。');if(params.mode==='width'&&!['edges','shared-faces'].includes(base.scope?.kind))throw new Error('宽圆润需从单条边新建，不能把当前面组或整件范围直接改为宽度模式。');if(params.mode==='variable'){if(base.scope?.kind!=='edges'||base.scope.edgeIds.length<1||base.scope.edgeIds.length>16)throw new Error('变 R 需要从连续的共线源边链重新选择。');const ids=base.scope.edgeIds;return {mode:'variable',propagation:'selected-only',laws:[{chainId:ids.length===1?`edge:${ids[0]}`:`edges:${ids.join(',')}`,direction:params.chainDirection,interpolation:'linear',stations:[{s:0,radiusMm:params.radiusStartMm},...(params.intermediateStations||[]),{s:1,radiusMm:params.radiusEndMm}]}]};}return params.mode==='width'?{mode:'width',propagation:'selected-only',widthAMm:params.widthAMm,widthBMm:params.widthBMm}:{mode:'constant',radiusMm:params.radiusMm,propagation:params.propagateTangent?'tangent-chain':'selected-only',scope:(()=>{const scope={...base.scope};if(params.excludeEdgeIds?.length)scope.excludeEdgeIds=params.excludeEdgeIds;else delete scope.excludeEdgeIds;return scope;})()};}if(['fillet','chamfer'].includes(op)){if(params.allEdges===true){delete params.edgeIds;delete params.faceIds;delete params.sharedFaces;}else if(base?.allEdges===true)throw new Error('从整件范围改为指定边或面，请重新选择目标并新建圆角/倒角。');}return params;}
 function configureRoundingMode(form){const mode=form.elements.namedItem('mode');if(!mode)return;mode.closest('label').hidden=true;mode.disabled=true;const update=()=>{const wide=mode.value==='width',variable=mode.value==='variable';for(const key of ['radiusMm','propagateTangent','radiusStartMm','radiusEndMm','stationRows','chainDirection','widthAMm','widthBMm','allEdges','excludeEdgeIds']){const field=form.elements.namedItem(key);if(field)field.closest('label').hidden=key==='radiusMm'||key==='propagateTangent'?wide||variable:['radiusStartMm','radiusEndMm','stationRows','chainDirection'].includes(key)?!variable:key==='allEdges'?wide||variable:key==='excludeEdgeIds'?wide||variable:!wide;}if(wide||variable){form.elements.namedItem('allEdges').checked=false;form.elements.namedItem('excludeEdgeIds').value='';}};mode.addEventListener('change',update);form.elements.namedItem('allEdges')?.addEventListener('change',update);update();}

 function refreshProfile(form){const profile=form.elements.profile?.value;if(!profile)return;for(const k of ['width','depth','radius','endWidth','endDepth','endRadius','cornerRadius','startAngle','endAngle','closure']){const field=form.querySelector(`[data-field="${k}"]`);if(field){const enabled=['rectangle','roundedRectangle'].includes(profile)?(['width','depth','endWidth','endDepth'].includes(k)||(profile==='roundedRectangle'&&k==='cornerRadius')):['circle','arc'].includes(profile)?(['radius','endRadius'].includes(k)||(profile==='arc'&&['startAngle','endAngle','closure'].includes(k))):false;field.hidden=!enabled;field.querySelector('input,textarea,select').disabled=!enabled;}}const points=form.querySelector('[data-field="points"]');if(points&&points.querySelector('textarea')?.getAttribute('rows')==='4'&&!form.dataset.path){const enabled=profile==='polygon';points.hidden=!enabled;points.querySelector('textarea').disabled=!enabled;}}
 function readBasicParams(form,specs,base={}){const params={...base};for(const [key,,def,kind]of specs){const input=form.elements.namedItem(key);if(!input||input.disabled)continue;if(kind==='boolean'){params[key]=input.checked;}else if(Array.isArray(kind)){params[key]=key==='direction'?Number(input.value):input.value;}else if(kind==='points'||kind==='points3'||kind==='holePoints3'){const pts=input.value.trim().split(/[\n;]+/).map(row=>row.trim().split(/[,，\s]+/).map(Number));if(pts.length<(kind==='holePoints3'?1:kind==='points3'?2:3)||(kind==='holePoints3'&&pts.length>100)||pts.some(p=>p.length!==(kind==='points'?2:3)||p.some(v=>!Number.isFinite(v))))throw new Error(kind==='holePoints3'?'请输入 1 至 100 个有效的 X,Y,Z 钻孔起点。':kind==='points3'?'路径至少需要两个有效的 X,Y,Z 点。':'多边形请输入至少三个有效的 X,Y 顶点。');params[key]=pts;}else{const n=Number(input.value);if(!input.value.trim()||!Number.isFinite(n))throw new Error('请填写有效数值。');if(kind==='integer'&&(!Number.isInteger(n)||n<0))throw new Error('数量必须是非负整数。');if(kind==='count'&&(!Number.isInteger(n)||n<2||n>100))throw new Error('阵列数量必须为 2 至 100 的整数。');if(kind==='nonzero'&&n===0)throw new Error('拉伸高度不能为 0；负数表示反向拉伸。');if(kind==='positive'&&n<=0)throw new Error('尺寸必须大于 0。');if(kind==='ratio'&&(n<=0||n>1))throw new Error('打磨强度必须大于 0 且不超过 1。');if(kind==='nonnegative'&&n<0)throw new Error('该尺寸不能为负数。');if(kind==='angle'&&(n<=0||n>360))throw new Error('旋转角度应大于 0 且不超过 360°。');params[key]=n;}}if(params.majorRadius!==undefined&&params.minorRadius>=params.majorRadius)throw new Error('管半径必须小于主半径。');if(params.radius1===0&&params.radius2===0)throw new Error('圆锥至少一个半径应大于 0。');if(specs.some(([key])=>key==='pointX')){params.point=[params.pointX,params.pointY,params.pointZ];delete params.pointX;delete params.pointY;delete params.pointZ;}return params;}
 function configurePositionForm(form,body){const mode=form.elements.namedItem('positionMode');if(!mode)return;const update=(reset=false)=>{const absolute=mode.value==='absolute';['x','y','z'].forEach((key,i)=>{form.querySelector('[data-field="'+key+'"] span').textContent=t(absolute?['目标中心 X','目标中心 Y','目标中心 Z'][i]:['X 位移','Y 位移','Z 位移'][i]);if(reset)form.elements.namedItem(key).value=absolute?(body?.bounds?(body.bounds.min[i]+body.bounds.max[i])/2:''):0;});};mode.addEventListener('change',()=>update(true));update();}
 function actionDialog(action){
  if(freeformIds.includes(action))return showFreeformDialog(action,{mountHandles:callbacks.onSplineHandles,getState:()=>state,openDialog,element,button,emit,bindParameterForm,setVertexPicking:callbacks.onSurfaceFillVertexPicking});
  if(action==='surfaceFill')return showSurfaceFill({getState:()=>state,openDialog,element,button,emit,bindParameterForm,setVertexPicking:callbacks.onSurfaceFillVertexPicking});
  if(action==='surfaceSculpt')return showSurfaceSculpt({getState:()=>state,openDialog,element,button,emit,bindParameterForm,setGuide:callbacks.onSurfaceSculptGuide,viewport:callbacks.surfaceSculptViewport?.()});
  if(action==='surfaceFairing')return surfaceFairingDialog();
  if(action==='meshHeightfieldRelief')return showHeightfieldReliefDialog({openDialog,element,button,emit,close:()=>closeDialog(false)});
  if(action==='heightfieldSculpt')return showHeightfieldSculptDialog({openDialog,element,button,emit,state,preview:id=>callbacks.heightfieldPreview?.(id),close:()=>closeDialog(false)});
  if(action==='meshBoolean')return showMeshBooleanDialog({openDialog,element,button,emit,state,close:()=>closeDialog(false)});
  if(action==='meshReliefPlate')return showReliefPlateDialog({openDialog,element,button,emit,close:()=>closeDialog(false)});
  if(action==='meshReliefEdit')return showMeshReliefDialog({getState:()=>state,openDialog,element,button,emit,close:()=>closeDialog(false)});
  if(action==='relief')return showReliefDialog({getState:()=>state,openDialog,element,button,emit,close:closeDialog,onPlacement:callbacks.onReliefPlacement,onDesign:async({file,params})=>{const waiting=openDialog('图片浮雕','正在从原图生成高度数据…');waiting.setAttribute('aria-busy','true');try{const a=window.webcad.api,r=await a.files.register({name:file.name,data:file});const made=await a.reliefWizard({context:a.createRequestContext(),action:'createDesign',resourceId:r.resourceId,name:file.name,idempotencyKey:crypto.randomUUID(),widthMm:params.widthMm,heightMm:params.heightMm,depthMm:params.depthMm,invert:params.source.whiteHigh!==true,sourceInterpretation:'authoredHeightMap'});await a.files.release({resourceId:r.resourceId});if(made.status!=='created-design')throw new Error(made.error?.message||'图片浮雕设计未创建');showReliefDesignDialog({getState:()=>state,openDialog,element,button,onSave:callbacks.onReliefDesign,onGenerate:callbacks.onReliefDesignGeometry,onPreview:callbacks.onReliefDesignPreview,onPlacement:callbacks.onReliefPlacement,onSelectFace:()=>emit('selectMode',{mode:'face'}),initialDesignId:made.designId,initialMode:params.mode,close:closeDialog});}catch(error){closeDialog();api.showError(error);}},setTargetRefresh:f=>{taskTargetRefresh=f;}});
  if(action==='reliefSculpt')return showReliefSculptDialog({featureId:propertyId||state.selectedIds[0],getState:()=>state,openDialog,element,button,onEdit:callbacks.onEditFeature,onPreview:callbacks.onPreviewFeatureEdit,onCommitPreview:callbacks.onCommitFeaturePreview,onCancelPreview:callbacks.onCancelFeaturePreview,close:closeDialog});
  if(action==='round')return showRoundTool({getState:()=>state,openDialog,element,button,emit,close:()=>closeDialog(false),setTaskTargetRefresh:f=>{taskTargetRefresh=f;},setGuide:callbacks.onRoundGuide});
  const env={state,openDialog,element,button,addField,readParams,bindParameterForm,setTaskTargetRefresh:callback=>{taskTargetRefresh=callback;}};
  if(action==='profileConstraints')return showProfileConstraintsDialog(env);
  if(['offsetSolid','offsetSurface','draftByPlane','rodJunction'].includes(action))return showDirectModelingDialog(action,env);
  const notes={badge:'选一个平面，生成独立牌仔并保留来源。单面沿法向增厚；双面各占总厚度的一半。全部外露锐边（含孔边）倒小 R；自动取厚度的 5%，上限 0.2 mm。R 过大或圆角失败时整步不提交。',box:'长方体从全局原点沿正 X、Y、Z 方向生成；创建后使用移动设置具体位置。',cylinder:'底面圆心位于全局原点，沿正 Z 方向生成；创建后使用移动设置具体位置。',cone:'底面圆心位于全局原点，沿正 Z 方向生成；创建后使用移动设置具体位置。',sphere:'球心位于全局原点；创建后使用移动设置具体位置。',torus:'圆环中心位于全局原点，轴向为 Z；创建后使用移动设置具体位置。',slot:'总长包含两端半圆；总长须不小于槽宽。起点是刀具入口中心。Z 轴长边沿 X，X 轴沿 Y，Y 轴沿 Z；角度绕正切入轴按右手旋转。',multiHole:'每个坐标是钻孔刀具的全局起点。所有孔沿指定轴方向切入；每个孔都必须实际去除材料，不生成螺纹。',faceHole:'先用鼠标点击平面的孔中心，再打开工具。下方显示点击位置的全局 X、Y、Z，可精确修改；孔中心必须位于所选平面内。先预览再确认。',faceExtrude:'面操作需要先选择一个平面。',sweep:'沿三维折线路径扫掠截面。路径转折过急或自交时可能失败。',loft:'由两个平行 XY 截面生成实体。',split:'平面位置是全局坐标：XY 对应 Z，XZ 对应 Y，YZ 对应 X。分割保留两侧实体，结果为复合体。',extractSolid:'索引从 0 开始。可保留原复合体并提取副本，或仅保留指定实体；操作可撤销。',section:'视图剖切仅影响显示，不修改导出几何。',hole:'从全局 X、Y、Z 起点沿指定轴方向钻孔，孔深单位 mm。钻孔圆柱必须与选中实体相交。',linearPattern:'沿每步位移复制选中实体。数量包含原件；阵列作为一个复合实体保存。',circularPattern:'围绕指定全局 X、Y、Z 轴心和轴方向复制实体。数量包含原件；360° 均匀环绕，部分角度包含起点与终点；结果作为一个复合实体保存。',transform:'相对位移：输入 X、Y、Z 移动量。绝对位置：将实体包围盒中心放到指定全局坐标。旋转和缩放以全局原点为基点；单位 mm / °。',copy:'保留原实体，并按全局 X、Y、Z 位移创建副本；旋转和缩放以全局原点为基点。',mirror:'指定平面的坐标偏置：XY 沿 Z、XZ 沿 Y、YZ 沿 X。可选择保留原件；使用参考锚点时按保存的局部坐标解释。',fillet:'先切换到边并选择需要倒圆的边；如需整件处理，请明确勾选全部边。半径过大可能无法生成。',chamfer:'先切换到边并选择需要倒角的边；如需整件处理，请明确勾选全部边。',shell:'先切换到“面”，选择需要移除的面，再设定壁厚。',extrude:'选择预设轮廓或填写多边形顶点，也可以使用“绘制草图”。',revolve:'XY 平面轮廓绕全局 Y 轴旋转；XZ / YZ 平面轮廓绕全局 Z 轴旋转。距旋转轴为轮廓沿平面水平方向的偏移。'};
  notes.roundEnd='选端部边，按原截面重建整个圆头。适用直线、圆弧组成的规则对称直杆截面。重建深度从最外端向杆身测量，至少为截面半宽。局部可加减料；预览会列出长度变化和保留的小折痕。';
  notes.rounding='选中需要打磨的利角，按来源几何自动生成平滑过渡。无需输入 R；默认只打磨所选边，若必须连同相连锐边才能完成会提示并列出这些边。';
  notes.fillet='选择实体边，或 Ctrl 选择两个相邻面来倒公共边；单选一个面处理其边界。整件模式自动排除相切缝。R 过大或过渡相碰时保留原模型并报告目标边。';
  notes.multiPocket='每个凹槽用全局 XYZ 指定刀具入口中心。切入轴 Z 时宽/高沿 X/Y；轴 X 时沿 Y/Z；轴 Y 时沿 Z/X。cornerRadius 可省略或为 0；每个凹槽都必须实际去除材料。';
  notes.reliefShoulder='选择圆柱浮雕层上方、下方或侧方的平面阶梯。中央与柱面平顺连接（G1），两端保留阶梯端帽（G0）。上下面沿轴向过渡；竖直侧面沿圆周过渡，宽度≤2倍层高且≤半径的10%；复杂边界暂不支持。';
  notes.multiBoss='每行一组 X,Y,Z，共 1 至 64 个凸台底面中心；每个凸台必须与主体连成单一实体并增加材料。需要通孔时另用多位置打孔。';
  notes.chamfer='选择边或相邻面的公共边。可用等距离、双距离、距离加角度；非对称模式的第一距离在当前支撑面上，交换方向可改到另一侧。先核对预览；尺寸过大保留原模型。';
  notes.linearPattern='沿每步位移复制，数量包含原件。默认独立组合；融合模式须把副本连成一个实体，否则拒绝。';
  notes.circularPattern='围绕轴心分布，数量包含原件；360°均分，部分角度含起终点。默认独立组合；融合模式须连成一个实体。';
  notes.box='底面中心放在参考锚点；尺寸沿锚点的 X、Y、Z 方向。';
  notes.cylinder=notes.cone='底面圆心放在参考锚点，轴向沿锚点 Z 方向。';
  notes.sphere='球心放在参考锚点。';
  notes.torus='圆环中心放在参考锚点，轴向沿锚点 Z 方向。';
  notes.hole='输入孔径、孔深和相对参考锚点的起点；钻孔方向必须指向并穿过选中实体。';
  notes.tap='先选面并点击孔中心；按所选平面的内法向加工真实内螺纹。M2 / M2.5 / M3 为名义牙径，采用与丝筒相同的粗牙 V 槽，不含配合公差。深度从入口面算起；孔径及底部须保留在材料内。';
  notes.holeWizard='普通孔、圆柱沉孔和锥形沉头孔共用已锁定目标与入口点。盲孔须停在第一段连续材料内；贯穿由精确中心线计算深度。';
  notes.draftFaces='首版仅支持六个平面、十二条直边的单一棱柱。从模型选择并确认全部四个侧面及固定底面，再选拉出方向和角度；先预览传播范围与尺寸，再提交。其他拓扑会整步拒绝。';
  const placed=['C','T'].includes(placementPolicy(action))||['faceHole','mirror','linearPattern','circularPattern','pathPattern','split','planeSection','referenceExtrude'].includes(action),simpleInsert=['box','cylinder','sphere','cone','torus','hole'].includes(action);
  const d=openDialog(names[action],(placed&&!simpleInsert?'默认按当前参考锚点定位。 ':'')+(advancedNotes[action]||notes[action]||'输入尺寸，创建可编辑的精确实体。'),{returnToSelect:true}),form=element('form',{class:'parameter-form'});
  d.dataset.commandId=action;
  let lockedTargetId=null,lockedTopology=null,pickingTarget=false,pickingSelectionKey=null;
   if(['badge','reliefShoulder','refineShape','hole','holeWizard','draftFaces','multiHole','multiPocket','multiBoss','slot','tap','faceHole','faceExtrude','round','roundEnd','rounding','fillet','chamfer','shell','split','mirror','linearPattern','circularPattern','smoothTransition','profileOffset','thread','faceGroove','innerTurn','outerTurn'].includes(action)){
    const target=element('div',{class:'task-target','data-selection-slot':'target'});
    const selectionKey=()=>JSON.stringify([state.selectedIds[0],state.selectedTopology?.type,state.selectedTopology?.ids]);
    const changeTarget=button('更换目标 / 范围',()=>{pickingTarget=true;pickingSelectionKey=selectionKey();taskTargetRefresh();},'secondary');
    taskTargetRefresh=()=>{const selected=state.selectedIds[0],candidate=state.bodies.find(b=>b.id===selected);if(candidate&&(!lockedTargetId||pickingTarget&&selectionKey()!==pickingSelectionKey)){const changed=lockedTargetId!==selected||JSON.stringify(lockedTopology)!==JSON.stringify(state.selectedTopology);lockedTargetId=selected;lockedTopology=state.selectedTopology?.bodyId===selected?structuredClone(state.selectedTopology):null;pickingTarget=false;pickingSelectionKey=null;if(changed)form.dispatchEvent(new Event('input'));}const name=state.bodies.find(b=>b.id===lockedTargetId)?.name,top=lockedTopology;target.textContent=pickingTarget?'请在视口或对象树选目标实体、边或面；Esc 保留原目标':name?`目标：${name}${top?.ids?.length?` · ${top.type==='face'?'面':'边'} ${top.ids.join(', ')}`:''} · 已锁定`:'目标：未选择 · 请在模型或对象树中选择';target.dataset.ready=String(!!name&&!pickingTarget);for(const button of form.querySelectorAll('button[type="submit"],button[data-preview]'))if(!state.busy)button.disabled=!name||pickingTarget;};
    d._cancelPicking=()=>{if(!pickingTarget)return false;pickingTarget=false;pickingSelectionKey=null;taskTargetRefresh();return true;};
    taskTargetRefresh();d.append(target);
    d.append(changeTarget);
  }
  const round=['rounding','fillet','chamfer'].includes(action),top=lockedTopology;
  const roundScopeHint=round?element('p',{class:'property-callout'}):null;
  if(['sweep','multiHole','multiBoss','curveSweep'].includes(action))form.dataset.path='true';
  if(round)d.append(roundScopeHint);
  const source=action==='pathPattern'?mountPatternSource(form,state,element):null;
  if(source){
    d._acceptSelection=true;
    taskTargetRefresh=source.refresh;
  }
  const readCustom=action==='fittedSurface'?mountFittedForm(form,{addField,readParams,element}):
    isPathTool(action)?mountPathForm(form,action,{addField,readParams,element}):null;
  if(!readCustom)for(const f of fields[action]||[]){const axis=['pointX','pointY','pointZ'].indexOf(f[0]),input=addField(form,f,round&&f[0]==='allEdges'?!(['edge','face'].includes(top?.type)&&top.ids?.length):['tap','faceHole'].includes(action)&&axis>=0?top?.point?.[axis]:action==='draftFaces'&&f[0]==='faceIds'&&top?.type==='face'&&top.ids?.length?top.ids:undefined);if(usesDiameter(action,f[0])){input.value=String(Number(input.value)*2);input.closest('label').querySelector('span').textContent='直径 Ø mm';input.setAttribute('aria-label','直径 Ø mm');}}
  if(action==='badge')configureBadgeForm(form);
  if(action==='fillet'){
    const enabled=addField(form,['wallCap','平背件凹立壁补口',false,'boolean']);
    const more=element('label',{class:'form-field wide'});
    const values=element('input',{type:'text',name:'otherWallRadii',placeholder:'例如 0.35, 0.24, 0.18'});
    more.append(element('span',{},'第二条起各边半径（mm，按选边顺序）'),values);
    form.append(more);
    const refresh=()=>{more.hidden=!enabled.checked||!(lockedTopology?.ids?.length>1);};
    form.addEventListener('input',refresh);
    refresh();
  }
  if(action==='rounding')configureRoundingMode(form);
  if(['multiHole','multiPocket','multiBoss'].includes(action))mountPositionTable(form,action);
  if(action==='holeWizard')configureHoleWizard(form);if(action==='chamfer')configureChamferOptions(form);
  if(action==='draftFaces')configureDraftFaces(form,()=>lockedTargetId,{newTask:true});
  if(placed){const wrap=element('label',{class:'form-field wide work-frame-choice'}),check=element('input',{type:'checkbox',name:'useWorkFrame'});check.checked=action!=='faceHole';if(action==='faceHole')check.addEventListener('change',()=>convertFramePointFields(form,check.checked));wrap.append(check,element('span',{},action==='box'?'使用参考锚点：底面中心放到锚点':action==='faceHole'?'使用参考锚点：孔点与面法向使用局部坐标':placementPolicy(action)==='T'?'使用参考锚点：刀具位置和方向按局部坐标解释':placementPolicy(action)==='X'?'使用参考锚点：轴、平面或向量按局部坐标解释':'使用参考锚点：来源坐标原点放到锚点'));wrap.hidden=simpleInsert;form.append(wrap);}
  if(round){const updateScope=()=>{const top=lockedTopology;if(action==='rounding'){roundScopeHint.textContent=top?.type==='edge'&&top.ids?.length?`打磨范围：所选 ${top.ids.length} 条边。默认不自动扩展到相连边；预览会列出实际扩展范围。`:'请先选择需要打磨的实体边。';return;}roundScopeHint.textContent=form.elements.namedItem('allEdges')?.checked?'当前范围：整个实体的全部锐边，自动排除相切缝。':top?.type==='face'?(top.ids.length>=2?`当前范围：所选 ${top.ids.length} 个面之间的公共锐边。`:'当前范围：所选面的锐利边界（包含孔边）。'):top?.type==='edge'?`当前范围：所选 ${top.ids.length} 条边，自动排除相切缝。`:'请先选中边或面，或勾选处理整个实体的全部锐边。';};form.addEventListener('input',updateScope);form.addEventListener('change',updateScope);updateScope();}
  if(action==='transform')configurePositionForm(form,state.bodies.find(b=>b.id===state.selectedIds[0]));
  if(['hole','holeWizard','multiHole','multiPocket','multiBoss','slot','faceExtrude','fillet','chamfer'].includes(action))form._continueTarget=id=>{if(!id||!state.bodies.some(body=>body.id===id))throw new Error('未获得新的结果实体，请重新选择目标。');lockedTargetId=id;lockedTopology=null;taskTargetRefresh?.();};
  bindParameterForm(form,action,()=>{
    if(readCustom)return {...readCustom(),useWorkFrame:form.elements.useWorkFrame.checked,...(source?{_targetRefs:source.read()}:{})};
    const params=packCommonToolOptions(action,geometryDimensions(action,readParams(form,fields[action]||[])));if(action==='fillet'&&form.elements.wallCap?.checked){
    if(params.allEdges||lockedTopology?.type!=='edge')throw new Error('立壁补口须选中具体的凹立边。');
    const text=form.elements.otherWallRadii.value.trim();
    const extra=lockedTopology.ids.length>1&&text?text.split(/[,，\s]+/).map(Number):[];
    params.wallRadiiMm=[params.radius,...extra];
    if(params.wallRadiiMm.length!==lockedTopology.ids.length||extra.some(r=>!(r>0&&Number.isFinite(r))))
      throw new Error('首条边使用圆角半径，请依次填写其余各边的正半径。');
  }
  if(placed)params.useWorkFrame=form.elements.useWorkFrame.checked;if(round&&action!=='rounding'&&!params.allEdges&&!(['edge','face'].includes(lockedTopology?.type)&&lockedTopology.ids?.length))throw new Error('请先选中边或面，或明确勾选处理整个实体的全部边。');if(action==='rounding'){if(lockedTopology?.type!=='edge'||!lockedTopology.ids?.length)throw new Error('请先选择需要打磨的实体边。');params.specVersion=3;}if(lockedTargetId){params._targetRefs=[lockedTargetId];params._targetTopology=lockedTopology;}return params;},action!=='section');
  if(action==='tap'){
    const refresh=mountTapSchematic({form,element,button,read:()=>readParams(form,fields.tap),faceInfo:callbacks.onTapFace,
      target:()=>({revision:state.revision,document:state.document?.documentId,selected:state.selectedTopology,locked:lockedTopology,picking:pickingTarget})});
    const updateTarget=taskTargetRefresh;
    taskTargetRefresh=()=>{updateTarget();refresh();};
  }
  form.addEventListener('change',()=>refreshProfile(form));refreshProfile(form);d.append(form);taskTargetRefresh?.();form.querySelector('input,select')?.focus();}
 function spatialTransformDialog(action){
  const kind=action==='rotateTool'?'rotate':action==='copy'?'clone':'move',title=kind==='move'?'移动':names[action];action=kind==='clone'?'copy':'transform';
  const specsForTool=kind==='move'?fields.transform.filter(s=>!['rx','ry','rz','scale'].includes(s[0])):fields[action];
  const d=openDialog(title,kind==='rotate'?'设置旋转中心、方向和角度。':kind==='clone'?'保留原实体，按参数创建独立副本。':'设置位移，或将来源点移动到指定位置。',{returnToSelect:true}),form=element('form',{class:'parameter-form'});
  d.dataset.commandId=action;let lockedTargetId=state.selectedIds[0]||null,pickingTarget=false,pickingSelectionKey=null;
  const selectionKey=()=>JSON.stringify(state.selectedIds),target=element('div',{class:'task-target','data-selection-slot':'target'}),changeTarget=button('更换目标',()=>{pickingTarget=true;pickingSelectionKey=selectionKey();taskTargetRefresh();emit('selectMode',{mode:'body'});},'secondary');
  taskTargetRefresh=()=>{if(pickingTarget&&state.selectedIds[0]&&selectionKey()!==pickingSelectionKey){lockedTargetId=state.selectedIds[0];pickingTarget=false;pickingSelectionKey=null;form.dispatchEvent(new Event('input'));}const name=state.bodies.find(b=>b.id===lockedTargetId)?.name;target.textContent=pickingTarget?'点击实体选目标；Esc 保留原目标':name?`目标：${name} · 已锁定`:'目标：未选择 · 点击更换目标';target.dataset.ready=String(!!name&&!pickingTarget);changeTarget.textContent=pickingTarget?'选择目标中…':'更换目标';for(const control of form.querySelectorAll('button[type="submit"],button[data-preview]'))if(!state.busy)control.disabled=!name||pickingTarget;};
  d._cancelPicking=()=>{if(!pickingTarget)return false;pickingTarget=false;pickingSelectionKey=null;taskTargetRefresh();return true;};
  taskTargetRefresh();d.append(target,changeTarget);
  const mode=addField(form,['spatialMode','操作方式',kind==='rotate'?'rotate':'legacy',kind==='rotate'?['rotate']:kind==='move'?['legacy','translate','toPoint','align']:['legacy','translate','toPoint','rotate','scale','align']]);
  const labels={legacy:kind==='clone'?'按参数克隆':'按坐标移动',translate:'沿工作基准位移',toPoint:'来源点移到目标点',rotate:'绕指定枢轴旋转',scale:'绕指定枢轴缩放',align:'面贴合 / 轴对齐'};
  for(const option of mode.options)option.textContent=labels[option.value]||option.value;
  const host=element('div',{class:'parameter-form wide'});form.append(host);
  const xyz=(prefix,label,defaults=[0,0,0])=>['X','Y','Z'].map((axis,i)=>[`${prefix}${axis}`,`${label} ${axis}`,defaults[i]]);
  const refresh=()=>{
   host.replaceChildren();const current=mode.value;
   if(current==='legacy'){for(const spec of specsForTool)addField(host,spec);if(action==='transform')configurePositionForm(form,state.bodies.find(b=>b.id===lockedTargetId));return;}
   const specs=current==='translate'?xyz('delta','沿工作基准轴位移'):
    current==='toPoint'?[['sourceAnchorKind','来源点','bounds-center',['bounds-center','model-origin','bottom-center','point']],...xyz('target','目标局部坐标'),...xyz('source','自定义来源点')]:
    current==='rotate'?[...xyz('pivot','枢轴局部坐标'),...xyz('axis','局部轴向',[0,0,1]),['angleDeg','旋转角度 °',90]]:
    current==='align'?[...xyz('sourcePoint','来源点（世界坐标）'),...xyz('sourceAxis','来源轴（世界方向）',[0,0,1]),...xyz('sourceUp','来源面内方向（世界方向）',[1,0,0]),...xyz('targetPoint','目标点（基准局部）'),...xyz('targetAxis','目标轴（基准局部）',[0,0,1]),...xyz('targetUp','目标面内方向（基准局部）',[1,0,0]),['axisRelation','轴向关系','same',['same','opposite']],['gapMm','沿目标轴间隙 mm',0],['twistAngleDeg','面内扭转角 °',0]]:
    [...xyz('pivot','枢轴局部坐标'),['factor','缩放倍数',1,'positive']];
   for(const spec of specs)addField(host,spec);
   if(current==='align'){const relation=form.elements.namedItem('axisRelation');for(const option of relation.options)option.textContent=option.value==='same'?'同向':'反向';}
   if(current==='toPoint'){const anchor=host.querySelector('[name="sourceAnchorKind"]');for(const option of anchor.options)option.textContent={'bounds-center':'包围盒中心','model-origin':'对象原点','bottom-center':'底面中心',point:'自定义点'}[option.value]||option.value;const update=()=>{for(const axis of ['X','Y','Z'])host.querySelector(`[data-field="source${axis}"]`).hidden=anchor.value!=='point';};anchor.addEventListener('change',update);update();}
  };
  mode.addEventListener('change',refresh);refresh();
  const number=key=>{const input=form.elements.namedItem(key),value=Number(input?.value);if(!input?.value.trim()||!Number.isFinite(value))throw new Error(`${key} 需要有效数值`);return value;};
  const vector=prefix=>['X','Y','Z'].map(axis=>number(`${prefix}${axis}`));
  bindParameterForm(form,action,()=>{
   const current=mode.value;if(!lockedTargetId)throw new Error('请先选择并锁定目标实体。');if(current==='legacy')return {...readParams(form,specsForTool),_targetRefs:[lockedTargetId]};
   const result={mode:current,useWorkFrame:true,_targetRefs:[lockedTargetId]};
   if(current==='translate')result.delta=vector('delta');
   if(current==='toPoint'){const kind=form.elements.namedItem('sourceAnchorKind').value;result.targetPoint=vector('target');result.orientation='preserve';result.placementSourceAnchor=kind==='point'?{kind,point:vector('source')}:{kind};}
   if(current==='rotate'){result.pivot=vector('pivot');result.axisVector=vector('axis');result.angleDeg=number('angleDeg');}
   if(current==='scale'){result.pivot=vector('pivot');result.scale=number('factor');}
   if(current==='align'){for(const key of ['sourcePoint','sourceAxis','sourceUp','targetPoint','targetAxis','targetUp'])result[key]=vector(key);result.axisRelation=form.elements.namedItem('axisRelation').value;result.gapMm=number('gapMm');result.twistAngleDeg=number('twistAngleDeg');}
   return result;
  },true);
  d.append(form);mode.focus();
 }
 function logoDialog(action='logo'){
  const curved=action==='curvedLogo',specs=fields[action];
  const saved=logoDraft;logoDraft=null;
  const d=openDialog('LOGO 雕刻向导',undefined),notice=element('span',{hidden:'',title:'选择图片，校对轮廓，再到画布定位雕刻。'}),form=element('form',{class:'parameter-form'});d.classList.add('logo-wizard');let base=saved?.base||null,guide=null,placing=false,selectionKey='',placingBusy=false,floating=null;
  const importer=createLogoImportUI({initialLogo:base,validateLogoDocument,logoSummary,onLogo(logo){base=logo;refreshTarget();if(logo&&!curved)queueMicrotask(()=>goToCanvas());},async onInvalidate(){if(!curved)stopPlacement();base=null;form.dispatchEvent(new Event('input',{bubbles:true}));previewActive=false;await emit('cancelPreview',{});}});
  const target=element('div',{class:'logo-target-step'}),targetText=element('p');
  const chooseFace=button('到模型上选面和放置点',async()=>{if(!curved){await goToCanvas(true);return;}const values={};for(const spec of specs){const input=form.elements.namedItem(spec[0]);if(input)values[spec[0]]=input.type==='checkbox'?input.checked:input.value;}const hadPreview=previewActive;closeDialog(false);previewActive=false;if(hadPreview)await emit('cancelPreview',{});logoDraft={base,values,action,awaitingFace:true};await emit('selectMode',{mode:'face'});api.setStatus('请在模型目标面上单击放置点；LOGO 设置会自动返回。');},'primary');
  target.append(targetText,chooseFace);
  const refreshTarget=()=>{target.hidden=!base;form.hidden=!base||!curved;const selected=state.selectedTopology,valid=selected?.type==='face'&&selected.ids?.length===1&&selected.point?.length===3,kind=selected?.geomType;targetText.textContent=valid?`已选目标面 ${selected.ids[0]}，放置点 ${selected.point.map(n=>Number(n).toFixed(2)).join(', ')} mm${kind?` · ${kind==='PLANE'?'平面':'曲面'}`:''}`:'到模型上单击目标面，点击处就是 LOGO 放置点。';chooseFace.textContent=valid?'更换目标面和放置点':'到模型上选面和放置点';for(const control of form.querySelectorAll('[data-logo-submit]'))control.disabled=!valid||!base;form.dispatchEvent(new Event('input',{bubbles:true}));if(placing&&valid&&!placingBusy){const key=[state.revision,selected.bodyId,selected.ids[0],...selected.point].join(':');if(key!==selectionKey){selectionKey=key;selectPlacement(selected.bodyId,selected.ids[0],selected.point).catch(error=>api.showError(error));}}};
  logoTargetRefresh=refreshTarget;
  d.append(notice,importer,target);target.title='选择目标面并放置；曲面及跨面仅凹刻、0°拔模。';
  const extra=element('details',{class:'wide logo-placement-advanced'});extra.append(element('summary',{},'旋转、镜像和精确定位'));form.append(extra);specs.forEach(spec=>{const axis=['pointX','pointY','pointZ'].indexOf(spec[0]);addField(['mode','projectionMode','depth'].includes(spec[0])?form:extra,spec,axis>=0?state.selectedTopology?.point?.[axis]:saved?.values?.[spec[0]]);});
  if(!curved){const choice=element('label',{class:'form-field wide work-frame-choice'}),useFrame=element('input',{type:'checkbox',name:'useWorkFrame'});useFrame.checked=false;useFrame.addEventListener('change',()=>convertFramePointFields(form,useFrame.checked));choice.append(useFrame,element('span',{},'使用当前工作基准：放置点和阅读方向按局部坐标解释'));form.append(choice);}
  if(!curved)extra.append(logoPlacementControls(form,()=>base,element,button));
  if(saved)for(const spec of specs){const key=spec[0],input=form.elements.namedItem(key);if(['pointX','pointY','pointZ'].includes(key)||!input||saved.values?.[key]===undefined)continue;if(input.type==='checkbox')input.checked=saved.values[key];else input.value=saved.values[key];}
  const tolerance=element('p',{class:'property-footnote'}),capability=element('p',{class:'form-error wide'});form.addEventListener('input',()=>{if(base?.source?.original?.kind==='local-svg'){const scale=Number(form.elements.namedItem('scale')?.value||1);tolerance.textContent=`当前等比比例下 SVG 轮廓离散误差上限约 ${(0.005*scale).toPrecision(3)} mm；放大后请复核。`;}else tolerance.textContent='';const targetType=state.selectedTopology?.geomType;capability.textContent=!curved&&(targetType&&targetType!=='PLANE'||form.elements.namedItem('projectionMode')?.value==='connectedFaces')&&(form.elements.namedItem('mode')?.value!=='engrave'||Number(form.elements.namedItem('draftAngle')?.value)!==0)?'曲面或跨面投影仅支持凹刻、0°拔模；请明确修改参数。':'';});form.append(tolerance,capability);

  function applyPlacement(value){
   if(!value)return;for(const[key,val]of Object.entries({pointX:value.point[0],pointY:value.point[1],pointZ:value.point[2],scale:value.scale,angle:value.angle,offsetX:value.offsetX,offsetY:value.offsetY,depth:value.depth,mode:'engrave',projectionMode:'singleFace',draftAngle:0})){const control=form.elements.namedItem(key);if(control)control.value=String(val);}
   form.dispatchEvent(new Event('input',{bubbles:true}));importer.notifyLogoPlacement?.();
  }
  function stopPlacement(){placing=false;d._logoPlacing=false;selectionKey='';guide=null;callbacks.onLogoPlacement?.(null);floating?.remove();floating=null;}
  function unfold(){if(!d.open)d.showModal();floating?.setAttribute('aria-expanded','true');}
  async function goToCanvas(changeFace=false){
   if(curved||!base)return;placing=true;d._logoPlacing=true;if(d.open)d.close();
   if(!floating){floating=button('',unfold,'secondary logo-floating-toggle');setLogoButtonIcon(floating,'image','展开 LOGO 设置');floating.setAttribute('aria-expanded','false');q('#viewport').append(floating);}
   if(changeFace){guide=null;selectionKey='';await callbacks.onLogoPlacement?.(null);await emit('selectMode',{mode:'face'});}
   else if(state.selectedTopology?.type!=='face')await emit('selectMode',{mode:'face'});
   refreshTarget();if(!guide)api.setStatus('点击目标面，放置 LOGO。');
  }
  async function selectPlacement(bodyId,faceId,point){
   if(!base)throw new Error('请先载入 LOGO 轮廓。');placingBusy=true;
   try{guide=await callbacks.onLogoPlacement({bodyId,faceId,point,logo:base},{onChange:applyPlacement,onApply:()=>form.requestSubmit(),onSelectFace:()=>goToCanvas(true),onCancel:()=>closeDialog()});placing=true;d._logoPlacing=true;selectionKey=[state.revision,bodyId,faceId,...point].join(':');return guide.get();}finally{placingBusy=false;}
  }
  importer.setLogoPlacementController?.({get:()=>({active:placing,awaitingFace:placing&&!guide,...(guide?.get()||{})}),act:async request=>{
   if(request.action==='fold'){await goToCanvas();return;}
   if(request.action==='unfold'){unfold();return;}
   if(request.action==='place'){await goToCanvas();return selectPlacement(request.bodyId,request.faceId,request.point);}
   if(!guide)throw new Error('请先选择目标面。');
   if(request.action==='position')return guide.update(request.placement||{});
   if(request.action==='align')return guide.align(request.alignment||'center');
  }});
  if(!curved){targetText.hidden=true;setLogoButtonIcon(chooseFace,'image','到画布定位 LOGO');d._onClose=stopPlacement;}
  bindParameterForm(form,action,()=>{if(!base)throw new Error('请先导入有效的 LOGO 文件。');if(state.selectedTopology?.type!=='face'||state.selectedTopology.ids?.length!==1)throw new Error('请先选中一个目标面并点击 LOGO 放置点。');const p=readParams(form,specs,curved?{...logoOperationData(base),mode:'engrave',draftAngle:0}:{...logoOperationData(base),placementVersion:2});if(!curved)p.useWorkFrame=form.elements.useWorkFrame.checked;if(!curved&&(state.selectedTopology.geomType&&state.selectedTopology.geomType!=='PLANE'||p.projectionMode==='connectedFaces')&&(p.mode!=='engrave'||p.draftAngle!==0))throw new Error('曲面或跨面投影仅支持凹刻、0°拔模；请明确修改参数。');p.machiningIntent=uiPatternIntent(action,p);return p;});d.append(form);if(!curved)form.elements.namedItem('depth').value='.2';form.querySelector('button[type="submit"]').textContent='雕刻';for(const control of form.querySelectorAll('.dialog-footer button:not(.secondary)'))control.dataset.logoSubmit='true';form.querySelector('.dialog-footer .secondary')?.setAttribute('data-logo-submit','true');refreshTarget();
 }
 function configureVectorForm(form){const update=()=>{const face=form.elements.namedItem('output').value==='face',height=form.querySelector('[data-field="height"]');height.hidden=face;height.querySelector('input').disabled=face;};form.elements.namedItem('output').addEventListener('change',update);update();}
 function configureHoleWizard(form){configureDrillPointOptions(form);const kind=form.elements.namedItem('kind'),through=form.elements.namedItem('through'),notice=element('p',{class:'property-callout wide','aria-live':'polite'});for(const option of kind.options)option.textContent={plain:'普通孔',counterbore:'圆柱沉孔',countersink:'锥形沉头孔'}[option.value]||option.value;const refresh=()=>{for(const key of ['depthMm','recessDiameterMm','recessDepthMm','includedAngleDeg']){const visible=key==='depthMm'?!through.checked:key==='recessDiameterMm'?kind.value!=='plain':key==='recessDepthMm'?kind.value==='counterbore':kind.value==='countersink',input=form.elements.namedItem(key);input.disabled=!visible;input.closest('[data-field]').hidden=!visible;}const d=Number(form.elements.namedItem('diameterMm').value),D=Number(form.elements.namedItem('recessDiameterMm').value),angle=Number(form.elements.namedItem('includedAngleDeg').value);notice.textContent=kind.value==='countersink'&&D>d&&angle>0&&angle<179?`派生沉头深度：${((D-d)/(2*Math.tan(angle*Math.PI/360))).toFixed(4)} mm；角度是锥体包含角。`:'小孔直径、孔深及沉孔尺寸须按图样明确输入；无真实螺纹几何。';};form.addEventListener('input',refresh);form.addEventListener('change',refresh);form.append(notice);refresh();}

 function vectorProfileDialog(){
  const d=openDialog('导入路径','导入或粘贴闭合矢量路径，直接生成面或实体。轮廓包围盒中心放置于指定全局 XYZ；平面内缩放和旋转围绕此中心。',{returnToSelect:true}),form=element('form',{class:'parameter-form'});let base=null;
  const importer=createLogoImportUI({onError:message=>api.showError(message),onWarning:message=>api.showWarning(message),validateLogoDocument,logoSummary,onLogo(logo){base=logo;form.dispatchEvent(new Event('input',{bubbles:true}));},async onInvalidate(){base=null;form.dispatchEvent(new Event('input',{bubbles:true}));previewActive=false;await emit('cancelPreview',{});}});
  fields.vectorProfile.forEach(spec=>addField(form,spec));const frameChoice=element('label',{class:'form-field wide work-frame-choice'}),useFrame=element('input',{type:'checkbox',name:'useWorkFrame'});useFrame.checked=true;frameChoice.append(useFrame,element('span',{},'使用当前工作基准：轮廓局部坐标放到锚点'));form.append(frameChoice);configureVectorForm(form);bindParameterForm(form,'vectorProfile',()=>{if(!base)throw new Error(t('请先导入或粘贴有效的闭合路径。'));return {...readParams(form,fields.vectorProfile,{regions:base.regions,source:base.source}),useWorkFrame:useFrame.checked};});d.append(importer,element('p',{class:'property-footnote'},'正高度方向 / Positive height: XY → +Z；XZ → −Y；YZ → +X。负高度反向 / Negative height reverses direction.'),form);
 }
 function roundingPreviewSummary(report,params){
  if(params.specVersion!==3)return report?`预览完整加工边：${(report.processedEdgeIds||[]).join('、')}；新增传播边：${report.expandedSelection?.length?report.expandedSelection.join('、'):'无'}。橙色线为原选边，青色线为传播边。确认后应用。`:'预览已生成。可以直接应用，也可以修改参数后重新预览。';
  const region=report?.region,expectedBodyId=params._targetRefs?.[0],expectedEdges=params.scope?.edgeIds||params._targetTopology?.ids;
  if(report?.specVersion!==3||!region||typeof region.sourceBodyId!=='string'||!region.sourceBodyId||['requestedEdgeIds','expandedEdgeIds','affectedFaceIds'].some(key=>!Array.isArray(region[key])||region[key].some(id=>!Number.isInteger(id)||id<0)||new Set(region[key]).size!==region[key].length))throw new Error('打磨预览缺少完整的来源与影响范围回执，请重新预览。');
  if(expectedBodyId&&region.sourceBodyId!==expectedBodyId||expectedEdges&&(region.requestedEdgeIds.length!==expectedEdges.length||expectedEdges.some(id=>!region.requestedEdgeIds.includes(id))))throw new Error('打磨预览与锁定的来源或选边不一致，请重新选择并预览。');
  return `原选边：${region.requestedEdgeIds.join('、')}；跟随边：${region.expandedEdgeIds.length?region.expandedEdgeIds.join('、'):'无'}；影响面：${region.affectedFaceIds.length?region.affectedFaceIds.join('、'):'无'}。橙色线为原选边，青色线为跟随边。核对完整范围后应用。`;
 }
 function endRoundingSummary(r){if(!r)throw new Error('端头预览缺少几何回执');return '端头已重建；长度变化 '+r.lengthChangeMm.toFixed(4)+' mm；减料 '+r.removedVolumeMm3.toFixed(4)+' mm³，加料 '+r.addedVolumeMm3.toFixed(4)+' mm³。'+(r.residualSeams?.length?'保留原截面折痕 '+r.maxHeadAngleDeg.toFixed(3)+'°；整体并非完全相切。':'接缝抽样满足 0.1°。');}
 function refineSummary(report){return report?'面：'+report.before.faceCount+' → '+report.after.faceCount+'；边：'+report.before.edgeCount+' → '+report.after.edgeCount+'。尺寸与材料检查通过，确认后应用。':'预览已生成，确认后应用。';}
 function surfaceFairingDialog(){
  const target=state.selectedIds[0],body=state.bodies.find(item=>item.id===target);
  const d=openDialog('曲面保形修顺','选用与原 STEP 对应的 Z 位移场 JSON。按给定尺度修顺瓣面与共边。',{returnToSelect:true});
  d.dataset.commandId='surfaceFairing';
  const form=element('form',{class:'parameter-form'}),row=element('label',{class:'form-field wide'});
  const picker=element('input',{type:'file',accept:'.json,application/json',required:''});
  row.append(element('span',{},'源件位移场'),picker);form.append(row);
  addField(form,fields.surfaceFairing[0]);
  const scale=form.elements.namedItem('smoothingMm');let recipe=null,readId=0;
  picker.addEventListener('change',async()=>{
    const take=++readId;recipe=null;picker.setCustomValidity('');
    const file=picker.files[0];if(!file)return;
    try{
      if(file.size>2500000)throw new Error('位移场 JSON 超过 2.5 MB');
      const data=JSON.parse(await file.text());if(take!==readId)return;
      if(!data?.field||typeof data.smoothingMm!=='number')throw new Error('请选择有效的源件位移场 JSON');
      recipe=data;scale.value=String(data.smoothingMm);form.dispatchEvent(new Event('input',{bubbles:true}));
    }catch(error){if(take===readId){picker.setCustomValidity(error.message);picker.reportValidity();}}
  });
  bindParameterForm(form,'surfaceFairing',()=>{
    if(!body||!recipe)throw new Error('请选择目标 STEP，并载入对应的位移场');
    return {...recipe,smoothingMm:Number(scale.value),_targetRefs:[target]};
  });
  d.append(element('p',{class:'task-target'},body?`目标：${body.name}`:'请先选择一个 STEP 实体'),form);
 }
 function bindParameterForm(form,op,read,preview=true){
  const comparePreview=isPathTool(op)||isSurfaceSolve(op);
  if(op!=='refineShape'&&form.dataset.skipCalculator!=='true')form.append(createDimensionCalculator(form,{element,button}));
  if(preview&&dialog)dialog.dataset.previewCapable='true';
  const error=element('p',{class:'form-error wide',role:'alert'}),hint=element('p',{class:'preview-hint wide'}),foot=element('div',{class:'dialog-footer wide'}),submit=element('button',{type:'submit',class:'primary'},op==='hole'?'创建孔':op==='sketchProfile'?'完成轮廓':'应用');
  let ready=false,working=false,previewParams;const targetReady=()=>dialog?.querySelector('.task-target')?.dataset.ready!=='false';
  if(preview){const previewButton=button('预览',async()=>{if(working||!targetReady()||!form.reportValidity())return;working=true;previewButton.disabled=true;error.textContent='';try{const params=read();if(comparePreview)previewParams=JSON.stringify(params);const result=await emit('preview',{op,params});if(result===false){ready=false;return;}if(!form.isConnected){await emit('cancelPreview',{});previewActive=false;return;}previewActive=true;const report=result?.roundingReport,sculpt=result?.surfaceSculptReport,fill=result?.surfaceFillReport,freeform=result?.freeformReport;hint.textContent=result?.blendReport?.wallSegments?result.blendReport.wallSegments.map(s=>'边 '+s.edgeId+' R'+s.radius+' mm').join(' · '):freeform?freeformPreviewSummary(freeform):fill?surfaceFillPreviewSummary(fill):sculpt?(sculpt.strategy==='fair'?`最大控点变化 ${sculpt.maxControlShiftMm.toFixed(3)} mm，锁定 ${sculpt.lockedBoundaryEdgeCount} 条边。`:`实际位移 ${sculpt.actualDisplacementMm.toFixed(3)} mm，锁定 ${sculpt.lockedBoundaryEdgeCount} 条边。`):op==='refineShape'?refineSummary(result?.refineReport):op==='roundEnd'?endRoundingSummary(result?.endRoundingReport):op==='rounding'?roundingPreviewSummary(report,params):'预览已生成。可以直接应用，也可以修改参数后重新预览。';ready=true;dialog?.classList.add('preview-dialog');}catch(e){api.showError(e);error.textContent='';ready=false;}finally{working=false;previewButton.disabled=!targetReady();}},'secondary');previewButton.dataset.preview='true';foot.append(previewButton);}
  const continueButton=form._continueTarget?element('button',{type:'submit',class:'secondary','data-continue':'true'},'应用并继续'):null;
  foot.append(button('取消',()=>closeDialog(),'secondary'));if(continueButton)foot.append(continueButton);foot.append(submit);form.append(error,hint,foot);submit.disabled=!targetReady();if(continueButton)continueButton.disabled=!targetReady();form.addEventListener('input',()=>{ready=false;hint.textContent=previewActive?'参数已变化，当前预览已过期。':'';});form.addEventListener('submit',async e=>{e.preventDefault();if(working||!targetReady())return;const keepOpen=e.submitter?.dataset.continue==='true';try{const params=read();if(['roundEnd','rounding'].includes(op)&&(!previewActive||!ready))throw new Error('请先预览并核对实际打磨范围。');working=true;submit.disabled=true;if(continueButton)continueButton.disabled=true;let result;if(previewActive&&ready&&(!comparePreview||previewParams===JSON.stringify(params))){result=await emit('commitPreview',{});if(result!==false)previewActive=false;}else{if(previewActive){const cancelled=await emit('cancelPreview',{});if(cancelled===false)return;previewActive=false;}result=await emit(op,params);}if(result!==false){if(keepOpen){form._continueTarget(state.selectedIds[0]);ready=false;hint.textContent='已应用；结果实体成为下一次加工目标，位置参数可继续修改。';}else closeDialog(false);}else error.textContent='';}catch(ex){api.showError(ex);error.textContent='';}finally{working=false;submit.disabled=!targetReady();if(continueButton)continueButton.disabled=!targetReady();}});
 }
 function quickSpecs(kind){const model=QUICK_MODELS[kind];if(!model)return[];addTranslations({[model.label]:model.labelEn||model.label,...(model.descriptionEn?{[model.description]:model.descriptionEn}:{})});return model.fields.map(field=>{addTranslations({[field.label]:field.labelEn||field.label});if(field.options)for(const o of field.options){choiceNames[o.value]=o.label;addTranslations({[o.label]:o.labelEn||o.label});}return [field.key,field.label,model.defaults[field.key],field.type==='select'?field.options.map(o=>o.value):field.type==='boolean'?'boolean':field.min>0?'positive':field.min===0?'nonnegative':undefined];});}
 function readChainForm(form,specs,base){const p=readParams(form,specs,base);return isChain(p.kind)?normalizeChainSize({...p,linkCount:Number(form.elements.namedItem('linkCount').value),maxLengthMm:Number(form.elements.namedItem('maxLengthMm').value)}):p;}
 function configureChainForm(form,kind,params){
  if(!isChain(kind))return;
  const values=normalizeChainSize({kind,...params},{creation:false}),mode=form.elements.namedItem('sizeMode'),count=form.elements.namedItem('linkCount'),length=form.elements.namedItem('maxLengthMm');
  mode.value=values.sizeMode;count.value=values.linkCount;length.value=values.maxLengthMm;count.step='1';
  const hint=element('p',{class:'property-callout wide',role:'status'});form.append(hint);
  const refresh=()=>{const byLength=mode.value==='length';count.closest('label').hidden=byLength;length.closest('label').hidden=!byLength;count.disabled=byLength;length.disabled=!byLength;count.required=!byLength;length.required=byLength;
   try{const p={kind,...params,...Object.fromEntries(QUICK_MODELS[kind].fields.map(f=>[f.key,f.type==='number'?Number(form.elements.namedItem(f.key).value):form.elements.namedItem(f.key).value]))};const r=chainLayout(p,QUICK_MODELS[kind]);hint.textContent=`预计最多 ${r.linkCount} 节；生成时按内口贴紧求实际节距和总长，以模型属性为准。作为一个链条模型创建。`;}catch(e){hint.textContent=humanError(e);}
  };
  mode.addEventListener('change',()=>{if(mode.value==='length'){count.value=0;if(!(Number(length.value)>0))length.value=50;}else{length.value=0;if(!(Number(count.value)>0))count.value=4;}refresh();});form.addEventListener('input',refresh);refresh();
 }
  function quickModelDialog(initialKind,defaults,libraryLabel){
  if(!initialKind){switchWorkspace('library');return;}
  const model=QUICK_MODELS[initialKind];if(!model)throw new Error('未知快捷模型');
  const values={...model.defaults,...defaults};
  const d=openDialog(libraryLabel||model.label,'设置尺寸，预览后应用到当前工程。');d.classList.add('quick-model-dialog');d.dataset.commandId='quickModel';
  const form=element('form',{class:'parameter-form'}),specs=quickSpecs(initialKind);
  const guide=element('details',{class:'quick-model-dimension-guide'});guide.append(element('summary',{},'尺寸指示图（默认参数）'),modelPreview({kind:initialKind,label:libraryLabel||model.label},{annotated:true}));
  d.append(guide,element('p',{class:'dialog-description'},model.description));
  for(const spec of specs){const input=addField(form,spec,values[spec[0]]),field=model.fields.find(f=>f.key===spec[0]);for(const key of ['min','max'])if(field[key]!==undefined)input.setAttribute(key,field[key]);if(field.type==='number')input.step='any';}
  configureChainForm(form,initialKind,values);
  const readJunction=initialKind==='sliderBuckle'?configureSliderJunctionChoice(form,{element}):params=>params;
  bindParameterForm(form,'quickModel',()=>({...readJunction(readChainForm(form,specs,{...values,kind:initialKind})),useWorkFrame:true}));
  d.append(form,button('取消并返回模型库',async()=>{if(previewActive){await emit('cancelPreview',{});previewActive=false;}closeDialog(false);switchWorkspace('library');},'secondary'));
 }
 function pathFilletDialog(){
    const d=openDialog('二维圆角 · 两边倒 R','在主视图区选择同一截面的两条相邻直边，再输入 R 半径。选择先后不限。',{returnToSelect:true});
    d.dataset.commandId='pathFillet';
    const form=element('form',{class:'parameter-form'}),range=element('p',{class:'property-callout wide'}),label=element('label',{class:'form-field wide'}),radius=element('input',{type:'number',min:'0.000001',step:'any',required:'','aria-label':'二维圆角 R mm'});
    radius.value='0.1';label.append(element('span',{},'圆角半径 R · mm'),radius);
    const error=element('p',{class:'form-error wide',role:'alert'}),submit=element('button',{type:'submit',class:'primary'},'应用圆角'),foot=element('div',{class:'dialog-footer wide'});
    let working=false;
    const refresh=()=>{const s=state.selectedTopology,ids=s?.type==='edge'?s.ids:[];range.textContent=ids?.length?`已选 ${ids.length} 条边：${ids.join('、')}${ids.length!==2?'。请只保留两条相邻直边。':''}`:'请选择竖边，再按住 Shift 点击底边。';submit.disabled=working||ids?.length!==2;};
    taskTargetRefresh=refresh;
    const choose=button('重新选择两条边',async()=>{try{const a=window.webcad.api,result=await a.setView({context:a.createRequestContext(),selectionMode:'edge'});if(result.status==='failed')throw new Error(result.error?.message); }catch(ex){error.textContent=humanError(ex);}},'secondary');
    form.append(range,choose,label,element('p',{class:'property-footnote wide'},'自动修剪两边并插入相切圆弧，保持闭合。修改原始轮廓后，它的移动副本及后续成型会一起重建。'),error);
    foot.append(button('取消',closeDialog,'secondary'),submit);form.append(foot);d.append(form);refresh();
    form.addEventListener('submit',async event=>{event.preventDefault();const selection=state.selectedTopology;if(selection?.type!=='edge'||selection.ids.length!==2)return;
      try{working=true;refresh();error.textContent='';const a=window.webcad.api,result=await a.prepareProfileEdit({context:a.createRequestContext(),bodyId:selection.bodyId,edgeIds:[...selection.ids],mode:'fillet',radiusMm:Number(radius.value),arcId:crypto.randomUUID()});
        if(result.status!=='read')throw new Error(result.error?.message||'圆角计算失败');
        const source=state.document.features.find(f=>f.id===result.sourceFeatureId);await callbacks.onEditFeature?.(source.id,result.profile,source.name);closeDialog(false);
      }catch(ex){error.textContent=humanError(ex);}finally{working=false;refresh();}
    });
 }
 function pathEditDialog(editMode){
    if(editMode==='fillet')return pathFilletDialog();
    const byId=new Map(state.document.features.map(item=>[item.id,item])),live=new Set();
    const visit=id=>{if(live.has(id))return;live.add(id);for(const ref of byId.get(id)?.refs||[])visit(ref);};
    for(const body of state.bodies)visit(body.featureId||body.id);
    const sources=state.document.features.filter(item=>item.op==='sketchProfile'&&live.has(item.id));
    const selected=state.selectedIds.length===1?sources.find(item=>item.id===state.selectedIds[0]):null;
    if(selected)return sketchProfileDialog(selected,{editMode});
    const d=openDialog('选择原始路径','编辑原始解析路径后，后续变换、扫掠等特征将一起重建。请明确选择来源。',{returnToSelect:true});
    if(!sources.length){d.append(element('p',{},'当前工程没有可编辑解析路径。请先绘制轮廓，或通过“矢量取线成面”导入。'),button('绘制轮廓',()=>sketchProfileDialog(),'primary'));return;}
    const select=element('select',{'aria-label':'要编辑的原始路径'});select.append(element('option',{value:''},'请选择原始路径…'));
    for(const source of sources)select.append(element('option',{value:source.id},`${source.name||'轮廓'} · ${source.id.slice(0,8)}`));
    const open=button('编辑所选路径',()=>{const source=sources.find(item=>item.id===select.value);if(source)sketchProfileDialog(source,{editMode});},'primary');open.disabled=true;select.addEventListener('change',()=>{open.disabled=!select.value;});d.append(select,open);
 }
 function sketchProfileDialog(feature=null,{editMode}={}){
    const d=openDialog(feature?'编辑轮廓':'绘制轮廓','选一个形状，或在画图区连续点击绘制。完成轮廓后，用“轮廓加工”拉伸实体。',{returnToSelect:true});
    d.dataset.commandId='sketchProfile';
    const profileRevision=state.revision;
    const form=element('form',{class:'parameter-form'}),editor=mountProfileEditor(form,feature?.params,{getFrame:()=>plane}),note=element('p',{class:'property-footnote wide'},feature?'修改后会按原平面快照重建后续特征；当前锚点变化不会搬动旧轮廓。':'当前参考锚点的位置与方向将在提交时保存为本轮廓的快照。');
    const diagnostic=element('div',{class:'profile-diagnostic wide','aria-live':'polite'});
    let plane=feature?.placement?.frameSnapshot||{origin:[...state.document.referenceSystem.workFrame.origin],quaternion:[...state.document.referenceSystem.workFrame.quaternion]},previousView=null;
    d._readProfile=()=>profileRevision===state.revision?{featureId:feature?.id??null,revision:profileRevision,
      ...editor.inspect(),diagnostic:diagnostic.textContent||null,note:note.textContent||null}:null;
    d._onClose=()=>{if(previousView)callbacks.onProfileViewRestore?.(previousView);};
    form.append(button('正视当前轮廓平面',()=>{const saved=callbacks.onProfileView?.(plane);previousView??=saved;},'secondary'),button('恢复之前视角',()=>{if(previousView){callbacks.onProfileViewRestore?.(previousView);previousView=null;}},'secondary'));
    if(!feature)form.append(button('采用选中的平面',async()=>{try{if(state.selectedTopology?.type!=='face'||state.selectedTopology.ids?.length!==1||!state.selectedTopology.point)throw new Error('请先选中一个精确平面的绘制起点');plane=await callbacks.onFrameAlign?.({origin:[...state.selectedTopology.point],quaternion:[...plane.quaternion]});if(!plane)throw new Error('无法读取绘制平面');note.textContent=`任务绘制面已固定在 ${plane.origin.map(value=>value.toFixed(4)).join(', ')} mm；不会更改全局参考锚点。`;form.dispatchEvent(new Event('input'));}catch(error){diagnostic.textContent=humanError(error);}},'secondary'));
    form.append(button('投影已选精确边',async()=>{try{const selection=state.selectedTopology;if(selection?.type!=='edge'||!selection.bodyId||!selection.ids?.length)throw new Error('请先在模型上选中一条或多条来源边。');const result=await callbacks.onProjectProfile?.({bodyId:selection.bodyId,edgeIds:[...selection.ids],frame:plane});if(result?.status!=='read')throw new Error(result?.error?.message||'投影失败');editor.appendProjected(result.entities);diagnostic.textContent=`已把 ${result.entities.length} 条边正交投影到任务平面，作为辅助线；可在“所属轮廓”中将它们加入外环或孔环。来源已保存几何快照，不自动追随源体。`;}catch(error){diagnostic.textContent=humanError(error);}},'secondary'));
    form.append(button('检查轮廓',()=>{try{const result=inspectProfileModel(editor.read({validate:false}));diagnostic.textContent=result.issues.length?result.issues.map(item=>`${item.issueId}：${item.message}`).join('\n'):'未发现端点间隙、重复直线、零长段或直线交叉。';}catch(error){diagnostic.textContent=humanError(error);}},'secondary'),diagnostic,note);
    if(feature){
      const error=element('p',{class:'form-error wide',role:'alert'}),footer=element('div',{class:'dialog-footer wide'}),submit=element('button',{type:'submit',class:'primary'},'应用轮廓修改');
      footer.append(button('取消',closeDialog,'secondary'),submit);form.append(error,footer);
      form.addEventListener('submit',async event=>{event.preventDefault();try{submit.disabled=true;const params=editor.read();await callbacks.onEditFeature?.(feature.id,params,feature.name);closeDialog(false);}catch(ex){error.textContent=humanError(ex);api.showError(ex);}finally{submit.disabled=false;}});
    }else bindParameterForm(form,'sketchProfile',()=>({...editor.read(),useWorkFrame:true,_placementFrameSnapshot:plane}));
    d.append(form);
    if(editMode)editor.activateEditMode(editMode);
  }
  function booleanDialog(action){
    const selected=[...state.selectedIds],d=openDialog(`${names[action]||action} · 目标与工具`,'明确指定保留主体和加工工具。预览与应用使用相同锁定引用；普通查看其它实体不会改变本次目标。',{returnToSelect:true}),form=element('form',{class:'parameter-form'});
    d.dataset.commandId=action;
    const targetLabel=element('label',{class:'form-field wide'}),target=element('select',{name:'targetId','aria-label':'保留主体'});
    for(const id of selected)target.append(element('option',{value:id},state.bodies.find(body=>body.id===id)?.name||id));
    targetLabel.append(element('span',{},'保留主体'),target);
    const tools=element('p',{class:'wide','aria-live':'polite'}),keepLabel=element('label',{class:'form-field wide'}),keep=element('input',{type:'checkbox',name:'keepTools'});
    keepLabel.append(keep,element('span',{},'保留工具原件'));
    const refresh=()=>{tools.textContent=`加工工具：${selected.filter(id=>id!==target.value).map(id=>state.bodies.find(body=>body.id===id)?.name||id).join('、')}`;};
    target.addEventListener('change',refresh);form.append(targetLabel,tools,keepLabel);refresh();
    bindParameterForm(form,action,()=>({keepTools:keep.checked,_targetRefs:[target.value,...selected.filter(id=>id!==target.value)]}));d.append(form);
  }
  function profileRepairDialog(){
    const sourceId=state.selectedIds[0],feature=state.document?.features?.find(item=>item.id===sourceId&&item.op==='sketchProfile');
    if(!feature)return api.showError('请选择一个可编辑解析轮廓来源。');
    const issues=inspectProfileModel(feature.params).issues.filter(item=>['closureGap','endpointGap'].includes(item.kind));
    const d=openDialog('修复轮廓','从当前解析轮廓派生一个新轮廓。只移动明确列出的问题端点，位移超过允许值会拒绝；原件保留。',{returnToSelect:true}),form=element('form',{class:'parameter-form'});
    d.dataset.commandId='profileRepair';
    if(!issues.length){d.append(element('p',{},'当前来源没有可执行的端点间隙修复。'));d.append(button('关闭',closeDialog,'secondary'));return;}
    const issueInput=element('select',{name:'issueId','aria-label':'待修复端点'}),maxInput=element('input',{type:'number',name:'maxEndpointMoveMm',min:'0.000001',max:'1',step:'any',value:'0.03','aria-label':'最大允许端点位移 mm'});
    for(const issue of issues)issueInput.append(element('option',{value:issue.issueId},`${issue.issueId} · ${issue.distanceMm.toFixed(6)} mm`));
    const issueLabel=element('label',{class:'form-field wide'}),maxLabel=element('label',{class:'form-field wide'});
    issueLabel.append(element('span',{},'待修复端点'),issueInput);maxLabel.append(element('span',{},'最大允许端点位移 mm'),maxInput);
    form.append(element('p',{class:'wide'},`来源：${feature.name||sourceId} · 已锁定；来源保留`),issueLabel,maxLabel);
    bindParameterForm(form,'profileRepair',()=>({issueId:issueInput.value,maxEndpointMoveMm:Number(maxInput.value),_targetRefs:[sourceId]}));
    d.append(form);
  }
  function bindPreviewProperty(form,feature,nameInput,read){
    const submit=element('button',{type:'submit',class:'primary apply-button'},'应用参数');
    submit.disabled=state.busy;
    form.addEventListener('submit',async e=>{
      e.preventDefault();
      try{
        submit.disabled=true;
        await callbacks.onEditFeature(feature.id,read(),nameInput.value.trim());
      }catch(error){api.showError(error);}
      finally{submit.disabled=state.busy;}
    });
    const preview=button('预览修改',async()=>{
      if(state.busy||!form.reportValidity())return;
      try{
        preview.disabled=true;
        const params=read();
        setPropertyDraft(form);
        addPropertyDiscard(form);
        const result=await callbacks.onPreviewFeatureEdit(feature.id,params,nameInput.value.trim());
        if(!result?.preview?.active)return;
        if(!form.isConnected){await callbacks.onCancelFeaturePreview();return;}
        const d=openDialog('预览修改 · '+names[feature.op],'核对原特征与后续模型。取消预览后可继续修改参数。',{returnToSelect:true});
        if(isSurfaceSolve(feature.op)&&result.preview.scope?.kind===feature.op)
          d.append(element('p',{class:'property-callout'},freeformPreviewSummary(result.preview.scope)));
        previewActive=true;
        const apply=button('应用修改',async()=>{
          try{
            apply.disabled=true;
            await callbacks.onCommitFeaturePreview();
            previewActive=false;
            closeDialog(false);
            api.clearPropertyDraft();
          }catch(error){api.showError(error);}
          finally{apply.disabled=false;}
        },'primary');
        const foot=element('div',{class:'dialog-footer'});
        foot.append(button('取消预览',()=>closeDialog(),'secondary'),apply);
        d.append(foot);
      }catch(error){api.showError(error);}
      finally{preview.disabled=false;}
    },'secondary');
    form.append(preview,submit);
  }
  function profileExtrudeDialog(){
    const d=openDialog('轮廓拉伸 / 加工','先选一个已放置的闭合平面轮廓；加料、切除或相交另选一个实体目标。普通查看其他零件不会更换已确认的来源或目标。',{returnToSelect:true}),form=element('form',{class:'parameter-form'});
    d.dataset.commandId='profileExtrude';
    d._acceptSelection=true;
    let sourceId=null,targetId=null,pickingRole=null,pickingKey=null;
    const source=element('div',{class:'task-target'}),target=element('div',{class:'task-target','data-selection-slot':'target'});
    const selectionKey=()=>JSON.stringify(state.selectedIds);
    const candidate=()=>state.bodies.find(body=>body.id===state.selectedIds.at(-1));
    const isPlanarProfile=body=>body?.solidCount===0&&(body.faceCount>0||body.faceGroups?.length>0);
    const capture=role=>{const body=candidate();if(role==='source'&&isPlanarProfile(body))sourceId=body.id;else if(role==='target'&&body?.solidCount>0&&body.id!==sourceId)targetId=body.id;else return false;return true;};
    for(const id of state.selectedIds){const body=state.bodies.find(item=>item.id===id);if(isPlanarProfile(body)&&!sourceId)sourceId=id;else if(body?.solidCount>0&&!targetId)targetId=id;}
    const begin=role=>{pickingRole=role;pickingKey=selectionKey();taskTargetRefresh();emit('selectMode',{mode:'body'});};
    d._cancelPicking=()=>{if(!pickingRole)return false;pickingRole=null;pickingKey=null;taskTargetRefresh();return true;};
    const read=mountPathForm(form,'profileExtrude',{addField,readParams,element});
    const changeTarget=button('更换加工目标',()=>begin('target'),'secondary');
    const extent=form.elements.namedItem('extent'),operation=form.elements.namedItem('operation');
    const refreshFields=()=>{
      target.hidden=changeTarget.hidden=operation.value==='newBody';
      if(target.hidden&&pickingRole==='target'){pickingRole=null;pickingKey=null;}
      taskTargetRefresh();
    };
    taskTargetRefresh=()=>{if(pickingRole&&selectionKey()!==pickingKey&&capture(pickingRole)){pickingRole=null;pickingKey=null;form.dispatchEvent(new Event('input'));}source.textContent=`来源轮廓：${state.bodies.find(body=>body.id===sourceId)?.name||'未选择'}${pickingRole==='source'?' · 请点击轮廓':''}`;target.textContent=`加工目标：${state.bodies.find(body=>body.id===targetId)?.name||'未选择'}${pickingRole==='target'?' · 请点击实体':''}`;source.dataset.ready=String(!!sourceId&&(operation.value==='newBody'||!!targetId)&&!pickingRole);for(const control of form.querySelectorAll('button[type="submit"],button[data-preview]'))if(!state.busy)control.disabled=source.dataset.ready!=='true';};
    extent.addEventListener('change',refreshFields);operation.addEventListener('change',refreshFields);
    d.append(source,button('选择来源轮廓',()=>begin('source'),'secondary'),target,changeTarget);
    bindParameterForm(form,'profileExtrude',()=>{const params=read();if(!sourceId||params.operation!=='newBody'&&!targetId)throw new Error('请明确选择来源轮廓与加工目标。');params._targetRefs=params.operation==='newBody'?[sourceId]:[sourceId,targetId];return params;});
    d.append(form);refreshFields();
  }
  function sketchDialog(){const d=openDialog('绘制草图','选择预设轮廓或交互绘制。水平/垂直吸附是绘制辅助，不是完整约束求解器。',{returnToSelect:true}),form=element('form',{class:'parameter-form'});const specs=[['preset','绘制方式','polygon',['polygon','line','rectangle','circle','roundedRectangle','arc']],['snapHV','水平 / 垂直吸附',true,'boolean'],['snap','网格吸附',true,'boolean'],['width','宽度',30,'positive'],['depth','深度',20,'positive'],['radius','半径',10,'positive'],['cornerRadius','外轮廓圆角',3,'nonnegative'],['startAngle','起始角',0],['endAngle','结束角',90],['closure','封闭方式','sector',['sector','segment']],['height','拉伸高度（负数反向）',5,'nonzero']];Object.assign(choiceNames,{line:'折线轮廓',roundedRectangle:'圆角矩形',arc:'圆弧',sector:'扇形',segment:'弓形',polygon:'多边形'});specs.forEach(spec=>addField(form,spec));const frameChoice=element('label',{class:'form-field wide work-frame-choice'}),useFrame=element('input',{type:'checkbox',name:'useWorkFrame'});useFrame.checked=true;useFrame.disabled=true;frameChoice.append(useFrame,element('span',{},'预设与手绘都使用当前参考锚点平面'));form.append(frameChoice);const refresh=()=>{const preset=form.elements.preset.value;for(const [key]of specs){const keep=key==='preset'||(['snapHV','snap'].includes(key)&&['polygon','line'].includes(preset))||(['width','depth'].includes(key)&&['rectangle','roundedRectangle'].includes(preset))||(key==='cornerRadius'&&preset==='roundedRectangle')||(key==='radius'&&['circle','arc'].includes(preset))||(['startAngle','endAngle','closure'].includes(key)&&preset==='arc')||(key==='height'&&!['polygon','line'].includes(preset));const wrapper=form.querySelector(`[data-field="${key}"]`);wrapper.hidden=!keep;form.elements[key].disabled=!keep;}};form.addEventListener('change',refresh);refresh();bindParameterForm(form,'sketch',()=>({...readParams(form,specs),useWorkFrame:true}),false);d.append(form);}
 async function activateSelectTool(){logoDraft=null;const cancel=previewActive||dialog?.dataset.previewCapable==='true';closeDialog(false);previewActive=false;if(cancel)await emit('cancelPreview',{});return emit('selectTool');}
 function selectionIcon(){return vectorIcon(UI_LAYOUT.icons.selectTool,'selection-arrow');}
 function displaySettingsDialog(){return showDisplaySettings({openDialog,element,button,state,emit,api,closeDialog,finishSelect,finishControl});}
 function run(action){if(action==='deform')return deformDialog({openDialog,element,bindParameterForm,state,queryEnvelope:callbacks.onFfdEnvelope});if(['raisedSpan','groupedCut','boundedFillet','patchOpening'].includes(action)){requireUIRoute(action);return detailDialog({op:action,state,openDialog,closeDialog,element,button,api:window.webcad.api,execute:input=>emit('detailAction',input)});}if(action==='inspectStages'){requireUIRoute(action);return stageReviewDialog({element,button,openDialog,api:window.webcad.api});}if(action==='layoutCheck'){requireUIRoute(action);return layoutCheck({state,openDialog,element,button,emit,trackInspection,api:window.webcad.api});}if(action==='meshReconstruct'){requireUIRoute(action);return showMeshReconstruction({state,openDialog,closeDialog,element,button,api:window.webcad.api,execute:input=>emit('meshReconstructionAction',input)});}if(action==='resizeBody'){requireUIRoute(action);return showBodyResizeDialog({state,openDialog,closeDialog,element,button,emit});}if(PUBLIC_EDITION&&action==='agentGuide')return api.showInfo('Agent 模式不可用','公开版提供本地建模与导出。');if(action==='debug'){requireUIRoute('debug');return api.setDebugPanel(true);}debugJournal.record('ui','open-tool',{action});if(action==='materialSettings')return showMaterialSettings({state,openDialog,element,button,closeDialog,emit});if(workspaceLayout.workspace==='library'&&!['quickModel','quickModelFavorites'].includes(action))applyWorkspaceLayout({workspace:'modeling'});if(state.viewState?.gizmo!=='off'&&(fields[action]||['sketchProfile','sketch','profileExtrude','profileRepair','vectorProfile','logo','curvedLogo'].includes(action)))emit('gizmo',{mode:'off'});if(frameDraft||dialog?.dataset.taskPanel==='true'){discardDraft(()=>{if(frameDraft)closeFrameEditor();closeDialog();run(action);});return;}if(['copySelection','pasteSelection'].includes(action))return emit(action);if(action==='commandSearch')return searchDialog();if(action==='reliefDesign')return showReliefDesignDialog({getState:()=>state,openDialog,element,button,onSave:callbacks.onReliefDesign,onGenerate:callbacks.onReliefDesignGeometry,onPreview:callbacks.onReliefDesignPreview,onPlacement:callbacks.onReliefPlacement,onSelectFace:()=>emit('selectMode',{mode:'face'}),close:closeDialog});if(action==='parameters')return parametersDialog();if(action==='inspectPrintability')return printabilityDialog();if(action==='inspectFit')return inspectFitDialog();if(action==='inspectSurfaceQuality'||action==='inspectWallThicknessMap')return showSurfaceAnalysisDialog(action,{getState:()=>state,openDialog,element,button,emit,trackInspection,api:window.webcad.api});if(action==='inspectThickness')return inspectThicknessDialog();if(action==='inspectSlopeContinue')return showSlopeContinueDialog({getState:()=>state,openDialog,element,button,emit});if(action==='jsWorkbenchSolid'||action==='workbenchPanel'||action==='scriptWorkbench')return showWorkbenchPanel({getState:()=>state,openDialog,element,button,addField,emit,closeDialog});if(action==='inspectDraft')return inspectDraftDialog();if(action==='measureRelation')return measureRelationDialog();if(!['logo','curvedLogo'].includes(action))logoDraft=null;if(action==='agentGuide')return openAgentSettings();if(['precisionSettings','themeSettings','snapSettings','languageSettings'].includes(action))return showWorkspaceSettings(action,{openDialog,element,button,state,emit,closeDialog,getLanguage,setLanguage,translator,api});if(action==='logoFileSettings')return showLogoConverterSettings({openDialog,element,button,closeDialog});if(action==='localCalculation')return showLocalCalculation({openDialog,element,button,closeDialog});if(action==='displayPreferences')return displaySettingsDialog();if(action==='quickDrawing')return showQuickDrawing({getState:()=>state,openDialog,element,button,emit,trackInspection,api:window.webcad.api});if(action==='alignTool')return showAlignBodies({getState:()=>state,openDialog,element,button,emit,setTaskTargetRefresh:f=>{taskTargetRefresh=f;},close:()=>closeDialog(false)});if(action==='selectTool')return activateSelectTool();if(['pathEdit','pathTrim','pathExtend','pathFillet','pathTrimCircle'].includes(action))return pathEditDialog({pathTrim:'trim',pathExtend:'extend',pathFillet:'fillet',pathTrimCircle:'trimCircle'}[action]);if(action==='vectorImport'){const d=openDialog('矢量取线与连接成面','导入工程图，框选产品轮廓，再连接成面。',{returnToSelect:true});d.append(createVectorImportUI({api:window.webcad.api,createFace:callbacks.onCreateVectorFace,onDone:()=>{if(dialog===d)closeDialog(false);}}));return;}if(action==='vectorProfile')return vectorProfileDialog();if(['logo','curvedLogo'].includes(action))return logoDialog(action);if(action==='gizmoTranslate'||action==='gizmoRotate')return emit('gizmo',{mode:action==='gizmoTranslate'?'translate':'rotate'});if(action==='gizmoOff')return emit('gizmo',{mode:'off'});if(action.startsWith('quickModel@'))return quickModelDialog(action.slice(11));if(action==='quickModel'||action==='quickModelFavorites')return switchWorkspace('library');if(action==='sketchProfile')return sketchProfileDialog();if(['union','cut','intersect'].includes(action))return booleanDialog(action);if(action==='profileRepair')return profileRepairDialog();if(action==='profileExtrude')return profileExtrudeDialog();if(profileSolidIds.includes(action)||['revolve','sweep','loft'].includes(action)){const op={revolve:'profileRevolve',sweep:'profileSweep',loft:'profileLoft'}[action]||action;return showProfileSolidDialog(op,{state,openDialog,element,button,addField,readParams,bindParameterForm,setTaskTargetRefresh:callback=>{taskTargetRefresh=callback;},onLegacy:op!==action?()=>actionDialog(action):undefined});}if(action==='sketch')return sketchDialog();if(action==='moveTool'||action==='rotateTool'){closeDialog();return emit('gizmo',{mode:action==='moveTool'?'translate':'rotate'});}if(['transform','copy'].includes(action))return spatialTransformDialog(action);if(fields[action]||['reliefSculpt','meshReliefEdit','meshReliefPlate','meshHeightfieldRelief','heightfieldSculpt','meshBoolean'].includes(action))return actionDialog(action);if(action==='export')return exportDialog();if(action==='help')return helpDialog();if(action==='remove'){if(!state.selectedIds.length)return;const d=openDialog('删除选中实体','此操作保留在建模历史中，可以撤销。');const foot=element('div',{class:'dialog-footer'});foot.append(button('取消',closeDialog,'secondary'),button('删除实体',()=>{closeDialog();emit('remove');},'danger'));d.append(foot);return;}emit(action);}
 function exportDialog(){
   const d=openDialog('导出模型','选择文件格式和对象范围。'),form=element('form');
   for(const [value,title,description] of [
     ['step','STEP / STP','精确实体保留曲面；闭合网格按原三角面写成分面实体。'],
     ['stl','STL','各件按世界坐标写入同一三角网格文件。'],
     ['brep','BREP','OpenCascade 原生精确几何，仅支持精确实体。']
   ]){
     const label=element('label',{class:'export-option'}),input=element('input',{type:'radio',name:'format',value});
     input.checked=value==='step';
     const text=element('div');text.append(element('strong',{},title),element('small',{},description));
     label.append(input,text);form.append(label);
   }
   const scope=element('label',{class:'checkbox-field'}),check=element('input',{type:'checkbox',name:'selected'});
   const selectionLabel=document.createTextNode(''),summary=element('p',{'aria-live':'polite'});
   const submit=element('button',{type:'submit',class:'primary'},'导出文件'),foot=element('div',{class:'dialog-footer'});
   scope.append(check,selectionLabel);
   foot.append(button('取消',closeDialog,'secondary'),submit);
   const measured=element('p',{class:'property-footnote','aria-live':'polite'});
   const preflight=button('核对实面范围',()=>showExactRange(window.webcad.api,updateScope(),measured,preflight),'secondary');
   form.addEventListener('change',()=>{measured.textContent='';measured.request=null;});
   form.append(scope,summary,preflight,measured,foot);
   function updateScope(){
     check.disabled=!state.selectedIds.length;
     if(check.disabled)check.checked=false;
     selectionLabel.data=`仅导出选中实体（${state.selectedIds.length}）`;
     const bodies=check.checked?state.bodies.filter(body=>state.selectedIds.includes(body.id)):state.bodies;
     const meshes=bodies.filter(body=>body.geometryType==='rawMesh');
     const format=form.elements.format.value;
     const openMeshes=format==='step'?meshes.filter(body=>body.meshReport?.closed===false):[];
     const blocked=format==='brep'&&meshes.length;
     summary.textContent=bodies.length?`${check.checked?'选中':'全部'} ${bodies.length} 件（精确 ${bodies.length-meshes.length}，网格 ${meshes.length}）`:'没有可导出的实体。';
     if(blocked)summary.textContent+='。请仅选取精确实体，或选择 STEP / STL。';
     if(openMeshes.length)summary.textContent+=`。STEP 要求闭合网格，请调整对象范围：${openMeshes.map(body=>body.name||body.id).join('、')}。`;
     submit.disabled=!bodies.length||!!blocked||openMeshes.length>0;
     return bodies.map(body=>body.id);
   }
   form.addEventListener('change',updateScope);
   form.addEventListener('submit',e=>{
     e.preventDefault();
     const ids=updateScope();
     if(submit.disabled)return;
     const format=form.elements.format.value;
     closeDialog();emit('export',{format,ids});
   });
   taskTargetRefresh=updateScope;
   d.append(form);updateScope();
 }
 function searchDialog(){const d=openDialog('搜索命令','按名称、旧称或英文 ID 查找可用操作。'),input=element('input',{type:'search',placeholder:'例如：打孔 / hole / 圆角','aria-label':'搜索命令'}),results=element('div',{class:'command-results'}),entries=[...UI_LAYOUT.tabs.flatMap(tab=>tab.groups.flatMap(([,actions])=>actions.map(action=>({action,category:tab.label})))),...UI_LAYOUT.fileMenu.map(item=>({action:item.action,category:'文件'}))],aliases={curveSweep:'脊线 弧长 按弧长 斜面扫掠 变截面 扁带',pathPattern:'沿路径阵列 曲线阵列 沿线复制 切向阵列',profileExtrude:'到指定平面 斜面拉伸 拉伸到斜面',hole:'钻孔 打孔 孔',faceHole:'面上打孔 钻孔',fillet:'倒圆 圆角',chamfer:'倒角',transform:'移动 平移 旋转',importAtFrame:'插入 导入'};const unique=[...new Map(entries.map(item=>[item.action,item])).values()];const render=()=>{const query=input.value.trim().toLocaleLowerCase();results.replaceChildren();for(const item of unique.filter(item=>!query||`${names[item.action]||item.action} ${item.action} ${aliases[item.action]||''}`.toLocaleLowerCase().includes(query)).slice(0,35)){const reason=toolDisabledReason(item.action,state),row=button(`${names[item.action]||item.action} · ${item.category}${reason?' · '+reason:''}`,()=>{closeDialog();run(item.action);},'command-result');row.dataset.commandId=item.action;row.disabled=!!reason&&!['hole','faceHole','fillet','chamfer','transform','copy','slot','pathPattern'].includes(item.action);results.append(row);}if(!results.children.length)results.append(element('p',{},'没有匹配的可用命令'));};input.addEventListener('input',render);d.append(input,results);render();input.focus();}
 function helpDialog(){api.showInfo('WebCAD 使用指南','1. 新建：使用工具栏创建实体，或“绘制草图”后拉伸。\n2. 编辑：选中实体，在右侧修改生成参数；历史条目也可编辑。\n3. 布尔：多选实体后在任务中明确指定保留主体和工具，可选择保留工具原件。\n4. 圆角 / 倒角：先选边或面边界；整件处理须明确勾选全部边，R 值须适合局部厚度。\n5. 视图：左键拖动旋转，滚轮缩放，右键拖动平移。\n6. 保存工程可保留参数和导入源文件；STEP 用于 CAD 交换，STL 用于 3D 打印。\n7. 导入 STEP 可以继续加工，但不能恢复其他 CAD 软件的原始特征树。\n8. 快捷模型新增扁平框和安装板；尺寸按模板字段定义，安装板孔由参数生成。\n9. 多位置打孔：先选择实体，输入 1 至 100 个钻孔起点；启用工作基准时按局部坐标，否则按世界坐标。\n\n所有几何计算在本机浏览器进行。尺寸单位：毫米；角度单位：度。');const viewer=element('div',{class:'property-footnote'});viewer.append(element('a',{href:'./open-source-notices.html',target:'_blank',rel:'noopener noreferrer'},'开源许可'),element('a',{href:'./docs/USER-GUIDE.zh-CN.md',target:'_blank',rel:'noopener noreferrer'},'完整使用手册'),element('a',{href:'./automation/index.md',target:'_blank',rel:'noopener noreferrer'},'页面 API 工具目录'),element('p',{},'读取工具卡、参数单位与限制；静态版不含 IGES 或服务端矢量转换器。'));viewer.append(button('诊断',()=>api.showInfo('诊断',`构建：${__WEBCAD_BUILD__}\n页面 API：${state.kernelReady?'就绪':'未就绪'}\n修订：${state.revision??0}\n显示三角面：${state.renderQuality?.triangleCount??0}`),'secondary'),button('手工 JSON 调试',mcpDialog,'secondary'));dialog.querySelector('.info-content').append(viewer);}
 const header=q('.header-actions');for(const item of UI_LAYOUT.header){const b=button(item.label,()=>run(item.action),item.style||'');b.replaceChildren(actionIcon(item.action));b.setAttribute('aria-label',item.label);b.title=item.label;b.dataset.action=item.action;header.append(b);}
 const languageSelect=element('select',{class:'language-select','aria-label':'Language / 语言','data-no-translate':''});languageSelect.append(element('option',{value:'zh'},'中文'),element('option',{value:'en'},'English'));languageSelect.value=getLanguage();languageSelect.addEventListener('change',()=>{setLanguage(languageSelect.value);translator.translate();emit('language',{language:getLanguage()});});// Language is accessed from the Settings tab.;
 function parametersDialog(){
  requireUIRoute('parameters');
  const read=()=>window.webcad.api.getState({include:['features','summary']});
  const snapshot=read();
  return showParameterEditor({state:snapshot,openDialog,closeDialog,element,button,onApply:patch=>{
    const {documentInstanceId,revision}=read().context;
    if(snapshot.context.documentInstanceId!==documentInstanceId||snapshot.context.revision!==revision)
      throw new Error('工程已变化，请重新打开参数表。');
    return callbacks.onPatchParameters(patch);
  }});
 }
 const aiBadge=element('span',{class:'ai-status'},'页面 API · 启动中');q('.statusbar').insertBefore(aiBadge,q('.kernel-state'));
 const aiDocs=element('a',{href:'./automation/quickstart.md',target:'_blank',rel:'noopener noreferrer',class:'ai-status',title:'后台调用公开 API；连接说明含宿主通道发现。JSON 调试仅供手工使用。'},'AI 接口文档');q('.statusbar').insertBefore(aiDocs,q('.kernel-state'));
 const buildBadge=element('span',{'data-build-id':__WEBCAD_BUILD__,title:__WEBCAD_BUILD__},'构建 '+__WEBCAD_BUILD__.slice(0,8)+(__WEBCAD_BUILD__.endsWith('-working')?' · working':''));q('.statusbar').insertBefore(buildBadge,q('.kernel-state'));
 function updateAI(){const bridge=state.aiStatus,active=bridge&&bridge!=='in-page';const labels={connecting:'Agent 接口连接中',connected:'Agent 接口已连接',working:'Agent 正在执行',disconnected:'Agent 接口已断开',error:'Agent 接口错误'};aiBadge.textContent=active?(labels[bridge]||`Agent 接口 ${bridge}`):`页面 API ${state.kernelReady?'就绪':'启动中'}`;aiBadge.title=`后台页面 API · r${state.revision??0}${active?' · '+bridge:''}`;aiBadge.dataset.state=bridge==='connected'||bridge==='working'||(!active&&state.kernelReady)?'connected':bridge==='error'||bridge==='disconnected'?'error':'pending';}
 function mcpDialog(){const d=openDialog('手工 JSON 调试');mountAIPanel(d,window.webcad.api);}
 q('.document-title').addEventListener('click',()=>{const d=openDialog('重命名工程'),form=element('form'),input=element('input',{type:'text',required:'',maxlength:'100',class:'rename-input'});input.value=state.document?.name||'新建工程';const foot=element('div',{class:'dialog-footer'});foot.append(button('取消',closeDialog,'secondary'),element('button',{type:'submit',class:'primary'},'保存'));form.append(input,foot);form.addEventListener('submit',e=>{e.preventDefault();const name=input.value.trim();if(name){callbacks.onRename?.(name);closeDialog();}});d.append(form);input.focus();input.select();});
 const categories=TOOL_CATEGORIES;
 const toolHelp={selectTool:'左键拖框：左→右全包，右→左相交；Shift 加选；Alt＋左键旋转',group:'将选中实体组合为复合体，保持各实体独立，不做布尔合并',explode:'将复合体中的实体拆成可独立选择和编辑的对象；单一实体请先分割',logo:'选面定位；可选择单面等深或跨相连面投影凹刻',cut:'明确选择保留主体和切除工具，并可保留工具原件',shell:'选面后移除开口面并生成壁厚',fillet:'先选边或面边界；整件全部边须明确勾选；R 值过大会失败',chamfer:'先选边或面边界；整件全部边须明确勾选',sketch:'绘制闭合轮廓，随后拉伸成实体',faceHole:'在选定平面上向实体内部打孔',faceExtrude:'沿选定平面的法向增加或切除材料'};
 function group(label){const g=element('div',{class:'ribbon-group',title:label}),row=element('div',{class:'ribbon-tools'});g.append(row);q('.ribbon').append(g);return row;}
 function inspectDraftDialog(){
  const openedRevision=state.revision,d=openDialog('拔模检查','平面取精确法向，曲面按裁剪域采样。负角提示单向拉出风险，不能证明全局倒扣。'),form=element('form',{class:'parameter-form'}),body=element('select',{'aria-label':'检查实体'}),axis=element('select',{'aria-label':'拉出方向'}),threshold=element('input',{type:'number',step:'any',min:'0',max:'89.999',value:'2','aria-label':'阈值 °'}),result=element('div',{class:'property-callout wide fit-result','aria-live':'polite'});
  for(const item of state.bodies.filter(item=>item.solidCount===1))body.append(element('option',{value:item.id},item.name||item.id));body.value=state.selectedIds.find(id=>state.bodies.some(item=>item.id===id&&item.solidCount===1))||body.value;
  for(const [value,label] of [['0,0,1','+Z'],['0,0,-1','-Z'],['1,0,0','+X'],['-1,0,0','-X'],['0,1,0','+Y'],['0,-1,0','-Y']])axis.append(element('option',{value},label));
  const labelled=(label,input)=>{const wrap=element('label',{class:'form-field'});wrap.append(element('span',{},label),input);form.append(wrap);};labelled('检查实体',body);labelled('拉出方向',axis);labelled('用户阈值 °',threshold);
  const grid=element('select',{'aria-label':'曲面采样'});
  for(const [value,label] of [['11','11 × 11'],['5','5 × 5'],['15','15 × 15'],['','仅解析平面']])
    grid.append(element('option',{value},label));
  labelled('曲面采样',grid);
  form.addEventListener('input',()=>result.replaceChildren());
  const submit=element('button',{type:'submit',class:'primary'},'检查拔模');form.append(submit,result);form.addEventListener('submit',async event=>{event.preventDefault();submit.disabled=true;try{if(openedRevision!==state.revision)throw new Error('模型已变化，请重新打开拔模检查。');const report=await emit('inspectDraft',{bodyId:body.value,pullDirection:axis.value.split(',').map(Number),thresholdDeg:Number(threshold.value),...(grid.value?{curveSamples:Number(grid.value)}:{})});if(report?.status!=='read')return;renderDraftReport(result,report,element);}catch(error){result.textContent=humanError(error);}finally{submit.disabled=false;}});d.append(form);
 }
 function measureRelationDialog(){return showmeasureRelationDialog({state,openDialog,element,emit,publish:callbacks.publishRelation});}

 function inspectThicknessDialog(){return showinspectThicknessDialog({state,openDialog,element,emit});}

 function inspectFitDialog(){return showinspectFitDialog({state,openDialog,element,emit,trackInspection,api:window.webcad.api});}

 function printabilityDialog(){return showprintabilityDialog({state,openDialog,element,trackInspection,api:window.webcad.api});}

 function renderRibbon(){return renderWorkspaceRibbon({q,toolButtons,activeCategory,UI_LAYOUT,group,element,button,run,emit,names,selectionIcon,actionIcon,updateDisabled,updateViewControls});}
 for(const cat of Object.keys(categories)){const tab=button(cat,()=>{activeCategory=cat;renderRibbon();},'ribbon-tab');tab.dataset.category=cat;if(cat==='设置')tab.dataset.hostControlAllowed='true';tab.setAttribute('role','tab');tab.addEventListener('keydown',e=>{const tabs=[...q('.tab-list').children],i=tabs.indexOf(tab);if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;tabs[next].click();tabs[next].focus();}});q('.tab-list').append(tab);}
 function updateViewControls(){const view=state.viewState||{display:'edges',projection:'perspective',grid:true,snap:true,gizmo:'off',selection:'view'};for(const b of q('.ribbon').querySelectorAll('[data-setting]')){const active=String(view[b.dataset.setting])===b.dataset.value;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));}q('.selection-modes').dataset.toolbarMode=view.selection==='view'?'view':'select';for(const b of q('.selection-modes').children){const active=b.dataset.action==='markLocation'?state.interactionMode==='locationMarker':b.dataset.action==='selectTool'?view.selection!=='view'&&view.gizmo==='off':b.dataset.mode===view.selection;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));}for(const [action,mode]of [['gizmoTranslate','translate'],['gizmoRotate','rotate'],['gizmoOff','off']]){for(const b of root.querySelectorAll('[data-action="'+action+'"]')){b.classList.toggle('active',view.gizmo===mode);b.setAttribute('aria-pressed',String(view.gizmo===mode));}}const arrow=q('.ribbon [data-action="selectTool"]');if(arrow){const active=view.selection==='body'&&view.gizmo==='off'&&!state.interactionMode;arrow.classList.toggle('active',active);arrow.setAttribute('aria-pressed',String(active));}const activeTransform=view.gizmo!=='off';transformHelp.hidden=!activeTransform;const transform=view.transform;transformHint.textContent=transform?.blocker==='MULTIPLE_SELECTION'?'请选择一个对象；多个对象可先组合':transform?.blocker==='HIDDEN_SELECTION'?'目标已隐藏，请先显示':!state.selectedIds.length?'点击一个对象，再拖动手柄':view.gizmo==='rotate'?'拖动彩色圆环旋转，松手应用 · Esc 结束':'拖动彩色轴或平面移动，松手应用 · Esc 结束';exactTransform.disabled=hostControlState.locked||state.busy||state.selectedIds.length!==1;for(const [action,mode]of [['moveTool','translate'],['rotateTool','rotate']])for(const b of root.querySelectorAll('[data-action="'+action+'"]')){b.classList.toggle('active',view.gizmo===mode);b.setAttribute('aria-pressed',String(view.gizmo===mode));}q('.view-label').textContent=view.projection==='orthographic'?'正交视图':'透视视图';}
 const selectTool=button('',activateSelectTool);selectTool.append(selectionIcon(),element('span',{},'选择'));selectTool.dataset.action='selectTool';selectTool.title='选择：左键拖框；左→右全包，右→左相交；Shift 加选；Alt＋左键旋转';q('.selection-modes').append(selectTool);const transformHelp=element('div',{class:'transform-help',hidden:''}),transformHint=element('span',{class:'transform-hint',role:'status'}),exactTransform=button('精确输入',()=>{const mode=state.viewState?.gizmo;emit('gizmo',{mode:'off'});spatialTransformDialog(mode==='rotate'?'rotateTool':'moveTool');}),finishTransform=button('完成',()=>activateSelectTool());exactTransform.dataset.action='transform';finishTransform.dataset.action='selectTool';transformHelp.append(transformHint,exactTransform,finishTransform);q('.canvas-panel').append(transformHelp);
 selectTool.setAttribute('aria-label','选择');
 const markLocation=button('',()=>emit('markLocation'));markLocation.append(vectorIcon(['M12 21s7-7 7-12a7 7 0 1 0-14 0c0 5 7 12 7 12Z','M15 9a3 3 0 1 0-6 0 3 3 0 0 0 6 0'],'selection-mode-icon'));markLocation.dataset.navGroup='view';markLocation.dataset.action='markLocation';markLocation.dataset.commandId='markLocation';markLocation.title='标记位置到 AI：点击模型表面；选择箭头模式下也可双击模型';markLocation.setAttribute('aria-label','标记位置到 AI');q('.selection-modes').append(markLocation);
 for(const item of UI_LAYOUT.viewportActions){const b=button('',()=>run(item.action),'gizmo-button');b.append(actionIcon(item.action));b.dataset.action=item.action;b.dataset.commandId=item.action;b.setAttribute('aria-label',item.label);b.title=item.label;q('.view-actions').prepend(b);}
 const undo=button('↶ 撤销',()=>emit('undo')),redo=button('↷ 重做',()=>emit('redo'));undo.title='撤销 · Ctrl + Z';redo.title='重做 · Ctrl + Shift + Z';q('.quick-history').append(undo,redo);
 const modeIconPaths={
  view:['M2.5 12c2.1-3.7 5.2-5.5 9.5-5.5s7.4 1.8 9.5 5.5c-2.1 3.7-5.2 5.5-9.5 5.5s-7.4-1.8-9.5-5.5Z','M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Z'],
  body:['M12 3.5 20 7.8v8.4L12 20.5 4 16.2V7.8L12 3.5Z','M4 7.8 12 12.1 20 7.8','M12 12.1v8.4'],
  face:['M12 3.5 20 7.8v8.4L12 20.5 4 16.2V7.8L12 3.5Z','M4 7.8 12 12.1 20 7.8','M12 12.1v8.4','M4 7.8 12 3.5 20 7.8 12 12.1Z'],
  edge:['M12 3.5 20 7.8v8.4L12 20.5 4 16.2V7.8L12 3.5Z','M4 7.8 12 12.1 20 7.8','M12 12.1v8.4','M4 7.8 12 12.1']
 };
 for(const [label,mode]of [['查看','view'],['选体','body'],['选面','face'],['选线','edge']]){const b=button('',()=>{q('.selection-modes').querySelectorAll('button').forEach(x=>x.classList.toggle('active',x===b));emit('selectMode',{mode});});b.dataset.mode=mode;b.title=mode==='edge'?'选线（边）':label;b.setAttribute('aria-label',mode==='edge'?'选线（边）':label);const icon=vectorIcon(modeIconPaths[mode],'selection-mode-icon');if(mode==='face'){const face=icon.lastElementChild;face.setAttribute('fill','currentColor');face.setAttribute('fill-opacity','.18');}if(mode==='edge')icon.lastElementChild.setAttribute('stroke-width','2.8');b.append(icon,element('span',{},label));if(mode==='view')b.classList.add('active');if(mode==='view')q('.selection-modes').insertBefore(b,markLocation);else{b.dataset.navGroup='select';q('.selection-modes').insertBefore(b,q('.selection-modes [data-mode="view"]'));}}
 for(const [label,action]of [['适合窗口','fit'],['测量','measure']]){const b=button('',()=>emit(action));iconButtonContent(b,action);b.title=label;b.setAttribute('aria-label',label);b.dataset.action=action;q('.view-actions').append(b);};
 
 function updateDisabled(){
  for(const b of startActions.querySelectorAll('button'))b.disabled=!state.kernelReady||state.busy;
  for(const b of toolButtons){const action=b.dataset.action,reason=toolDisabledReason(action,state),guided=['logo','hole','multiHole','multiPocket','multiBoss','slot','tap','faceHole','faceExtrude','round','roundEnd','rounding','fillet','chamfer','shell','split','moveTool','rotateTool','transform','copy','mirror','linearPattern','circularPattern','pathPattern','smoothTransition'].includes(action)&&state.kernelReady&&!state.busy&&state.selectedIds.length<=1;b.disabled=!!reason&&!guided;if(action==='debug')b.dataset.hostControlAllowed='true';b.title=`${b.dataset.group||'工具'} > ${b.dataset.fullLabel||names[action]||b.textContent}${reason?' · '+reason:''}`;}
  undo.disabled=state.busy||!state.undoAvailable;redo.disabled=state.busy||!state.redoAvailable;
  for(const b of header.querySelectorAll('[data-action]'))b.disabled=b.dataset.action!=='save'&&(state.busy||(b.dataset.action==='export'&&(!state.kernelReady||!state.bodies.length)));

  q('.document-title').disabled=state.busy;selectTool.disabled=false;
  for(const b of q('.view-actions').children){b.disabled=!!toolDisabledReason(b.dataset.action,state);}
  const count=state.selectedIds.length,top=state.selectedTopology;
  let hint=!state.kernelReady?'建模内核尚未就绪':!state.bodies.length?'从快捷模型、基本实体或打开 STEP 开始':!count?'选择实体后可加工；Ctrl / Shift 多选':count>1?'已选多个实体：可进行布尔运算或删除；其他加工请只选一个':top?.ids?.length?top.type==='face'?'已选面：圆角/倒角处理该面的全部边界，也可打孔或抽壳':'已选边：圆角/倒角处理这些边':'已选一个实体：圆角/倒角可处理整个实体的全部边';
  if(count>1)hint+=' · '+state.selectedIds.map((id,i)=>(i+1)+'. '+(state.bodies.find(b=>b.id===id)?.name||id)).join(' → ');
  q('.context-text').textContent=hint;q('.clear-selection').disabled=!count||state.busy;
  syncHostControl();
 }
 q('.clear-selection').addEventListener('click',()=>{propertyId=null;callbacks.onSelection?.(null);});
 q('.selection-only').addEventListener('click',()=>callbacks.onTemporaryDisplay?.('selectedOnly'));
 q('.selection-transparent').addEventListener('click',()=>callbacks.onTemporaryDisplay?.('transparentOthers'));
 q('.selection-restore').addEventListener('click',()=>callbacks.onTemporaryDisplay?.('normal'));
 function renderTrees(){const key=JSON.stringify([state.document?.timeline?.entries.at(-1)?.id,state.document?.timeline?.baseId,state.document?.features?.map(f=>[f.id,f.name,f.op,f.suppression]),state.document?.hidden,state.bodies.map(b=>[b.id,b.name]),state.selectedIds]);if(key===lastTreeKey)return;lastTreeKey=key;const bodies=q('.body-tree'),features=q('.feature-tree');bodies.replaceChildren();features.replaceChildren();q('.body-count').textContent=formatBodyCount(state.bodies);q('.feature-count').textContent=state.document?.features?.length||0;for(const body of state.bodies){const row=element('div',{class:`tree-row ${state.selectedIds.includes(body.id)?'selected':''}`});const pick=button('',()=>{},'tree-pick');pick.append(actionIcon(state.document?.features?.find(f=>f.id===body.id)?.op||'box'),element('span',{class:'tree-name'},body.name||body.id));pick.addEventListener('click',e=>{propertyId=null;callbacks.onSelection?.(body.id,e.ctrlKey||e.metaKey||e.shiftKey);});const hidden=state.document?.hidden?.includes(body.id),eye=button('',()=>callbacks.onVisibility?.(body.id),'visibility-button');iconButtonContent(eye,hidden?'eyeOff':'eye');eye.title=hidden?'显示实体':'隐藏实体';eye.setAttribute('aria-label',eye.title);row.append(pick,eye);bodies.append(row);}if(!state.bodies.length)bodies.append(element('div',{class:'tree-empty'},'尚无实体'));
 const {disabled}=suppressionPlan(state.document?.features||[]);
 for(const [index,f]of (state.document?.features||[]).entries()){const b=button('',()=>{propertyId=f.id;lastPropKey='';renderProperties();},'feature-row');b.append(actionIcon(f.op),element('span',{class:'feature-index'},String(index+1).padStart(2,'0')),element('span',{class:'tree-name'},(disabled.has(f.id)?f.suppression?'[已抑制] ':'[上游暂停] ':'')+(f.name||names[f.op]||f.op)));b.dataset.featureId=f.id;b.title='编辑此步骤的参数';features.append(b);}if(!state.document?.features?.length)features.append(element('div',{class:'tree-empty'},'创建操作后显示历史'));
 const timeline=timelineList(state.document||{});if(timeline.entries.length){features.append(element('h3',{class:'section-label'},'工程状态 · '+timeline.storedSteps+' 个'),element('p',{class:'property-footnote'},'点击退回此时可恢复整个工程；此操作可撤销。'+(timeline.prunedSteps?'更早 '+timeline.prunedSteps+' 步已合并。':'')));for(const [i,e]of timeline.entries.entries()){const row=element('div',{class:'tree-row'}),text=element('span',{class:'tree-name'},String(i+1).padStart(2,'0')+' '+e.label),restore=button('↶',()=>emit('restoreHistory',{stateId:e.id}),'tree-visibility');restore.title='退回此时的整个工程';restore.setAttribute('aria-label','退回此时：'+e.label);row.append(text,restore);features.append(row);}}
 filterTree();}
 function renderAppearance(area,body){
  const box=element('section',{class:'appearance-panel','aria-label':'外观属性'});
  box.append(element('h3',{class:'section-label'},'外观'));
  finishSelect.value=state.document?.renderFinish||'';finishSelect.disabled=state.busy||!state.kernelReady;
  box.append(element('p',{class:'property-footnote'},'默认颜色、材质和灯光在「设置 > 渲染设置」中调整。'));
  if(body&&state.selectedIds.includes(body.id)){
    const ids=state.selectedIds;
    box.append(element('div',{class:'appearance-scope'},'选中实体 · '+ids.length+' 个'));
    const label=element('label',{class:'form-field'}),select=element('select',{'aria-label':'选中实体材质','data-metal-finish':'follow'});
    label.append(element('span',{},'材质'));select.append(element('option',{value:''},'跟随工程'));
    for(const [key,preset]of Object.entries(METAL_FINISHES))select.append(element('option',{value:key},preset.label));
    const finishes=ids.map(id=>state.document?.appearance?.[id]||'');
    if(new Set(finishes).size>1)select.append(element('option',{value:'mixed',disabled:''},'多种材质'));
    select.value=new Set(finishes).size>1?'mixed':finishes[0];select.disabled=state.busy;
    select.addEventListener('change',()=>{const key=select.value||null;select.value=new Set(finishes).size>1?'mixed':finishes[0];emit('perPartMetal',{key});});label.append(select);box.append(label);
    const colorRow=element('label',{class:'form-field'});colorRow.append(element('span',{},'设计原色'));
    const controls=element('div',{class:'color-controls'}),color=element('input',{type:'color','aria-label':'设计原色'});
    color.value=state.document?.colors?.[body.id]||state.displayPreferences?.defaultColor||'#aac4d9';color.disabled=state.busy;
    const value=element('span',{class:'color-value','data-no-translate':''},color.value.toUpperCase());
    color.addEventListener('input',()=>{value.textContent=color.value.toUpperCase();});
    color.addEventListener('change',()=>emit('bodyColor',{color:color.value}));
    const reset=button('重置',()=>emit('bodyColor',{color:null}),'secondary');reset.disabled=state.busy;
    controls.append(color,value,reset);colorRow.append(controls);box.append(colorRow,element('p',{class:'property-footnote'},'改原色会将选中实体切到「设计原色」。选金属材质可预览电镀效果。'));
    renderBodySurfaceProperties(box,{state,body,ids,element,button,emit});
  }else box.append(element('p',{class:'property-footnote'},'选择实体后可设置颜色、金属、透明材质和表面贴图。'));
  area.append(box);
 }
 function renderSpatialProperties(area,f){
  const p=f.params,frame=f.placement?.frameSnapshot;
  area.append(element('div',{class:'section-label'},`${names[f.op]||f.op} · ${p.mode}`));
  if(frame)area.append(element('p',{class:'property-footnote'},`本步基准快照：位置 ${frame.origin.map(v=>Number(v.toFixed(3))).join(', ')} mm；方向 ${frame.quaternion.map(v=>Number(v.toFixed(6))).join(', ')}。当前工作基准变化不影响本步。`));
  if(p.mode==='toPoint')area.append(element('p',{class:'property-footnote'},`来源点：${f.placement?.sourceAnchor?.kind||'model-origin'}。更改来源点请重新使用移动工具。`));
  const alignLabels={sourcePoint:'来源点（世界坐标）',sourceAxis:'来源轴（世界方向）',sourceUp:'来源面内方向（世界方向）',targetPoint:'目标点（基准局部）',targetAxis:'目标轴（基准局部）',targetUp:'目标面内方向（基准局部）'};
  const specs=p.mode==='translate'?[...['X','Y','Z'].map((axis,i)=>[`delta${axis}`,`局部位移 ${axis}`,p.delta?.[i]??0])]:
   p.mode==='toPoint'?[...['X','Y','Z'].map((axis,i)=>[`target${axis}`,`目标局部坐标 ${axis}`,p.targetPoint?.[i]??0])]:
   p.mode==='rotate'?[...['X','Y','Z'].map((axis,i)=>[`pivot${axis}`,`枢轴局部坐标 ${axis}`,p.pivot?.[i]??0]),...['X','Y','Z'].map((axis,i)=>[`axis${axis}`,`局部轴向 ${axis}`,p.axisVector?.[i]??(i===2?1:0)]),['angleDeg','旋转角度 °',p.angleDeg]]:
   p.mode==='align'?[...['sourcePoint','sourceAxis','sourceUp','targetPoint','targetAxis','targetUp'].flatMap(key=>['X','Y','Z'].map((axis,i)=>[`${key}${axis}`,`${alignLabels[key]} ${axis}`,p[key]?.[i]??(key.endsWith('Axis')?i===2?1:0:key.endsWith('Up')?i===0?1:0:0)])),['axisRelation','轴向关系',p.axisRelation,['same','opposite']],['gapMm','沿目标轴间隙 mm',p.gapMm],['twistAngleDeg','面内扭转角 °',p.twistAngleDeg]]:
   [...['X','Y','Z'].map((axis,i)=>[`pivot${axis}`,`枢轴局部坐标 ${axis}`,p.pivot?.[i]??0]),['factor','缩放倍数',p.scale,'positive']];
  const form=element('form',{class:'property-form'}),label=element('label',{class:'form-field'}),name=element('input',{name:'featureName',type:'text',required:'',maxlength:'100'});name.value=f.name;label.append(element('span',{},'名称'),name);form.append(label);for(const spec of specs)addField(form,spec);if(p.mode==='align'){const relation=form.elements.namedItem('axisRelation');for(const option of relation.options)option.textContent=option.value==='same'?'同向':'反向';}
  const error=element('p',{class:'form-error',role:'alert'}),submit=element('button',{type:'submit',class:'primary apply-button'},'应用参数');submit.disabled=state.busy;form.append(error,submit);
  form.addEventListener('submit',async event=>{event.preventDefault();try{
    const number=key=>{const input=form.elements.namedItem(key),value=Number(input?.value);if(!input?.value.trim()||!Number.isFinite(value))throw new Error(`${key} 需要有效数值`);return value;};
    const vector=prefix=>['X','Y','Z'].map(axis=>number(`${prefix}${axis}`)),patch=p.mode==='translate'?{delta:vector('delta')}:p.mode==='toPoint'?{targetPoint:vector('target')}:p.mode==='rotate'?{pivot:vector('pivot'),axisVector:vector('axis'),angleDeg:number('angleDeg')}:p.mode==='align'?{...Object.fromEntries(['sourcePoint','sourceAxis','sourceUp','targetPoint','targetAxis','targetUp'].map(key=>[key,vector(key)])),axisRelation:form.elements.namedItem('axisRelation').value,gapMm:number('gapMm'),twistAngleDeg:number('twistAngleDeg')}:{pivot:vector('pivot'),scale:number('factor')};
    submit.disabled=true;await callbacks.onEditFeature?.(f.id,patch,name.value.trim());
   }catch(ex){api.showError(ex);error.textContent='';}finally{submit.disabled=state.busy;}});
  area.append(form);
 }
 let cageEditorState=null;
 function renderProperties(explicitFeature,explicitBody){const f=explicitFeature||state.document?.features?.find(f=>f.id===(propertyId||state.selectedIds[0])),body=explicitBody||state.bodies.find(b=>b.id===(f?.id||state.selectedIds[0]));const key=JSON.stringify([f,state.document?.timeline?.entries.at(-1)?.id,body?.id,body?.bounds,body?.volume,body?.area,body?.metricsDeferred,body?.boundsSource,body?.roundReport,state.selectedTopology,state.selectedIds,state.busy,state.document?.appearance,state.document?.colors,state.document?.surface,state.metalFinish,state.displayPreferences,state.document?.referenceSystem?.workFrame]);if(key===lastPropKey)return;lastPropKey=key;const area=q('.properties');const oldScroll=area.scrollTop;area.replaceChildren();area.scrollTop=oldScroll;for(const row of q('.feature-tree').children)row.classList.toggle('selected',row.dataset.featureId===(propertyId||state.selectedIds[0]));if(!f&&!body){area.append(element('h3',{class:'property-title'},state.document?.name||'新建工程'),element('p',{class:'property-footnote'},`毫米 · ${state.bodies.length} 个实体 · ${state.document?.features?.length||0} 个历史步骤`),element('p',{class:'property-footnote'},`参考锚点：${anchorLabel(state.document?.referenceSystem?.workFrame?.sourceLabel)}`));return;}area.append(element('h3',{class:'property-title'},f?.name||body?.name||'实体'));if(body&&state.selectedIds.length===1)area.append(button('修改实体尺寸',()=>run('resizeBody'),'secondary'));if(body?.bounds?.min?.[2]<-1e-6)area.append(button('落地（最低点 Z=0）',()=>emit('floorSelected',{bodyId:body.id}),'secondary'));if(state.selectedIds.length>1)area.append(element('div',{class:'property-callout'},`已选择 ${state.selectedIds.length} 个实体。相减顺序以选择顺序为准。`));if(state.selectedTopology)renderTopologyRange(area);
 if(f&&!['remove','import'].includes(f.op)){
   requireUIRoute('suppressFeature');
   const history=state.document.features;
   const reason=suppressionPlan(history).disabled.get(f.id);
   const impact=featureImpact(history,f.id);
   if(impact&&(impact.inputs.length||impact.direct.length)){
     const trace=element('details',{class:'property-details'});
     trace.append(element('summary',{},'特征依赖 · 上游 '+impact.inputs.length+'，影响下游 '+impact.dependents.length));
     for(const [label,ids] of [['输入',impact.inputs],['直接使用本步骤',impact.direct]]){
       if(!ids.length)continue;
       trace.append(element('p',{class:'property-footnote'},label));
       for(const id of ids){
         const dependency=history.find(row=>row.id===id);
         trace.append(button(dependency?.name||id,()=>{
           if(propertyDraftDirty){api.showWarning('请先应用或取消属性修改。','存在未提交的修改');return;}
           propertyId=id;lastPropKey='';renderProperties();
         },'secondary'));
       }
     }
     area.append(trace);
   }
   const toggle=button(f.suppression?'恢复特征':'抑制特征',async()=>{
     if(propertyDraftDirty){api.showWarning('请先应用或取消属性修改。','存在未提交的修改');return;}
     toggle.disabled=true;
     try{
       await callbacks.onSetSuppressed(f.id,!f.suppression);
       propertyId=f.id;lastPropKey='';renderProperties();
     }catch(error){api.showError(error);}
     finally{toggle.disabled=false;}
   },'secondary');
   toggle.disabled=state.busy||previewActive;
   toggle.title='保留配方并暂停相关下游操作。恢复时按当前参数重建。';
   area.append(toggle);
   if(reason){
     const names=reason.blockedBy.map(id=>history.find(row=>row.id===id)?.name||id);
     area.append(element('p',{class:'property-callout'},names.length?'上游已暂停，需先恢复 '+names.join('、'):'此特征及依赖步骤已暂停。请保存为可编辑工程以保留配方。'));
     return;
   }
 }
 if(f?.op==='jsWorkbenchSolid'&&f.params?.workbenchId){
   const wbBox=element('div',{class:'property-callout workbench-provenance'});
   wbBox.append(element('p',{},`脚本工作台 · 输出 ${f.params.outputKey||'—'}`));
   wbBox.append(button('打开参数面板',()=>showWorkbenchPanel({getState:()=>state,openDialog,element,button,addField,emit,closeDialog}),'secondary'));
   const pathLabel=f.params?.provenance?.parameterPath?.path || `outputKey=${f.params.outputKey||''}`;
   wbBox.append(element('p',{class:'property-footnote'},`参数路径：${pathLabel}`));
   const range=f.params?.provenance?.sourceRange;
   if(range?.start) wbBox.append(element('p',{class:'property-footnote'},`源码 L${range.start.line}:${range.start.column}`+(range.end?`–L${range.end.line}:${range.end.column}`:'')));
   if(f.params?.provenance?.status&&f.params.provenance.status!=='ok') wbBox.append(element('p',{class:'property-footnote'},`来源状态：${f.params.provenance.status}${f.params.provenance.reason?' · '+f.params.provenance.reason:''}`));
   const sourceBtn=button('查看生成代码',async()=>{
     try{
       const pageApi=callbacks.pageApi || window.webcad?.api;
       if(!pageApi?.workbench?.locateSource){api.setStatus?.('页面 API 不可用','error');return;}
       const context=pageApi.getState?.().context;
       const result=await pageApi.workbench.locateSource({context, bodyId:f.id, featureId:f.id, recompute:true});
       q('.workbench-source-panel')?.remove();
       const panel=element('div',{class:'workbench-source-panel property-callout'});
       panel.append(element('strong',{},'生成代码'));
       if(result.status==='ambiguous'){
         panel.append(element('p',{},'存在多个可选来源，请选择：'));
         for(const c of result.candidates||[]){
           panel.append(button(`${c.outputKey||''} · ${c.parameterPath?.path||''}`,async()=>{
             const one=await pageApi.workbench.locateSource({context, workbenchId:c.instanceId, outputKey:c.outputKey, recompute:true});
             panel.replaceChildren(element('strong',{},'生成代码'), element('pre',{class:'workbench-source-excerpt'}, one.sourceExcerpt||JSON.stringify(one.sourceRange,null,2)));
           },'secondary'));
         }
       }else{
         panel.append(element('pre',{class:'workbench-source-excerpt'}, result.sourceExcerpt || (result.sourceRange?JSON.stringify(result.sourceRange,null,2):(result.reason||result.status||'无来源'))));
         if(result.parameterPath?.path) panel.append(element('p',{class:'property-footnote'},`参数：${result.parameterPath.path}`));
       }
       panel.append(button('关闭',()=>panel.remove(),'secondary'));
       area.prepend(panel);
     }catch(error){callbacks.onError?.(error.message||String(error));}
   },'secondary');
   const paramBtn=button('定位参数',async()=>{
     try{
       const pageApi=callbacks.pageApi || window.webcad?.api;
       if(!pageApi?.workbench?.locateParameters){return;}
       const context=pageApi.getState?.().context;
       const result=await pageApi.workbench.locateParameters({context, bodyId:f.id, featureId:f.id, selectBody:true, recompute:true});
       q('.workbench-param-panel')?.remove();
       const panel=element('div',{class:'workbench-param-panel property-callout'});
       panel.append(element('strong',{},'参数定位'));
       if(result.status==='ambiguous'){
         panel.append(element('p',{},'参数记录不唯一，请选择：'));
         for(const c of result.candidates||[]){
           panel.append(element('p',{class:'property-footnote'},`${c.outputKey} · ${c.parameterPath?.path||''}`));
         }
       }else{
         panel.append(element('p',{},result.parameterPath?.path || '—'));
         if(result.parameterRecord){
           const preview=element('pre',{class:'workbench-source-excerpt'}, JSON.stringify({
             id: result.parameterRecord.id,
             placement: result.parameterRecord.placement,
             parameters: result.parameterRecord.parameters,
             color: result.parameterRecord.color,
           }, null, 2));
           panel.append(preview);
         }
       }
       panel.append(button('关闭',()=>panel.remove(),'secondary'));
       area.prepend(panel);
       propertyId=f.id; lastPropKey='';
     }catch(error){callbacks.onError?.(error.message||String(error));}
   },'secondary');
   wbBox.append(sourceBtn, paramBtn);
   area.append(wbBox);
 }
 if(['transform','copy'].includes(f?.op)&&f.params.sizeMm){renderBodyResizeProperties(area,{feature:f,body,state,element,button,onEdit:callbacks.onEditFeature,onDraftChange:(value,form)=>{if(value){setPropertyDraft(form);addPropertyDiscard(form);}else api.clearPropertyDraft();}});renderAppearance(area,body);return;}
 if(f?.op==='subdBody'){
   const editCage=button('编辑控制笼',()=>{
     requireUIRoute('editSubdCage');
     if(propertyDraftDirty){api.showWarning('请先应用或取消属性修改。','存在未提交的修改');return;}
     try{
       callbacks.onSubdCageEditor({feature:f,openDialog,closeDialog,element,button,
         onStateChange:value=>{cageEditorState=value;}});
     }catch(error){api.showError(error);}
   },'secondary');
   editCage.disabled=state.busy;
   area.append(editCage);
   const approximation=body?.id===f.id?body.subdApproximation:null;
   const detail=approximation?.detailLayer;
   if(detail){
     const report=element('p',{class:'property-callout','data-detail-report':'true'});
     report.textContent=formatSubdDetailReport(detail);
     area.append(report);
   }
   const conversion=approximation?.conversion??approximation?.conversionSummary;
   if(conversion)area.append(element('p',{class:'property-callout'},
     '精确 '+conversion.exactPatchCount+' 面，拟合 '+conversion.fittedPatchCount+' 面'+
     (conversion.fallbackReason?'。回退原因 '+conversion.fallbackReason:'')));
   if(conversion?.adaptive){
     const a=conversion.adaptive;
     const dense=conversion.seams?.dense;
     const status={'budget-exhausted':'已达采样上限',accepted:'已加密','within-tolerance':'初次拟合满足公差',fallback:'已回退','not-applicable':'不需要加密'};
     const mm=value=>Number.isFinite(value)?Number(value.toPrecision(5))+' mm':'未测';
     area.append(element('p',{class:'property-callout'},[
       status[a.status]??a.status,
       '加密 '+a.refinedPatchCount+' 面，单轴最多 '+a.maxGrid+' 站',
       a.before?'初次最大偏差 '+mm(a.before.maxDeviation):'',
       a.after?'加密候选 '+mm(a.after.maxDeviation):'',
       dense?'光顺边每边 51 点，最大夹角 '+(Number.isFinite(dense.maxAngleDeg)?Number(dense.maxAngleDeg.toPrecision(5))+'°':'未测')+'，缺样 '+dense.missingSamples:'',
       a.warning,
     ].filter(Boolean).join('。')));
   }
   const d=approximation?.finalSurfaceDeviation;
   if(d){
     const fmt=n=>Number.isFinite(n)?Number(n.toPrecision(4)):'未测';
     const panel=element('details',{class:'property-details'});
     panel.append(element('summary',{},'最终曲面采样 · 最大偏差 '+fmt(d.maxDeviation)+' mm'),
       element('p',{class:'property-callout'},[
         '平均 '+fmt(d.meanDeviation)+' mm，均方根 '+fmt(d.rmsDeviation)+' mm',
         '有效 '+d.sampleCount+' 点，失败 '+d.failedSamples+' 点',
         d.fitGridOverlap?'与拟合网格重合 '+d.fitGridOverlap+' 点':'',
         d.worstPoint?'最差面 '+d.worstPoint.faceIndex+'，'+(d.coordinateSystem==='world'?'世界':'控制笼局部')+' XYZ ['+d.worstPoint.nearest.map(fmt).join(', ')+'] mm':'',
         '仅代表采样点到缝合面距离',
       ].filter(Boolean).join('。')));
     area.append(panel);
   }
 }
 if(f?.op==='spatialSpline'){
   area.append(button('编辑样条点',()=>showFreeformDialog('spatialSpline',{editing:f,getState:()=>state,openDialog,element,button,emit,
     mountHandles:callbacks.onSplineHandles,setVertexPicking:callbacks.onSurfaceFillVertexPicking,
     onEdit:callbacks.onEditFeature,closeDialog,showError:error=>api.showError(error)}),'secondary'));
 }
 if(f?.op==='profileConstraints'){renderConstraintProperties({area,feature:f,body,element,addField,onEdit:callbacks.onEditFeature,onError:message=>api.showError(message)});return;}
 if(f?.op==='relief'&&f.params?.layers){const compileButton=button('轮廓保护升级',()=>showContourUpgrade({feature:f,openDialog,element,button,prepareUpgrade:callbacks.onPrepareReliefTopologyUpgrade,applyUpgrade:callbacks.onApplyReliefTopologyUpgrade,close:closeDialog}),'secondary');compileButton.disabled=state.busy;area.append(compileButton);}
 if(body?.freeformReport?.kind==='surface-match'||body?.freeformReport?.seamQuality){
   const r=body.freeformReport,c=r.seamQuality||r.after;
   const fmt=v=>Number.isFinite(v)?Number(v.toPrecision(4)):'未测';
   area.append(element('p',{class:'property-callout'},'接界采样 · 间隙 '+fmt(c.maxGapMm)+' mm，法向夹角 '+fmt(c.maxAngleDeg)+'°，横向法曲率差 '+fmt(c.maxCurvatureDeltaPerMm)+' mm⁻¹'+
     (c.missingSamples?'，缺测 '+c.missingSamples+' 点':'')));
 }
 if (body?.surfaceSculptReport?.actualDisplacementMm !== undefined) {
   const sculpt = body.surfaceSculptReport;
   const message = [
     '实际位移 ' + Number(sculpt.actualDisplacementMm.toFixed(5)) + ' mm',
     '影响半径 ' + sculpt.influenceMm + ' mm',
     '移动 ' + sculpt.changedControlPoints + ' 个控制点',
     '边界最大漂移 ' + Number(sculpt.maxBoundaryDriftMm.toPrecision(3)) + ' mm',
   ];
   area.append(element('p',{class:'property-callout'},message.join(' · ')));
 }
 if(body?.surfaceSculptReport?.quality){
   const q=body.surfaceSculptReport.quality;
   const panel=element('details',{class:'property-details'});
   panel.append(element('summary',{},'光顺前后对照 · 采样最大偏差 '+q.maxDeviationMm.toPrecision(4)+' mm'),
     element('p',{class:'property-callout'},'峰值曲率 '+q.before.maxAbsCurvaturePerMm.toPrecision(4)+' → '+q.after.maxAbsCurvaturePerMm.toPrecision(4)+' mm⁻¹，法向最大变化 '+q.maxNormalChangeDeg.toPrecision(4)+'°，有效 '+q.validSamples+' 点，缺测 '+q.missingSamples+' 点。'));
   const before=q.before.meanSquaredCurvaturePerMm2,after=q.after.meanSquaredCurvaturePerMm2;
   if(Number.isFinite(before)&&Number.isFinite(after)){
     const trend=q.improved===true?'下降':q.improved===false?'未下降':'未验证';
     panel.append(element('p',{class:'property-callout'},
       '面积加权曲率平方均值 '+before.toPrecision(5)+' → '+after.toPrecision(5)+' mm⁻²（'+trend+'）。'));
   }
   const boundary=q.protectedBoundary;
   if(Number.isInteger(boundary?.holeCount)&&Number.isFinite(boundary.maxDriftMm))
     panel.append(element('p',{class:'property-callout'},
       '保留孔环 '+boundary.holeCount+' 个，边界最大偏移 '+Number(boundary.maxDriftMm.toPrecision(5))+' mm。'));
   area.append(panel);
 }
 if(body?.detailReport){const panel=element('details',{class:'property-details'});panel.append(element('summary',{},'精确造型 · 验证与耗时'),element('pre',{class:'info-content'},JSON.stringify(body.detailReport,null,2)));area.append(panel);}
 if(body?.chainReport)area.append(element('p',{class:'property-callout'},`${body.chainReport.linkCount} 节链条 · 实际总长 ${Number(body.chainReport.lengthMm.toFixed(3))} mm · 节距 ${Number(body.chainReport.pitchMm.toFixed(3))} mm`));
 if(body?.threadReport)area.append(element('p',{class:'property-callout'},`实际 V 槽螺纹 · 螺距 ${body.threadReport.pitchMm} mm · 径向牙深 ${body.threadReport.depthMm} mm · 轴向长度 ${body.threadReport.lengthMm} mm。未使用标准规格或配合公差库。`));
 const details=element('details',{class:'property-details',open:''});
 details.append(element('summary',{},'尺寸、体积与面积'));
 if(body?.bounds){
   const dims=body.bounds.max.map((v,i)=>v-body.bounds.min[i]);
   const stats=element('div',{class:'geometry-stats'});
   const fields=[['包围 X',dims[0],'mm'],['包围 Y',dims[1],'mm'],['包围 Z',dims[2],'mm'],['实测体积',body.volume,'mm³'],['总表面积',body.area,'mm²']];
   for(const [label,value,unit] of fields){
     if(value==null&&!body.metricsDeferred)continue;
     const row=element('div');
     const text=value==null?'待计算':Number(value).toLocaleString('zh-CN',{maximumFractionDigits:3})+' '+unit;
     const estimate=['conservative-display-box','transformed-display-bounds','assembly-display-bounds'].includes(body.boundsSource)&&unit==='mm';
     row.append(element('span',{},estimate?'估算 '+label:label),element('strong',{},text));stats.append(row);
   }
   details.append(stats);
   if(body.volumeCheck){
     const {status,rawVolumeMm3,faces,reason}=body.volumeCheck;
     const summary=status==='converged'
       ?'已分段复核 '+faces.length+' 张周期裁剪面。'
       :'周期面体积未确认（'+reason+'），请检查裁剪范围。';
     details.append(element('p',{class:'property-footnote'},summary+'原始读数 '+rawVolumeMm3.toFixed(6)+' mm³。'));
   }
   if(body.metricsDeferred){
     requireUIRoute('measure');
     const calculate=button('计算精确尺寸、面积与体积',async()=>{
       const a=window.webcad.api;calculate.disabled=true;
       try{
         const measured=await a.measure({context:a.createRequestContext(),bodyId:body.id});
         if(measured.status==='failed'&&calculate.isConnected)api.showError(measured.error);
       }finally{calculate.disabled=state.busy;}
     },'secondary');
     calculate.disabled=state.busy;
     details.append(calculate);
   }
   const displayBounds=['conservative-display-box','transformed-display-bounds'].includes(body.boundsSource);
   details.append(element('p',{class:'property-footnote'},displayBounds?'当前 X/Y/Z 为显示用包围尺寸，可按需精确测量。':'X/Y/Z 是当前方向的包围尺寸。总表面积含孔壁与内腔；组合件按组成面累加。'));
 }
if(body?.badgeReport){const r=body.badgeReport;area.append(element('p',{class:'property-callout'},`牌仔：总厚 ${r.thicknessMm} mm · ${r.side==='double'?'双面各半':'单面'} · ${r.radiusMode==='auto'?'自动 ':''}R${r.radiusMm} mm · 已倒圆 ${r.roundedEdgeCount} 条锐边（含孔边）。`));}if(body?.repairReport){const repair=body.repairReport;area.append(element('p',{class:'property-callout'},'修复回执：实体 '+repair.changedEntityId+' 的 '+repair.changedEndpoint+' 实际移动 '+repair.actualMoveMm.toFixed(6)+' mm；允许值 '+repair.maxEndpointMoveMm+' mm。来源 '+repair.sourceId+' 保留。'));}if(body?.transitionReport){const r=body.transitionReport;area.append(element('p',{class:'property-callout'},`已联动处理 ${r.processedSeams} 条接缝 · R${r.radius} mm。${r.remainingSharpEdgeCount?`其余 ${r.remainingSharpEdgeCount} 条锐边未处理（含未选面结束边界）。`:'接缝法向抽样未发现残留锐边。'}此检查不包含所有顶点的连续性证明。`));}if(body?.roundReport){const r=body.roundReport;area.append(element('p',{class:'property-callout'},r.control?.kind==='fixed-radius'?'圆润 · 整面边界；沿用已有 R '+r.radiusMm+' mm。四角为自由曲面（非各向恒 R），保留 '+r.isolatedCornerTerminations+' 个孤立尖棱终止点。':r.mode==='end'?'圆润 · 圆头；范围 '+r.resolved.depthMm+' mm，方向 '+r.resolved.axis+(r.resolved.direction===1?'+':'−'):'圆润 · 边缘；实际 R '+r.radiusMm+' mm。'));}if(body?.endRoundingReport)area.append(element('p',{class:'property-callout'},endRoundingSummary(body.endRoundingReport)));if(body?.roundingReport){const r=body.roundingReport,d=r.effectiveSpec||{},size=r.specVersion===3?('打磨强度 '+(r.requestedSpec?.strength??1)+' · 影响边 '+(r.processedEdgeIds?.length??0)+' / 面 '+(r.region?.affectedFaceIds?.length??0)):r.specVersion===2?(r.requestedSpec.sizeMm+' mm'):r.mode==='width'?('A '+d.widthAMm+' mm / B '+d.widthBMm+' mm'):r.mode==='variable'?('R '+d.laws?.[0]?.stations?.[0]?.radiusMm+' → '+d.laws?.[0]?.stations?.at(-1)?.radiusMm+' mm'):('R '+d.radiusMm+' mm');area.append(element('p',{class:'property-callout'},(r.specVersion===3?'自动打磨：':'圆角：')+size+(r.validation?.endpoints==='not_yet_verified'?' · 端部验证未完成':'')));}if(propertyId)area.append(element('p',{class:'property-callout'},'正在编辑历史步骤；应用后会重建后续模型'));if(f?.op==='sketchProfile'){area.append(button('编辑轮廓',()=>sketchProfileDialog(f),'secondary'));area.append(element('p',{class:'property-footnote'},'解析线、三点圆弧和圆保留可编辑参数；修改后按原平面快照重建。'));if(body)area.append(details);return;}if(f&&['transform','copy'].includes(f.op)&&f.params?.mode){renderSpatialProperties(area,f);if(body)area.append(details);renderMaterialProperties(area,body,{state,element,emit});renderAppearance(area,body);return;}if(f?.op==='relief'&&f.params?.layers){area.append(layeredReliefProperties({feature:f,element,button,onEdit:callbacks.onEditFeature,onSculpt:()=>showReliefSculptDialog({featureId:f.id,getState:()=>state,openDialog,element,button,onEdit:callbacks.onEditFeature,onPreview:callbacks.onPreviewFeatureEdit,onCommitPreview:callbacks.onCommitFeaturePreview,onCancelPreview:callbacks.onCancelFeaturePreview,close:closeDialog}),getBusy:()=>state.busy}));if(body)area.append(details);renderMaterialProperties(area,body,{state,element,emit});renderAppearance(area,body);return;}if(f){if(['autoRound','smoothTransition'].includes(f.op))area.append(element('p',{class:'property-callout'},'可直接修改下面的 R 半径再应用：增大更圆，减小退回。系统从该步骤的源几何重建，不会在圆角上重复叠加。历史步骤也可修改；后续特征失败时保留原模型。'));area.append(element('div',{class:'section-label'},`${names[f.op]||f.op} · 参数`));const specs=f.op==='rounding'&&f.params?.specVersion===1?legacyRoundingFields:f.op==='rounding'&&f.params?.specVersion===2?legacyUnifiedRoundingFields:f.op==='quickModel'?quickSpecs(f.params?.kind):f.op==='logo'&&f.params?.placementVersion!==2?fields.logo.filter(s=>!['pointX','pointY','pointZ'].includes(s[0])):fields[f.op]||[],form=element('form',{class:'property-form'}),nameLabel=element('label',{class:'form-field'});nameLabel.append(element('span',{},'名称'));const nameInput=element('input',{name:'featureName',type:'text',required:'',maxlength:'100'});nameInput.value=f.name||names[f.op]||f.op;nameLabel.append(nameInput);form.append(nameLabel);
 if(isSurfaceSolve(f.op)){
   if(body?.freeformReport?.kind===f.op)area.append(element('p',{class:'property-callout'},freeformPreviewSummary(body.freeformReport)));
   const read=f.op==='fittedSurface'?mountFittedForm(form,{element,addField,readParams},f.params):mountConstructionEdit(form,f,element);
   bindPreviewProperty(form,f,nameInput,read);
   area.append(form);
   if(body)area.append(details);
   renderMaterialProperties(area,body,{state,element,emit});renderAppearance(area,body);return;
 }
 if(isPathTool(f.op)){
   const pattern=body?.pathPatternReport,sampling=body?.loftReport?.spineSampling;
   if(f.op==='pathPattern'){
     const source=state.document.features.find(row=>row.id===f.refs[0]);
     const stats=pattern?' · 路径长 '+pattern.totalLengthMm.toFixed(4)+' mm · 弧长节距 '+pattern.pitchMm.toFixed(4)+' mm · '+pattern.solidCount+' 个实体':'';
     area.append(element('p',{class:'property-callout'},'原件为 '+(source?.name||f.refs[0])+stats));
   }
   if(f.op==='curveSweep'&&sampling?.distribution==='arcLength'){
     area.append(element('p',{class:'property-callout'},'脊线弧长 '+sampling.totalLengthMm.toFixed(4)+' mm · '+sampling.generatedCount+' 站'));
   }
   bindPreviewProperty(form,f,nameInput,mountPathForm(form,f.op,{element,addField,readParams},f.params));
   area.append(form);
   if(body)area.append(details);
   renderMaterialProperties(area,body,{state,element,emit});renderAppearance(area,body);return;
 }
 if(['logo','curvedLogo','vectorProfile'].includes(f.op)&&f.params?.regions){area.append(logoSummary(f.params,f.op==='vectorProfile'));area.append(element('p',{class:'property-footnote'},f.op==='vectorProfile'?'独立路径成型，可修改平面、位置、比例及生成类型。':f.op==='curvedLogo'?advancedNotes.curvedLogo:f.params?.placementVersion===2?'按保存的精确目标面重建；若面改变，请重新定位。':'旧版平面 LOGO。'));}if(['sweep','multiHole','curveSweep'].includes(f.op))form.dataset.path='true';specs.forEach(spec=>{const axis=['pointX','pointY','pointZ'].indexOf(spec[0]);const planeKey=/^plane(Point|Normal)([XYZ])$/.exec(spec[0]),planeIndex=planeKey?'XYZ'.indexOf(planeKey[2]):-1;const value=planeKey?f.params?.[planeKey[1]==='Point'?'planePoint':'planeNormal']?.[planeIndex]:f.op==='logo'&&spec[0]==='draftAngle'?(f.params?.draftAngle??0):['tap','faceHole','curvedLogo','logo'].includes(f.op)&&axis>=0?f.params?.point?.[axis]:spec[0]==='allEdges'?(f.op==='rounding'?f.params?.scope?.kind==='body':f.params?.allEdges??!(f.params?.edgeIds?.length||f.params?.faceIds?.length)):spec[0]==='excludeEdgeIds'?f.params?.scope?.excludeEdgeIds:spec[0]==='propagateTangent'?f.params?.propagation==='tangent-chain':spec[0]==='radiusStartMm'?f.params?.laws?.[0]?.stations?.[0]?.radiusMm:spec[0]==='radiusEndMm'?f.params?.laws?.[0]?.stations?.at(-1)?.radiusMm:spec[0]==='stationRows'?f.params?.laws?.[0]?.stations?.slice(1,-1):spec[0]==='chainDirection'?f.params?.laws?.[0]?.direction:displayDimension(f.op,spec[0],f.params?.[spec[0]]);const dimensionInput=addField(form,spec,f.op==='subdBody'?subdEditValue(f.params,spec[0]):value);if(f.op==='round'&&body?.roundReport?.control?.kind==='fixed-radius'&&spec[0]==='strength'){dimensionInput.disabled=true;dimensionInput.closest('label').hidden=true;}if(usesDiameter(f.op,spec[0])){dimensionInput.closest('label').querySelector('span').textContent='直径 Ø mm';dimensionInput.setAttribute('aria-label','直径 Ø mm');}});if(f.op==='quickModel')configureChainForm(form,f.params.kind,f.params);if(f.op==='rounding')configureRoundingMode(form);if(f.op==='holeWizard')configureHoleWizard(form);if(f.op==='chamfer')configureChamferOptions(form);if(f.op==='draftFaces')configureDraftFaces(form,()=>f.refs?.[0]);if(f.op==='badge')configureBadgeForm(form);if(f.op==='relief'){form.append(button('浮雕精修…',()=>showReliefSculptDialog({featureId:f.id,getState:()=>state,openDialog,element,button,onEdit:callbacks.onEditFeature,onPreview:callbacks.onPreviewFeatureEdit,onCommitPreview:callbacks.onCommitFeaturePreview,onCancelPreview:callbacks.onCancelFeaturePreview,close:closeDialog}),'secondary'));for(const option of form.querySelectorAll('[name=mode] option'))option.textContent=option.value==='emboss'?'浮雕 · 向外起伏':'凹雕 · 向内起伏';form.append(element('p',{class:'property-footnote'},'来源：'+(f.params.source?.name||'高度网格')+' · '+f.params.values.length+'×'+f.params.values[0].length+'；三次曲面平滑近似，起伏高度是上限。'));}if(f.op==='logo')form.append(logoPlacementControls(form,()=>f.params,element,button));if(f.op==='transform')configurePositionForm(form);if(f.op==='vectorProfile')configureVectorForm(form);refreshProfile(form);form.addEventListener('change',()=>refreshProfile(form));const error=element('p',{class:'form-error',role:'alert'}),submit=element('button',{type:'submit',class:'primary apply-button'},'应用参数');submit.disabled=state.busy;form.append(error,submit);form.addEventListener('submit',async e=>{e.preventDefault();try{const p=readFeatureParams(form,specs,f.params,f.op);submit.disabled=true;await callbacks.onEditFeature?.(f.id,p,nameInput.value.trim());}catch(ex){api.showError(ex);error.textContent='';}finally{submit.disabled=state.busy;}});area.append(form);if(f.op==='import')area.append(element('p',{class:'property-footnote'},body?.geometryType==='rawMesh'?'原始网格完整保留；可定位、测量和完整导出。实体资格未核验，精确面边、布尔与倒角工具暂不适用。':'导入几何保留精确形状。可使用工具栏继续移动、布尔、倒角等加工；不包含原软件特征树。'));}if(body)area.append(details);renderMaterialProperties(area,body,{state,element,emit});renderAppearance(area,body);}
 function renderTopologyRange(area){const selected=state.selectedTopology,wrap=element('div',{class:'topology-detail'});wrap.append(element('p',{},`${selected.type==='face'?'面':'边'}范围 · ${selected.ids.length} 项`));for(const id of selected.ids)wrap.append(button(`${id} ×`,()=>callbacks.onRemoveTopology?.(id),'secondary'));wrap.append(button('清空范围',()=>callbacks.onRemoveTopology?.(null),'secondary'));area.append(wrap);}
 function topologyLabel(t){if(Array.isArray(t))return t.map(topologyLabel).join(' · ');if(typeof t!=='object')return String(t);const type=t.type||t.mode||'';if(t.ids?.length)return '已选'+(type==='edge'?'边':type==='face'?'面':type)+'：'+t.ids.join(', ');if(t.edgeIds?.length)return `已选边：${t.edgeIds.join(', ')}`;if(t.faceIds?.length)return `已选面：${t.faceIds.join(', ')}`;return `拓扑选择：${type==='edge'?'边':type==='face'?'面':type} ${t.edgeId??t.faceId??t.index??''}`;}
 function showFileReceipt(artifact,result){
  const verified=result.status==='write_verified';
  const stage=verified?'文件已写入并通过 SHA-256 回读校验':result.status==='write_failed'?'工程已生成，文件写入失败':'工程已生成，浏览器下载已发起（未确认落盘）';
  const receipt=openDialog('文件回执');
  receipt.append(element('p',{class:'property-callout'},stage),element('p',{},`文件：${artifact.name}`));
  if(result.error?.message)receipt.append(element('p',{class:'form-error'},result.error.message));
  const detail=element('details',{class:'property-details'});
  detail.append(element('summary',{},'技术明细'),element('pre',{},`大小：${artifact.size.toLocaleString()} 字节\n资源 ID：${artifact.resourceId}\nSHA-256：${artifact.sha256}\n资源最多保留 30 分钟；下次界面保存或导出会替换此资源。`));
  receipt.append(detail);
  const retry=button('重新下载这份文件',()=>emit('downloadResource',{resourceId:artifact.resourceId}),'secondary');
  const footer=element('div',{class:'dialog-footer'});footer.append(retry,button('知道了',closeDialog,'primary'));receipt.append(footer);
 }
  const waiting=element('div',{class:'dialog-footer'});
  const reminder=element('p',{class:'property-footnote'},'已超过提醒时间，原计算仍在运行。');
  const keepWaiting=button('继续等待',()=>{keepWaiting.hidden=reminder.hidden=true;},'secondary');
  keepWaiting.hidden=reminder.hidden=true;
  const stopCalculation=button('停止计算',async()=>{
    stopCalculation.disabled=true;
    const page=window.webcad.api;
    try{await page.recoverKernel({context:page.createRequestContext(),stopRunning:true});}
    catch(error){api.showError(error);}
    finally{stopCalculation.disabled=false;}
  },'secondary');
  waiting.append(reminder,keepWaiting,stopCalculation);
  waiting.hidden=true;
  q('.busy-overlay').append(waiting);
  const busyClock=setInterval(()=>{const el=q('.busy-elapsed');if(el?.dataset.startedAt&&!q('.busy-overlay').hidden)el.textContent=`已用 ${((Date.now()-Number(el.dataset.startedAt))/1000).toFixed(1)} 秒`;},1000);
  const api={readPanelInspection,readPropertyDraft,readPropertyTask:()=>structuredClone(propertyTask),propertyFeature:()=>propertyId||state.selectedIds[0]||null,readProfile:()=>dialog?.isConnected?dialog._readProfile?.()??null:null,debugState(){return {cageEditor:cageEditorState,dialogTitle:dialog?.querySelector('h2')?.textContent??null,taskActive:!!dialog?.isConnected||propertyDraftDirty,propertyDraft:readPropertyDraft(callbacks.inspectionContext()),inputs:Object.fromEntries([...(dialog?.querySelectorAll('input[name],select[name],textarea[name]')||[])].filter(n=>!['password','file'].includes(n.type)).map(n=>[n.name,n.type==='checkbox'?n.checked:n.value]))};},setDebugPanel(visible){if(visible)showDebugPanel({getReport:options=>window.webcad.api.getDebugReport(options)});else closeDebugPanel();return debugPanelOpen();},showFileReceipt,updateFrameDraft(origin){if(!frameDraft)return false;frameDraft.origin=[...origin];frameTaskSync?.();previewFrame();return true;},cancelTaskPicking(){return dialog?._cancelPicking?.()||false;},cancelActiveTask(){if(frameDraft){closeFrameEditor();return true;}if(dialog){closeDialog();return true;}return false;},hasActiveTask(){return !!frameDraft||dialog?.dataset.taskPanel==='true'&&!uiTaskSubmitting;},update(patch={}){if(patch.document)patch={...patch,document:{...patch.document,features:patch.document.features.map(f=>({...f,params:legacyReliefParams(f.op,f.params)}))}};if(patch.selectedIds && JSON.stringify(patch.selectedIds)!==JSON.stringify(state.selectedIds))propertyId=null;Object.assign(state,patch);for(const select of root.querySelectorAll('[data-metal-finish]')){const signature=JSON.stringify(Object.entries(METAL_FINISHES).map(([id,p])=>[id,p.label]));if(select.dataset.materialSignature!==signature){const value=select.value,follow=select.dataset.metalFinish==='follow',first=select.options[0]?.textContent;select.replaceChildren();if(follow)select.append(element('option',{value:''},first||'跟随工程'));for(const [id,p]of Object.entries(METAL_FINISHES))select.append(element('option',{value:id},p.label));if(value==='mixed')select.append(element('option',{value:'mixed',disabled:''},'多种材质'));select.value=value;select.dataset.materialSignature=signature;}}applyWorkspaceTheme(app,state.displayPreferences?.themeColor);const fitResult=dialog?.querySelector('.fit-result');if(fitResult?.dataset.revision&&Number(fitResult.dataset.revision)!==state.revision&&!fitResult.dataset.stale){fitResult.dataset.stale='true';fitResult.prepend('模型已变化：此检查结果已过期，请重新检查。\n');}const workFrame=state.document?.referenceSystem?.workFrame;if(workFrame){frameSummary.textContent=`参考锚点：${anchorLabel(workFrame.sourceLabel)}${workFrame.locked?' · 已锁定':''}`;frameSummary.title=`锚点位置 ${workFrame.origin.join(', ')} mm`;frameEdit.disabled=!!state.busy;frameVisibility.textContent=state.viewState?.anchorVisible?'隐藏锚点':'显示锚点';}if(patch.language){setLanguage(patch.language);languageSelect.value=getLanguage();translator.translate();}if(patch.aiStatus!==undefined||patch.revision!==undefined)updateAI();if(patch.document)finishSelect.value=patch.document.renderFinish||'';state.bodies=state.bodies||[];state.selectedIds=state.selectedIds||[];if(propertyId&&!state.document?.features?.some(f=>f.id===propertyId))propertyId=null;q('#document-name').textContent=(state.dirty?'● ':'')+(state.document?.name||'新建工程');q('.document-title').title='重命名工程 · '+(state.document?.documentId||'');syncEmptyState();q('.kernel-state').textContent=state.kernelReady?'浏览器内核 · '+(state.renderQuality?.label||'标准')+' · '+(state.renderQuality?.triangleCount||0).toLocaleString()+' 三角面':'内核加载中';q('.status-detail').textContent=`mm · ${state.viewState?.grid?'网格':'无网格'} · ${state.viewState?.snap?'吸附':'无吸附'} · ${state.viewState?.projection==='orthographic'?'正交':'透视'} · ${state.selectedIds.length?`选中 ${state.selectedIds.length} / ${state.bodies.length}`:`${state.bodies.length} 个实体`}`;if(patch.status)api.setStatus(typeof patch.status==='string'?patch.status:patch.status.message||'');api.setBusy(state.busy);syncAgentFocus();renderTrees();renderProperties();taskTargetRefresh?.();updateDisabled();updateViewControls();if(patch.selectedTopology!==undefined){logoTargetRefresh?.();if(logoDraft?.awaitingFace&&state.selectedTopology?.type==='face'&&state.selectedTopology.ids?.length===1&&state.selectedTopology.point?.length===3){logoDraft.awaitingFace=false;queueMicrotask(()=>{if(logoDraft&&!dialog)logoDialog(logoDraft.action);});}}},clearErrors(){messages.clearErrors();},setStatus(message,type='info'){q('.status-message').textContent=message;q('.statusbar').dataset.type=type;},setBusy(value,message){state.busy=!!value;q('.busy-overlay').hidden=!value;waiting.hidden=true;keepWaiting.hidden=reminder.hidden=true;if(message)q('.busy-message').textContent=message;app.classList.toggle('is-busy',!!value);updateDisabled();}
  ,showWaitReminder(){keepWaiting.hidden=reminder.hidden=false;},setBusyProgress(fraction,progress){waiting.hidden=!progress||!!progress.recovery||!state.kernelReady;if(progress){const count=['feature','surface-mesh'].includes(progress.phase)&&progress.total>0?` ${progress.completed}/${progress.total}`:'';q('.busy-message').textContent=[progress.opening&&('打开 '+progress.opening.name),progress.recovery?.targetName&&('恢复 '+progress.recovery.targetName),progress.label+count].filter(Boolean).join(' · ');q('.busy-elapsed').dataset.startedAt=String(Date.now()-Number(progress.elapsedMs||0));q('.busy-elapsed').textContent=`已用 ${(Number(progress.elapsedMs||0)/1000).toFixed(1)} 秒`;q('.busy-details pre').textContent=JSON.stringify({phase:progress.phase,featureId:progress.featureId,reused:progress.reused,requestId:progress.requestId,operationId:progress.operationId,revision:progress.revision,opening:progress.opening,recovery:progress.recovery},null,2);}const bar=q('.busy-progress');if(!bar)return;const known=progress?.phase==='download'&&progress.totalBytes>0&&Number.isFinite(fraction);bar.hidden=!known;if(!known){bar.removeAttribute('aria-valuenow');bar.firstElementChild.style.width='0%';return;}const percent=Math.round(Math.min(1,Math.max(0,fraction))*100);bar.setAttribute('aria-valuenow',String(percent));bar.firstElementChild.style.width=percent+'%';},showError(error){const message=humanError(error);api.setStatus(displayMessage(message),'error');messages.error(message);},showWarning(message,title){messages.warning(message,title);},showInfo(title,message){const d=openDialog(title),text=element('div',{class:'info-content'},message);const foot=element('div',{class:'dialog-footer'});foot.append(button('知道了',closeDialog,'primary'));d.append(text,foot);},openLogoWizard(){logoDialog('logo');},showProperties(feature,body){lastPropKey='';renderProperties(feature,body);},destroy(){clearInterval(busyClock);window.removeEventListener('storage',libraryStorageChanged);panelResizeObserver.disconnect();messages.destroy();closeDialog();translator.destroy();root.replaceChildren();}};
 api.captureSurfaceSculptPoint=hit=>dialog?._surfaceSculptPick?.(hit)??false;
 api.captureSurfaceFill=hit=>dialog?._surfaceFillPick?.(hit)??false;
 api.captureFreeform=hit=>dialog?._freeformPick?.(hit)??false;
 const activeTask=api.hasActiveTask;
 api.setPanels=panels=>{for(const [side,visible]of Object.entries(panels)){const narrow=app.clientWidth<(side==='left'?1280:960);app.classList.toggle(side+'-open',narrow&&visible);app.classList.toggle(side+'-collapsed',!visible);persistPanel(side+'OpenNarrow',narrow&&visible);persistPanel(side+'Collapsed',!visible);}syncPanelButtons();};
 api.getWorkspaceLayout=()=>({...workspaceLayout,modelLibraryOpen:workspaceLayout.workspace==='library',modelLibraryPresentation:'floating-menu',agentSettingsOpen:dialog?.dataset.agentSettings==='true'});
 api.setWorkspaceLayout=applyWorkspaceLayout;
 api.askModelInsertion=input=>askModelInsertion(input,{openDialog,closeDialog,element,button});
 api.refreshLibrary=()=>{if(workspaceLayout.workspace==='library')gallery.render();};
 api.getPanels=()=>({left:leftToggle.dataset.expanded==='true',right:rightToggle.dataset.expanded==='true'});
 api.hasDirtyPropertyDraft=()=>propertyDraftDirty;
 function syncAgentFocus(){
  const active=agentPanelVisible||hostControlState.connected;
  if(active&&!agentFocusArmed&&!api.hasActiveTask()){agentFocusOwned=!workspaceLayout.focus;agentFocusArmed=true;if(agentFocusOwned)applyWorkspaceLayout({focus:true});}
  else if(!active&&agentFocusArmed){agentFocusArmed=false;if(agentFocusOwned){agentFocusOwned=false;applyWorkspaceLayout({focus:false});}}
 }
 let externalAgentFocusEntered=false;
 api.enterExternalAgentFocus=()=>{if(externalAgentFocusEntered||agentPanelVisible||hostControlState.connected||api.hasActiveTask()||propertyDraftDirty)return;externalAgentFocusEntered=true;applyWorkspaceLayout({focus:true});};
 api.setHostControl=state=>{if(state.locked&&!hostControlState.locked){closeFrameEditor();closeDialog(false);}hostControlState={...state};syncAgentFocus();syncHostControl();};
 api.setAgentPanel=state=>{agentPanelVisible=state.visible;agentPanelPhase=state.phase;syncAgentFocus();syncHostControl();agentToggle.setAttribute('aria-pressed',String(state.visible));const label=state.visible?'退出 Agent，恢复编辑':'进入 Agent 模式';agentToggle.title=state.error?label+' · '+state.error:label;agentToggle.setAttribute('aria-label',label);agentToggle.dataset.phase=state.phase;};
 api.discardForSelection=()=>{if(dialog?._logoPlacing)return;if(dialog?._acceptSelection)return;if(logoDraft?.awaitingFace&&!dialog)return;setPropertyDraft(null);propertyId=null;lastPropKey='';logoDraft=null;if(frameDraft)closeFrameEditor();closeDialog();q('[data-discard-prompt]')?.remove();};

 api.contextCommandEntries=()=>{
   const actions = new Set(UI_LAYOUT.tabs.flatMap(tab => tab.groups.flatMap(([, group]) => group)));
   const custom = [
     {id:'hideSelected',label:'隐藏',available:state.selectedIds.length===1},
     {id:'isolateSelected',label:'仅看选中',available:state.selectedIds.length>0},
     {id:'appearance',label:'材质',available:state.selectedIds.length===1 && !!q('.appearance-panel')},
   ];
   const aliases = {fillet:'圆角 倒圆',faceExtrude:'拉伸 切除',offsetSurface:'偏移',moveTool:'平移'};
   return [...[...actions].map(action=>({id:action,label:names[action]||action,keywords:aliases[action],
     available:!toolDisabledReason(action,state)})),...custom];
 };
 api.runContextCommand=action=>{
   if(action==='hideSelected')return callbacks.onVisibility?.(state.selectedIds[0]);
   if(action==='isolateSelected')return callbacks.onTemporaryDisplay?.('selectedOnly');
   if(action==='appearance'){
     const property=q('.appearance-panel');
     property?.scrollIntoView({block:'nearest'});
     property?.querySelector('select')?.focus({preventScroll:true});
     return;
   }
   return run(action);
 };
 api.showPickCandidates=candidates=>{q('.occlusion-candidates')?.remove();const panel=element('div',{class:'occlusion-candidates'});panel.append(element('strong',{},`遮挡候选 · ${candidates.length} 项`),button('关闭',()=>panel.remove(),'secondary'));for(const candidate of candidates){const name=state.bodies.find(body=>body.id===candidate.id)?.name||candidate.id;panel.append(button(`${name}${candidate.type==='body'?'':` · ${candidate.type==='face'?'面':'边'} ${candidate.topologyId}`}`,()=>{callbacks.onPickCandidate?.(candidate);panel.remove();},'secondary'));}if(!candidates.length)panel.append(element('p',{},'此位置没有可见候选'));q('.canvas-panel').append(panel);};
 api.hasActiveTask=()=>propertyDraftDirty||activeTask();
 api.clearPropertyDraft=()=>{setPropertyDraft(null);lastPropKey='';renderProperties();};
 const originalRenderProperties=renderProperties;
 renderProperties=(...args)=>propertyDraftDirty?undefined:originalRenderProperties(...args);
 const originalRun=run;
 run=action=>{if(propertyDraftDirty){discardDraft(()=>{api.clearPropertyDraft();run(action);});return;}return originalRun(action);};
 const propertiesPanel=q('.properties');
 function addPropertyDiscard(form){
  if(form.querySelector('[data-discard-property]'))return;
  const discard=button('取消修改',()=>api.clearPropertyDraft(),'secondary');
  discard.dataset.discardProperty='true';
  form.append(discard);
 }
 propertiesPanel.addEventListener('input',event=>{
  const form=event.target.closest('form.property-form');
  if(!form)return;
  setPropertyDraft(form);
  addPropertyDiscard(form);
 });
 q('.feature-tree').addEventListener('click',()=>api.discardForSelection(),true);
 api.attachViewportPanels=attachViewportPanels;
 applyWorkspaceLayout();renderRibbon();api.update();translator.translate();return api;
}












addTranslations({'开始设计':'Start designing','从顶部菜单创建模型，或打开已有文件。':'Create from the top menu, or open an existing file.','组合':'Group','拆散':'Explode','组合与拆散':'Group & explode','取消当前工具，返回箭头选择':'Cancel the current tool and return to arrow selection','将选中实体组合为复合体，保持各实体独立，不做布尔合并':'Group selected solids in a compound without Boolean fusion','将复合体中的实体拆成可独立选择和编辑的对象；单一实体请先分割':'Separate a compound into independently editable bodies; split a single solid first','当前对象只有一个实体，无法拆散；已融合的形状请先用分割工具':'This object has only one solid. Use Split first for fused geometry.'});

// Advanced tool field helpers are kept in advanced-tool-fields.js; JSON validation is handled by main before commit.
