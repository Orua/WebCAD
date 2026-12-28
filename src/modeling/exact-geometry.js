import {binaryHash} from '../contracts/operation-schema.js';
import {compiledSemanticVersion,reliefVolumeReview} from '../services/geometry-exchange.js';
import {reliefDesignLocalPlan,verifyLocalFit} from '../services/relief-pipeline.js';
import {prepareCompiledReliefPlan} from '../services/relief-plan.js';
import {inspectFaceRoundSource} from '../services/face-round-plan.js';

const phases={
  'bind-shoulder-step':'检查阶梯面和材料方向',
  'replace-central-shoulder':'构造肩部过渡并校验去料量',
  'bind-planar-face':'检查平面边界',
  'round-planar-boundary':'构造边界圆角',
  'deform-nurbs-map':'计算曲面控制点',
  'quality-check':'复核曲面误差和材料体积',
  'fit':'拟合曲面控制网',
  'report':'整理几何检查结果',
  'support-binding':'确认浮雕支撑面',
  'read-union-tools':'读取融合实体',
  'relief-plan':'建立轮廓和图层'
};

// The returned wrapper owns its downcast handle. Release the intermediate
// TopoDS_Shape even on report validation or casting failure.
export function computeExact(oc,cad,source,recipe,onStage){
  const result=oc.computeGeometry(source.wrapped,JSON.stringify(recipe),
    stage=>onStage?.(phases[stage]??'计算精确曲面'));
  try{
    if(result.error){
      const detail=JSON.parse(result.error);
      if(recipe.operation==='deform' && /stage=verify-residual/.test(detail.message)){
        detail.details={...detail.details,diagnostic:detail.message};
        const adjustment=recipe.params?.kind==='ffd'?'可减小控制点位移后重新预览。':'请检查弯曲范围和角度。';
        detail.message='变形后的修剪边与曲面偏差超过 0.0001 mm，原模型已保留。'+adjustment;
      }
      throw Object.assign(new Error(detail.message),detail);
    }
    const report=JSON.parse(result.report);
    if(!report.validation?.valid||report.validation.solidCount!==1||!report.validation.boundedMaterial)
      throw Object.assign(new Error('结果不是有效的封闭实体，请检查所选面和参数。'),{code:'GEOMETRY_INVALID'});
    return {shape:cad.cast(result.shape),report};
  }finally{result.shape?.delete();}
}

// Only generated paths are sent to OCCT. A worker's request queue is serial.
// MEMFS is used for auxiliary operands only, never for the active model.
function withInputs(oc,run){
  const fs=oc.FS,paths=[];
  if(!fs.analyzePath('/webcad').exists)fs.mkdir('/webcad');
  try{return run((data,name='tool-'+paths.length+'.brep')=>{
    const path='/webcad/'+name;
    paths.push(path);
    fs.writeFile(path,data);
    return path;
  });}finally{
    for(const path of paths)if(fs.analyzePath(path).exists)fs.unlink(path);
  }
}

export function convertImage(oc,rgba,params){
  if(!(rgba instanceof Uint8Array)||rgba.length!==params.width*params.height*4)
    throw Object.assign(new Error('图片尺寸与像素数据不一致'),{code:'PARAM_SCHEMA_INVALID'});
  return withInputs(oc,write=>{
    write(rgba,'input.rgba');
    const empty=new oc.TopoDS_Shape();
    try{
      const result=oc.computeGeometry(empty,JSON.stringify({operation:'reliefSourceConvert',
        semanticVersion:'relief.source-convert-1',strategy:'rgba-area-average',
        params:{...params,sourceSha256:binaryHash(rgba).slice(7)}}),undefined);
      if(result.error){const detail=JSON.parse(result.error);throw Object.assign(new Error(detail.message),detail);}
      const out=JSON.parse(result.report),grid=out.grid;
      const bytes=Uint8Array.from(atob(grid.data),c=>c.charCodeAt(0));
      if(grid.columns!==params.settings.columns||grid.rows!==params.settings.rows||
         bytes.length!==grid.columns*grid.rows*2||binaryHash(bytes).slice(7)!==grid.sha256.replace(/^sha256:/,''))
        throw Object.assign(new Error('高度图尺寸或完整性检查失败'),{code:'RELIEF_GRID_INVALID'});
      return out;
    }finally{empty.delete();}
  });
}

export function exactDesign(oc,cad,input,feature,designs,progress){
  const plan=reliefDesignLocalPlan({reliefDesigns:designs},feature);
  const {shape,report}=computeExact(oc,cad,input,{operation:'reliefDesign',semanticVersion:plan.semanticVersion,
    strategy:'masked-bspline-face-replacement',params:{...plan.params,faceIntent:plan.faceIntent}},progress);
  try{
    const verified=verifyLocalFit(plan.params,report);
    const {fit,...details}=report.reliefDesign;
    shape.reliefReport={...details,quality:reliefVolumeReview(feature,report.reliefDesign),verified,kernelVersion:report.kernelVersion,
      fit:{columns:fit.columns,rows:fit.rows,controlDeltasSha256:fit.controlDeltasSha256,report:fit.report}};
    return shape;
  }catch(error){shape.delete();throw error;}
}

export function exactProcessing(oc,cad,sources,feature,progress){
  const {op,params:p}=feature,input=sources[0];
  const run=(strategy,params,semanticVersion=compiledSemanticVersion(feature))=>
    computeExact(oc,cad,input,{operation:op,semanticVersion,strategy,params},progress);
  if(op==='deform'){
    const {shape,report}=run('nurbs-control-point-map',p,'deform.nurbs-1.0');
    shape.deformationReport=report.deformation;
    return shape;
  }
  if(op==='round'){
    const plan=inspectFaceRoundSource(input,p,oc,cad,{prepare:true});
    if(!plan.candidate)return null;
    const {shape,report}=run('planar-boundary-cutter',{...plan.params,faceIntent:plan.selectionIntent});
    shape.roundReport={...plan.roundReport,...report.roundBoundary};
    return shape;
  }
  if(op==='fillet'||op==='smoothTransition'){
    const {shape,report}=run('spatial-sharp-edges',p);
    shape.blendReport=report.blendReport;
    if(typeof p.radius==='object')shape.radiusSearchReport=report.blendReport;
    return shape;
  }
  return withInputs(oc,write=>{
    if(op==='relief'){
      const plan=prepareCompiledReliefPlan(input,p,oc,cad);
      const tools=new Map(plan.artifacts.filter(a=>a.id!=='boundary').map(a=>[a.id,write(a.data)]));
      const strokes=plan.semanticVersion.endsWith('strokes-1.2');
      const layers=plan.layers.map(l=>({toolPath:tools.get(l.toolArtifactId),normal:l.normal,spanMm:l.spanMm,
        regions:l.regions,memberLayerIds:l.memberLayerIds,...(strokes?{mode:l.mode}:{})}));
      const {shape,report}=run(p.maskStrategy??'faceWithHolesExtrude',{layers,supportIntent:plan.supportIntent},plan.semanticVersion);
      shape.reliefReport={kernelVersion:report.kernelVersion,stages:report.stages,supportBinding:report.supportBinding,
        contourReport:plan.contourReport,conversions:plan.conversions};
      return shape;
    }
    const {keepTools,renameTarget,requireConnected,...params}=p;
    params.toolPaths=sources.slice(1).map(tool=>write(tool.serialize()));
    const {shape,report}=run(op==='cut'?'multi-source-boolean':'multi-source-union-seam',params);
    shape.booleanReport=report.unionReport??{strategy:p.keepSolidAt?'point-selected-cut':'multi-source-boolean',
      selection:report.stages.find(s=>s.stage==='boolean-result-selection'),stages:report.stages};
    if(report.blendReport)shape.blendReport=report.blendReport;
    return shape;
  });
}

export function readFfdControlEnvelope(oc,source){
  if(typeof oc.ffdControlEnvelope!=='function')
    throw Object.assign(new Error('当前内核不支持自动包络，请手动填写控制笼。'),{code:'CAPABILITY_UNAVAILABLE'});
  const {report,error}=JSON.parse(oc.ffdControlEnvelope(source.wrapped));
  if(error)throw Object.assign(new Error(error),{code:'GEOMETRY_INVALID'});
  return report;
}
