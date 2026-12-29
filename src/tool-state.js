const single=new Set(['resizeBody','badge','moveTool','rotateTool','round','roundEnd','rounding','autoRound','transform','copy','mirror','fillet','chamfer','shell','hole','holeWizard','draftFaces','multiHole','multiPocket','multiBoss','slot','linearPattern','circularPattern','tap','faceHole','faceExtrude','logo','curvedLogo','thickenFace','split','extractSolid','explode','gizmoTranslate','gizmoRotate']);
const boolean=new Set(['union','cut','intersect']);
export function toolDisabledReason(action,state){
 if(['selectTool','save','debug'].includes(action))return '';
 if(state.busy)return '正在计算，请稍候';
 if(!state.kernelReady)return '建模内核尚未就绪';
 const count=state.selectedIds.length,topology=state.selectedTopology;
 if(['relief','reliefShoulder'].includes(action)&&(count!==1||topology?.type!=='face'||topology.bodyId!==state.selectedIds[0]||topology.ids?.length!==1))return '切换到选面，点击平面或外凸圆柱面上的浮雕位置';
 if(action==='refineShape'&&(count!==1||state.bodies.find(body=>body.id===state.selectedIds[0])?.solidCount!==1))return '请选择一个封闭实体';
 if(action==='surfaceFairing'&&(count!==1||state.bodies.find(body=>body.id===state.selectedIds[0])?.solidCount!==1))return '请选择一个原坐标导入的 STEP 封闭实体';
 if(action==='surfaceSculpt'&&!state.bodies.some(body=>body.geometryType!=='mesh'&&body.faceCount>0))return '请先导入或创建带有精确曲面的对象';
 if(['offsetSolid','offsetSurface','draftByPlane','rodJunction','thread','faceGroove','innerTurn','outerTurn'].includes(action)&&count!==1)return '请选择一个当前来源对象';
 if(action==='deform'&&(count!==1||state.bodies.find(body=>body.id===state.selectedIds[0])?.solidCount!==1))return '请先选择一个精确实体。';
 if(action==='pathPattern'){
   const source=count===1&&state.bodies.find(body=>body.id===state.selectedIds[0]);
   if(!source||source.solidCount!==1||['mesh','rawMesh','assembly'].includes(source.geometryType))return '路径阵列需要选择一个精确的单实体';
 }
 if(action==='inspectPrintability'&&count!==1)return '请选择一个待检查实体';
 if(action==='inspectFit'&&(count!==2||state.selectedIds.some(id=>state.bodies.find(body=>body.id===id)?.solidCount!==1)))return '请按 Ctrl 选择两个封闭实体';
 if(action==='profileRepair'&&(count!==1||state.document?.features?.find(feature=>feature.id===state.selectedIds[0])?.op!=='sketchProfile'))return '请选择一个可编辑解析轮廓来源';
 if(['planeSection','faceBoundary'].includes(action)&&count!==1)return '请选择一个源对象';
 if(action==='extractFaces'&&count!==1)return '请选择一个源对象';
 if(action==='extractShell'&&count!==1)return '请选择一个源对象';
 if(action==='referenceExtrude'&&count!==1)return '请选择一个闭合平面轮廓或单面对象';
 if(action==='referenceLoft'&&(count<2||count>12))return '按顺序选择 2–12 个闭合截面对象';
 if(action==='sewFaces'&&count<1)return '请选择至少一个含面的对象';
 if(action==='surfaceTrim'&&count!==2)return '依次选择源对象、实体刀具';
 if((boolean.has(action)||action==='group')&&count<2)return '按 Ctrl 或 Shift 依次选择至少两个实体';
 if(single.has(action)&&count!==1)return '此工具需要恰好选择一个实体';
 if(action==='copySelection'&&!count)return '请先选择要复制的实体';
 if(action==='remove'&&!count)return '请先选择要删除的实体';
 if(action==='roundEnd'&&!(topology?.type==='edge'&&topology.bodyId===state.selectedIds[0]&&topology.ids?.length))return '切换到选边，选择需要圆润的端部边';
 const faces=topology?.type==='face'&&topology.bodyId===state.selectedIds[0]?topology.ids.length:0;
 if(['offsetSurface','thread','faceGroove','innerTurn','outerTurn'].includes(action)&&faces!==1)return '切换到选面，选择一张当前面';
 if(action==='draftByPlane'&&!faces)return '切换到选面，选择要拔模的面';
 if(action==='smoothTransition'&&(count!==1||faces<1))return '切换到选面，选择一个面（处理其边界）或按 Ctrl 选择多个相邻面';
 if(['badge','tap','faceHole','faceExtrude','curvedLogo','thickenFace','faceBoundary'].includes(action)&&faces!==1)return '切换到选面，然后选择一个面';
 if(action==='extractFaces'&&!faces)return '切换到选面，然后选择一个或多个面';
 if(action==='shell'&&!faces)return '切换到选面，选择需要移除的开口面';
 if(action==='extractSolid'&&state.bodies.find(b=>b.id===state.selectedIds[0])?.solidCount<2)return '请选择包含多个实体的复合体';
 if(action==='extractShell'&&!(state.bodies.find(b=>b.id===state.selectedIds[0])?.shellCount>=1))return '请选择包含壳的对象';
 if(action==='explode'&&!(state.bodies.find(b=>b.id===state.selectedIds[0])?.solidCount>1))return '当前对象只有一个实体，无法拆散；已融合的形状请先用分割工具';
 if(['quickDrawing','measure','fit','section','export'].includes(action)&&!state.bodies.length)return '请先创建或打开模型';
 return '';
}
