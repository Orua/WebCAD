import * as THREE from 'three';

function zebra(entry,report,clipPlanes) {
  const material = new THREE.ShaderMaterial({
    uniforms:{frequency:{value:report.density??report.stripes??16},
      analysisKind:{value:['zebra','draft','rainbow','isophote'].indexOf(report.mode)},
      worldDirection:{value:new THREE.Vector3(...(Array.isArray(report.direction)?report.direction:[0,0,1]))},
      thresholdDeg:{value:report.thresholdDeg??1},horizontal:{value:report.direction==='horizontal'?1:0}},
    side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2,
    clipping:true,clippingPlanes:clipPlanes,
    vertexShader:`
      varying vec3 surfaceNormal;
      varying vec3 eyeRay;
      #include <clipping_planes_pars_vertex>
      void main(){
        vec4 mvPosition = modelViewMatrix * vec4(position,1.);
        surfaceNormal = normalize(normalMatrix * normal);
        eyeRay = isOrthographic ? vec3(0.,0.,-1.) : normalize(mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
        #include <clipping_planes_vertex>
      }`,
    fragmentShader:`
      uniform int analysisKind;
      uniform vec3 worldDirection;
      uniform float thresholdDeg;
      uniform float frequency;
      uniform float horizontal;
      varying vec3 surfaceNormal;
      varying vec3 eyeRay;
      #include <clipping_planes_pars_fragment>
      void main(){
        #include <clipping_planes_fragment>
        vec3 reflection = reflect(normalize(eyeRay),normalize(surfaceNormal));
        float wave = sin(mix(reflection.x,reflection.y,horizontal) * frequency * 3.14159265);
        float smoothing = max(fwidth(wave),.03);
        vec3 color=mix(vec3(.035,.045,.057),vec3(.90,.94,.98),smoothstep(-smoothing,smoothing,wave));
        if(analysisKind>0){
          vec3 direction=normalize(mat3(viewMatrix)*worldDirection);
          float cosine=clamp(dot(normalize(surfaceNormal),direction),-1.,1.);
          float angle=degrees(acos(cosine));
          float draft=90.0-angle;
          if(analysisKind==1){
            color=abs(draft)<=thresholdDeg?vec3(1.,.63,.06):(draft>0.?vec3(.015,.50,.23):vec3(.86,.045,.07));
          }else if(analysisKind==2){
            color=clamp(1.5-abs(vec3(3.,2.,1.)-4.*(1.-angle/180.)),0.,1.);
          }else{
            float band=sin(radians(angle)*frequency);
            float edge=max(fwidth(band),.05);
            color=mix(vec3(.04,.1,.14),vec3(.90,.94,.97),smoothstep(-edge,edge,band));
          }
        }
        gl_FragColor=vec4(color,1.0);
        #include <colorspace_fragment>
      }`,
  });
  const geometry=entry.mesh.geometry;
  const mesh=new THREE.Mesh(geometry,material);
  mesh.renderOrder=3;
  entry.root.add(mesh);
  return {object:mesh,dispose(){entry.root.remove(mesh);material.dispose();}};
}

function buildComb(report,span,clip) {
  const length = span*.12/Math.max(report.maxCurvaturePerMm,1e-9), positions=[];
  for (const sample of report.samples) {
    const p=sample.pointMm;
    positions.push(...p,...p.map((x,i)=>x+sample.curvatureVector[i]*length));
  }
  const geometry=new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  const material=new THREE.LineBasicMaterial({color:0x037b96,depthTest:false,clippingPlanes:clip});
  const lines=new THREE.LineSegments(geometry,material);
  lines.renderOrder=10;
  return lines;
}

function buildThickness(report,span,clip) {
  const low=report.thinnest.thicknessMm, high=report.maxThicknessMm, positions=[], colors=[];
  const cool=new THREE.Color(0x0e78ac), warm=new THREE.Color(0xd5361e), pointColor=new THREE.Color();
  for (const sample of report.samples) {
    positions.push(...sample.pointMm.map((value,i)=>value+(sample.outwardNormal?.[i]??0)*span*.0006));
    const fraction=report.thresholdMm==null?
      high-low<1e-6?.5:1-(sample.thicknessMm-low)/(high-low):
      sample.thicknessMm<report.thresholdMm?1:0;
    pointColor.copy(cool).lerp(warm,fraction);
    colors.push(pointColor.r,pointColor.g,pointColor.b);
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  const material=new THREE.PointsMaterial({size:8,sizeAttenuation:false,vertexColors:true,depthWrite:false,
    depthFunc:THREE.LessEqualDepth,clippingPlanes:clip});
  const heat = new THREE.Points(geometry,material);
  heat.renderOrder=9;
  return heat;
}

function diagnosticPoints(report,clip) {
  const rows=report.samples.filter(sample=>sample.pointMm&&(report.mode!=='pathNormals'||sample.normal));
  const points=rows.map(sample=>sample.pointMm);
  const pointColor=new THREE.Color(),colors=[],hot=new THREE.Color(0xd5361e),cold=new THREE.Color(0x007190),neutral=new THREE.Color(0x8091a4);
  for(const sample of rows) {
    const inFocus=['selectedFrontJoin','unspecifiedJoin'].includes(sample.classification);
    const worstPoint=report.mode==='pathNormals'&&sample.pointMm===report.worst?.pointMm;
    const color=['seams','edgeAudit','ruledSections'].includes(report.mode)&&sample.heatColor?pointColor.set(sample.heatColor):
      report.mode==='seams'&&!inFocus?neutral:
      worstPoint||sample.status==='unresolved'||sample.angleDeg>report.angularScreenDeg?hot:cold;
    colors.push(color.r,color.g,color.b);
  }
  const geometry=new THREE.BufferGeometry().setFromPoints(points.map(p=>new THREE.Vector3(...p)));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  return new THREE.Points(geometry,new THREE.PointsMaterial({size:['edgeAudit','ruledSections'].includes(report.mode)?9:5,sizeAttenuation:false,
    vertexColors:true,depthTest:false,depthWrite:false,clippingPlanes:clip}));
}

export function installSurfaceAnalysis(viewport,report) {
  if (!report) return null;
  const entry=[...viewport.drawEntries()].find(item=>item.body.id===report.bodyId);
  if (!entry?.root.visible) return null;
  const state={bodyId:report.bodyId,mode:report.mode,sampleCount:report.samples?.length??0};
  if (['zebra','draft','rainbow','isophote'].includes(report.mode)&&entry.mesh.geometry.index?.count) {
    return {state,...zebra(entry,report,viewport.clipPlanes)};
  }
  const model=report.mode==='comb'?buildComb(report,viewport.span||1,viewport.clipPlanes):
    report.mode==='thickness'?buildThickness(report,viewport.span||1,viewport.clipPlanes):
    ['pathNormals','seams','edgeAudit','ruledSections'].includes(report.mode)?diagnosticPoints(report,viewport.clipPlanes):null;
  if (!model) return null;
  viewport.modelRoot.add(model);
  return {state,object:model,dispose(){viewport.modelRoot.remove(model);model.geometry.dispose();model.material.dispose();}};
}
