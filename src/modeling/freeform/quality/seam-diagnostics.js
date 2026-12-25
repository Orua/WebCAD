import {angularScreenDeg,gapScreenMm} from '../continuity/cross-seam.js';

// Display screens only. The G2 screen follows variableBridge. It is not a
// document tolerance or a claim of continuity between sample stations.
const curvatureScreenPerMm=.001;
const screens={
  G0:{severity:'critical',heatColor:'#d5361e',priority:4,metric:'positionGapMm',suggestion:'先核对两侧边界位置及缝合间隙。'},
  G1:{severity:'high',heatColor:'#ec6818',priority:3,metric:'angleDeg',suggestion:'核对面朝向和设计棱，再调整接缝两侧的切向。'},
  G2:{severity:'review',heatColor:'#ebb20a',priority:2,metric:'curvatureDeltaPerMm',suggestion:'若要求曲率连续，请检查横向曲率梳，调整过渡宽度或曲率约束。'},
  unresolved:{severity:'unknown',heatColor:'#9f60c5',priority:1,suggestion:'检查退化边、开放边界、邻面数量和曲面奇点，补测缺失位置。'},
  excluded:{severity:'neutral',heatColor:'#8091a4',priority:0},
  sampled:{severity:'nominal',heatColor:'#007190',priority:0},
};

function classify(classification,sample) {
  if(!Number.isFinite(sample?.angleDeg)||!Number.isFinite(sample.positionGapMm))return 'unresolved';
  if(!['selectedFrontJoin','unspecifiedJoin','periodicSeam'].includes(classification))
    return Number.isFinite(sample.curvatureDeltaPerMm)?'excluded':'unresolved';
  if(sample.positionGapMm>gapScreenMm)return 'G0';
  if(sample.angleDeg>angularScreenDeg)return 'G1';
  if(!Number.isFinite(sample.curvatureDeltaPerMm))return 'unresolved';
  return sample.curvatureDeltaPerMm>curvatureScreenPerMm?'G2':'sampled';
}

function moreSevere(a,b) {
  return !b||screens[a.code].priority>screens[b.code].priority||
    (a.code===b.code&&a.value>b.value);
}

function extendBounds(bounds,point) {
  if(!point)return bounds;
  if(!bounds)return [[...point],[...point]];
  for(let i=0;i<3;i++){
    bounds[0][i]=Math.min(bounds[0][i],point[i]);
    bounds[1][i]=Math.max(bounds[1][i],point[i]);
  }
  return bounds;
}

export function seamDiagnostics(rows) {
  const regions=[],highlightEdgeIds=[];
  let worst=null;
  for(const row of rows) {
    const {edgeId,faceIds,classification,samples}=row;
    let region=null,highlight=false;
    // A missing edge has a topology reference but no invented world position.
    for(let index=0;index<Math.max(1,samples.length);index++) {
      const sample=samples[index], code=classify(classification,sample);
      const {severity,heatColor,priority,metric,suggestion}=screens[code];
      if(sample)Object.assign(sample,{qualityCode:code,heatColor});
      if(!priority){region=null;continue;}
      highlight=true;
      const at={edgeId,faceIds,code,severity,suggestion,heatColor,index:sample?index:null,
        pointMm:sample?.pointMm??null,value:metric?sample[metric]:null,
        reason:code==='unresolved'?sample?.reason??sample?.curvatureReason??row.reason??classification:null};
      if(moreSevere(at,worst))worst=at;
      if(region?.code!==code){
        region={edgeId,faceIds,code,severity,heatColor,suggestion,firstIndex:at.index,
          startMm:sample?.distanceMm??null,boundsMm:null,worst:at};
        regions.push(region);
      }
      region.lastIndex=at.index;
      region.endMm=sample?.distanceMm??null;
      region.boundsMm=extendBounds(region.boundsMm,at.pointMm);
      if(moreSevere(at,region.worst))region.worst=at;
    }
    if(highlight)highlightEdgeIds.push(edgeId);
  }
  return {basis:'sampled',screen:{gapMm:gapScreenMm,angleDeg:angularScreenDeg,curvatureDeltaPerMm:curvatureScreenPerMm},
    highlightEdgeIds,regions,worst};
}
