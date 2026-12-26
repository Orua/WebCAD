import * as cad from 'replicad';
import {robustUnion} from './modeling/robust-union.js';
import {faceOriginIds,initializeFaceOrigins} from './modeling/face-origins.js';
import {finishBooleanBlend} from './modeling/boolean-blend.js';
import {buildEllipsoid} from './ellipsoid.js';
export function buildBumpSet(source,params,featureId,sourceId){
  if(!Array.isArray(params.bumps)||!params.bumps.length||params.bumps.length>64)throw Object.assign(new Error('批量凸点需要1–64个球或椭球'),{code:'PARAM_SCHEMA_INVALID'});
  const tools=[],ids=[sourceId];
  try{
    for(let i=0;i<params.bumps.length;i++){
      const bump=params.bumps[i],ellipsoid=bump.radiiMm!==undefined;
      const validCenter=Array.isArray(bump.centerMm)&&bump.centerMm.length===3&&bump.centerMm.every(Number.isFinite),validRadius=ellipsoid?bump.radiusMm===undefined&&Array.isArray(bump.radiiMm)&&bump.radiiMm.length===3&&bump.radiiMm.every(v=>Number.isFinite(v)&&v>0):Number.isFinite(bump.radiusMm)&&bump.radiusMm>0;
      if(!validCenter||!validRadius)throw Object.assign(new Error(`第${i+1}个凸点需要中心和唯一的正半径或三轴半径`),{code:'PARAM_SCHEMA_INVALID'});
      const tool=ellipsoid?buildEllipsoid(bump,cad):cad.makeSphere(bump.radiusMm).translate(...bump.centerMm),id=`${featureId}:bump:${i}`;initializeFaceOrigins(tool,{id});tools.push(tool);ids.push(id);
    }
    // Keep the primitive intersection seams for the one subsequent fillet.
    // OCCT same-domain simplification can corrupt spherical trim curves in a
    // large batch, and is not needed to form this valid solid.
    const shape=robustUnion([source,...tools],{toolIds:ids,simplifyResult:false});
    if(params.requireConnected&&shape.booleanReport.solidCount!==1){
      const {solidCount}=shape.booleanReport;
      shape.delete();
      throw Object.assign(new Error(`凸点未与基体形成单一实体，得到 ${solidCount} 个实体；原模型保留。`),{
        code:'GEOMETRY_INVALID',details:{solidCount}
      });
    }
    // Check the actual fused BRep before blending consumes the seam labels.
    // Saved recipes from before this check retain their replay semantics.
    if(params.requireExposed){
      try{
        const {volumeBefore,volumeAfter}=shape.booleanReport;
        const addedMm3=volumeAfter-volumeBefore[0];
        const origins=new Set(faceOriginIds(shape));
        const seen=new Set(),missing=[];
        for(let i=0;i<params.bumps.length;i++){
          const b=params.bumps[i],r=b.radiiMm??Array(3).fill(b.radiusMm);
          const key=JSON.stringify([b.centerMm,r]);
          if(!origins.has(ids[i+1])||seen.has(key))missing.push(i+1);
          seen.add(key);
        }
        if(!(addedMm3>Math.max(1e-8,volumeBefore[0]*1e-12))||missing.length){
          throw Object.assign(new Error(missing.length?
            `第 ${missing.join('、')} 个凸点重复或未找到外露面，请检查中心、半径和覆盖关系。`:
            '凸点没有实际增加材料，请检查中心位置与半径。'),{
            code:'NO_MATERIAL_ADDED',details:{addedMm3,unverifiedBumps:missing}
          });
        }
      }catch(error){shape.delete();throw error;}
    }
    // Repeated sculpting uses the whole previously sculpted solid as one operand,
    // while its faces still carry the original base and prior bump provenance.
    const sourceGroups=[[sourceId,...faceOriginIds(source)],...ids.slice(1).map(id=>[id])];
    return finishBooleanBlend(shape,params,ids,{sourceGroups});
  }finally{tools.forEach(tool=>tool.delete());}
}
