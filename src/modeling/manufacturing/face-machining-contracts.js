const pos=description=>({type:'number',exclusiveMinimum:0,description});
const faceId={type:'integer',minimum:0,description:'Explicit current planar face index on refs[0]'};
const binding={
 targetFaceSignature:{type:'string',minLength:1,description:'Stable face signature captured when the feature is created. Rebuild remaps faceId from it when a later Boolean renumbers faces.'},
 targetFaceCenter:{type:'array',minItems:3,maxItems:3,items:{type:'number'}},
 targetFaceOriginFeatureIds:{type:'array',maxItems:8,items:{type:'string',minLength:1}},
};
const operation=(description,properties,required,notes)=>({description,refs:1,paramsSchema:{type:'object',additionalProperties:false,properties:{faceId,...binding,...properties},required:['faceId',...required]},notes});
const notes='Select one actual planar face of one solid; origin is its exact area centroid, axis points inward along the reversed outward normal. A degree-1 or higher BSpline is accepted only when every control pole lies on that same plane. Curved ruled/loft faces are refused (CAPABILITY_UNAVAILABLE); this tool does not project a recess onto a curved surface. No active reference frame is reapplied. Requires material removal and one valid remaining solid. Depth is uniform along the plane normal. Nonplanar faces, ambiguous sources, an empty result or disjoint remaining solids are refused; failure preserves the source. Face IDs are revision-local; queryGeometry first. When targetFaceSignature is stored, an upstream edit remaps the face instead of failing UNSAFE_LEGACY_REFERENCE.';
export const faceMachiningOperations={
 faceGroove:operation('Mill a rectangular recess from a selected planar face',{
  lengthMm:pos('Long side in stable face X direction'),widthMm:pos('Short side in stable face Y direction'),depthMm:pos('Inward recess depth'),
  offsetXMm:{type:'number',description:'Face-local X offset in mm from the area centroid. Default 0.'},
  offsetYMm:{type:'number',description:'Face-local Y offset in mm from the area centroid. Positive Y is inward normal × face-local X, so a +Z-facing top moves toward world −Y. Default 0.'},
 },['lengthMm','widthMm','depthMm'],notes+' The rectangle center is the face area centroid plus the signed offsets along face-local X and Y. Use the normalized projection of world X for face-local X, or project world Y when |normal.x| ≥ 0.9. Face-local Y is inward normal × face-local X. Depth is the prism height along the inward normal, so a fully contained recess removes length×width×depth. If removal falls short of the full prism volume beyond numerical tolerance, PARTIAL_RECESS reports expectedVolumeMm3 and removedVolumeMm3. Check face boundaries, existing openings and wall thickness. Cutter may meet the outer boundary; this is an actual rectangular recess, not a capsule slot.'),
 innerTurn:operation('Bore inside a selected planar section',{diameterMm:pos('Finished internal bore diameter'),depthMm:pos('Inward axial cutting depth')},['diameterMm','depthMm'],notes+' Cuts a cylinder centered on the section centroid; an existing circular opening must be smaller than the requested finished diameter. Does not simulate machine feeds.'),
 outerTurn:operation('Turn the outside of a selected planar section to diameter',{diameterMm:pos('Finished outer diameter'),depthMm:pos('Inward axial cutting depth')},['diameterMm','depthMm'],notes+' Removes material outside the specified centered diameter within the explicit depth interval. The outside cutter encloses the source cross-section; remainder below depth is retained. It does not add material or create a lathe toolpath.'),
};
export const faceMachiningNames={faceGroove:'锣槽',innerTurn:'内车',outerTurn:'外车'};
export const faceMachiningExamples={faceGroove:{faceId:0,lengthMm:8,widthMm:4,depthMm:2},innerTurn:{faceId:0,diameterMm:4,depthMm:5},outerTurn:{faceId:0,diameterMm:6,depthMm:5}};
export const faceMachiningFields={faceGroove:[['lengthMm','长 mm',8,'positive'],['widthMm','宽 mm',4,'positive'],['depthMm','深度 mm',2,'positive']],innerTurn:[['diameterMm','直径 mm',4,'positive'],['depthMm','深度 mm',5,'positive']],outerTurn:[['diameterMm','直径 mm',6,'positive'],['depthMm','深度 mm',5,'positive']]};
