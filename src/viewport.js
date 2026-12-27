import {raycastThroughSurfaces} from './viewport-experience/selection/preview-pick.js';
import {applyBodyTexture,applyCompoundColors} from './surface-rendering.js';
import {applyDesignSurface,sceneLightingState} from './surface-overrides.js';
import * as THREE from 'three';
import {orthographicFitExtent} from './viewport/fit-bounds.js';
import {installRectangleSelection,rectangleCandidates} from './viewport/rectangle-selection.js';
import {RoundRangeGuide} from './viewport/round-range-guide.js';
import {ReliefPlacementGuide} from './viewport/relief-placement-guide.js';
import {LogoPlacementGuide} from './viewport/logo-placement-guide.js';
import {applyViewportDisplay} from './viewport/display-modes.js';
import {snapReleasedDrag} from './viewport/drag-snap-controller.js';
import {rankEdgeHits,worldUnitsPerPixel} from './viewport/edge-picking.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { MetalMaterials, METAL_FINISHES } from './metal-materials.js';
import { getLanguage } from './i18n.js';
import { loadDisplayPreferences } from './display-preferences.js';
import {floorGridZ} from './floor-grid.js';
import {ExactDisplayDetail} from './viewport/exact-detail.js';
import {MetalOcclusionPass,metalEdgeOpacity} from './viewport/metal-occlusion.js';
import {createViewCube} from './viewport/view-cube.js';
import {captureEvidence,evidenceDisplaySignature} from './viewport/evidence-capture.js';
import {installSurfaceAnalysis} from './viewport/surface-analysis-view.js';
import {createPerformanceSampler} from './performance/sampling.js';
import {createTechnicalEdgeBatch} from './viewport/edge-batching.js';
const say=(zh,en)=>getLanguage()==='en'?en:zh;

const COLORS = [0xaac4d9, 0xc5b395, 0x91bdb1, 0xb3a6c8, 0x9db5c6, 0xc39e9e];
const MOVING_OCCLUSION_TRIANGLE_LIMIT = 200_000;
export class CADViewport {
  constructor(host, callbacks = {}) {
    this.host=host; this.callbacks=callbacks; this.objects=new Map(); this.selected=[]; this.selectionMode='view'; this.mode='edges'; this.hidden=[]; this.temporaryDisplay='normal';
    this.exactDisplayDetail=new ExactDisplayDetail(this);this.performanceSampler=createPerformanceSampler();this.performanceCounts={};this.nextPerformanceTick=0;
    this.scene=new THREE.Scene(); this.scene.background=new THREE.Color('#eef1f5');
    this.camera=new THREE.PerspectiveCamera(35,1,0.01,100000); this.camera.up.set(0,0,1); this.camera.position.set(90,-110,85);
    this.renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true}); this.renderer.setPixelRatio(Math.min(window.devicePixelRatio,2)); this.renderer.outputColorSpace=THREE.SRGBColorSpace;
    this.displayPreferences=loadDisplayPreferences();this.finishKey=this.displayPreferences.defaultFinish;
    this.metals=new MetalMaterials(this.renderer,this.scene,{onError:error=>this.callbacks.onRenderError?.(error)});
    this.metalOcclusion=new MetalOcclusionPass(this.renderer,this.metals.getOcclusionUniforms());
    this.metals.ready.then(()=>this.setMetalFinish(this.finishKey));
    host.append(this.renderer.domElement); this.renderer.domElement.setAttribute('aria-label','三维建模视口'); this.renderer.domElement.tabIndex=0;
    this.locationLabels=document.createElement('div');this.locationLabels.className='location-labels';this.locationLabels.style.cssText='position:absolute;inset:0;pointer-events:none;overflow:hidden';host.append(this.locationLabels);this.locationMarkers=[];
    this.controls=new OrbitControls(this.camera,this.renderer.domElement); this.controls.enableDamping=true; this.controls.dampingFactor=.12;
    this.viewCube=createViewCube(this.host,{getCamera:()=>this.camera,onSelect:direction=>this.view(direction)});
    this.viewInteraction='settled';this.interactionDeadline=0;this.userViewActive=false;
    this.controls.addEventListener('start',()=>{this.userViewActive=true;this.setViewInteraction('start');});
    this.controls.addEventListener('end',()=>{this.userViewActive=false;this.viewInteraction='settling';this.interactionDeadline=performance.now()+160;});
    this.controls.addEventListener('change',()=>{this.viewCube.update();if(this.userViewActive||this.viewInteraction==='settling')this.interactionDeadline=performance.now()+160;});
    this.partFinishes={};this.partColors={};this.snapEnabled=true;this.clipPlanes=[];this.renderer.localClippingEnabled=true;
    this.gizmoProxy=new THREE.Object3D();this.scene.add(this.gizmoProxy);
    this.gizmo=new TransformControls(this.camera,this.renderer.domElement);this.gizmo.setSize(.8);this.gizmo.setSpace('world');this.gizmoMode='off';this.translationAxes='xyz';this.scene.add(this.gizmo.getHelper());
    this.gizmo.addEventListener('dragging-changed',event=>{this.controls.enabled=!event.value;});
    this.gizmo.addEventListener('mouseDown',()=>this.beginTransform());
    this.gizmo.addEventListener('objectChange',()=>this.previewTransform());
    this.gizmo.addEventListener('mouseUp',()=>this.finishTransform());
    const hemisphere=new THREE.HemisphereLight(0xffffff,0x7a879e,2.4);this.scene.add(hemisphere);
    const light=new THREE.DirectionalLight(0xffffff,3.1);light.position.set(30,-50,100);this.scene.add(light);
    const fill=new THREE.DirectionalLight(0xe1edff,1.8);fill.position.set(-60,20,30);this.scene.add(fill);
    this.studioLights=[hemisphere,light,fill];
    this.modelRoot=new THREE.Group();this.scene.add(this.modelRoot);this.guideRoot=new THREE.Group();this.scene.add(this.guideRoot);this.errorRoot=new THREE.Group();this.scene.add(this.errorRoot);this.errorPoints=[];
    this.anchorProxy=new THREE.Object3D();this.scene.add(this.anchorProxy);
    this.anchorVisual=new THREE.Group();this.anchorVisual.renderOrder=900;this.scene.add(this.anchorVisual);
    this.anchorVisible=localStorage.getItem('webcad.anchorVisible')!=='false';
    this.anchorMarker=document.createElement('span');this.anchorMarker.className='cad-anchor-orb';this.anchorMarker.setAttribute('aria-label','参考锚点');host.append(this.anchorMarker);
    this.anchorGizmo=new TransformControls(this.camera,this.renderer.domElement);this.anchorGizmo.setMode('translate');this.anchorGizmo.setSpace('world');this.anchorGizmo.setSize(.72);this.anchorGizmoHelper=this.anchorGizmo.getHelper();this.anchorGizmoHelper.visible=false;this.scene.add(this.anchorGizmoHelper);this.anchorDragEnabled=false;
    this.anchorGizmo.addEventListener('dragging-changed',event=>{this.controls.enabled=!event.value;});
    this.anchorGizmo.addEventListener('mouseDown',()=>{this.anchorStart=this.anchorProxy.position.clone();this.anchorAxis=this.anchorGizmo.axis;this.anchorSkipSnap=!!this.skipAnchorSnap;this.skipAnchorSnap=false;});
    this.anchorGizmo.addEventListener('objectChange',()=>this.anchorVisual.position.copy(this.anchorProxy.position));
    this.anchorGizmo.addEventListener('mouseUp',()=>this.finishAnchorDrag());
    this.grid=new THREE.GridHelper(200,40,0x99acb8,0xd5dce3);this.grid.rotation.x=Math.PI/2;this.grid.position.z=-.01;this.scene.add(this.grid);
    this.axes=new THREE.AxesHelper(20);this.axes.visible=false;this.scene.add(this.axes);this.raycaster=new THREE.Raycaster();this.pointer=new THREE.Vector2();this.span=50;
    this.hud=document.createElement('div');this.hud.className='viewport-entity-status';this.hud.style.cssText='position:absolute;left:18px;bottom:38px;pointer-events:none;color:#64748b;font:11px monospace;z-index:2';host.append(this.hud);
    this.overlay=document.createElement('div');this.overlay.className='viewport-task';this.overlay.style.cssText='display:none;position:absolute;left:50%;top:20px;transform:translateX(-50%);background:#fff;padding:14px 18px;border:1px solid #cbd5e1;border-radius:10px;box-shadow:0 8px 30px #14213320;z-index:12;min-width:320px;color:#243446;font-size:12px';host.append(this.overlay);
    this.disposeRectangleSelection=installRectangleSelection(this);
    this.renderer.domElement.addEventListener('pointerdown',e=>{this.down=[e.clientX,e.clientY,e.button];});
    this.renderer.domElement.addEventListener('pointerup',e=>{if(this.gizmo.axis||Date.now()<(this.suppressPickUntil||0)||!this.down||this.down[2]!==0||Math.hypot(e.clientX-this.down[0],e.clientY-this.down[1])>5)return;this.pick(e);});
    this.renderer.domElement.addEventListener('pointermove',e=>this.onMove(e));
    this.renderer.domElement.addEventListener('dblclick',e=>{if(e.button!==0||this.selectionMode!=='body'||this.gizmoMode!=='off'||this.busy||this.sketch||this.measuring||this.spatialLineActive||this.multiView?.active()||this.locationMarking||performance.now()-(this.lastLocationClick??-1000)<500)return;const r=this.renderer.domElement.getBoundingClientRect();try{this.callbacks.onLocationMark?.(this.pickLocation([(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height]));}catch(error){if(error.code!=='LOCATION_NO_HIT')this.callbacks.onRenderError?.(error);}});
    window.addEventListener('keydown',e=>{if(e.key!=='Tab'||!(this.measuring||this.anchorDragEnabled)||!this.snapCandidates?.length||e.target instanceof HTMLElement&&(/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)||e.target.isContentEditable))return;e.preventDefault();this.snapCandidateIndex=((this.snapCandidateIndex||0)+1)%this.snapCandidates.length;this.showSnapCandidate();});
    this.resizeObserver=new ResizeObserver(()=>this.resize());this.resizeObserver.observe(host);
    this.frameSequence=0;this.renderer.setAnimationLoop(timestampMs=>{try{this.renderFrame(false,{timestampMs,frameSource:'animation-frame'});}catch(error){this.displayError=error.message;this.callbacks.onRenderError?.(error);}});this.resize();this.updateHud();
  }
  resize(){this.performanceResizingUntil=performance.now()+250;const {width,height}=this.host.getBoundingClientRect();if(width<1||height<1)return;this.camera.aspect=width/height;if(this.camera.isOrthographicCamera){this.camera.left=-this.camera.top*this.camera.aspect;this.camera.right=this.camera.top*this.camera.aspect;}this.camera.updateProjectionMatrix();this.renderer.setSize(width,height);this.lastFrameKey=null;}
  disposeObject(root){const geometries=new Set(),materials=new Set();root.traverse(o=>{if(o.geometry)geometries.add(o.geometry);for(const m of [o.material].flat())if(m)materials.add(m);});geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());}
  clearGuides(){for(const child of [...this.guideRoot.children]){this.disposeObject(child);this.guideRoot.remove(child);}}
  setErrorPoints(points=[]){
    for(const child of [...this.errorRoot.children]){this.disposeObject(child);this.errorRoot.remove(child);}
    this.errorPoints=points.filter(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)).slice(0,64).map(p=>[...p]);
    for(const point of this.errorPoints){const marker=new THREE.Mesh(new THREE.SphereGeometry(Math.max(.03,this.span*.006),12,8),new THREE.MeshBasicMaterial({color:0xdc2626,depthTest:false}));marker.position.set(...point);marker.renderOrder=1000;this.errorRoot.add(marker);}
    if(this.errorPoints.length)this.renderFrame();
  }
  rectangleCandidates(input){
    const ids=rectangleCandidates(this,input);
    if(input.view)this.multiView?.setActive(input.view);
    return ids;
  }
  clearRoundGuide(){this.roundGuide?.dispose();this.roundGuide=null;}
  setRoundGuide(report,handlers){this.clearRoundGuide();if(report)this.roundGuide=new RoundRangeGuide(this,report,handlers);}
  setSurfaceSculptGuide(guide){
    if(this.surfaceSculptGuide){this.modelRoot.remove(this.surfaceSculptGuide);this.disposeObject(this.surfaceSculptGuide);this.surfaceSculptGuide=null;}
    if(!guide?.points.length){this.renderFrame(true);return;}
    const group=new THREE.Group(),points=guide.points.map(p=>new THREE.Vector3(...p));
    const color=0x0e7490;
    for(const p of points){
      const marker=new THREE.Mesh(new THREE.SphereGeometry(Math.max(.04,this.span*.0027),12,8),new THREE.MeshBasicMaterial({color,depthTest:false}));
      marker.position.copy(p);marker.renderOrder=1000;group.add(marker);
    }
    if(points.length>1){
      const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints(guide.closed?[...points,points[0]]:points),new THREE.LineBasicMaterial({color,depthTest:false}));
      line.renderOrder=999;group.add(line);
    }
    this.surfaceSculptGuide=group;this.modelRoot.add(group);this.renderFrame(true);
  }
  clearReliefPlacement(){this.reliefGuide?.dispose();this.reliefGuide=null;}
  setReliefPlacement(input,handlers){this.clearReliefPlacement();if(input)this.reliefGuide=new ReliefPlacementGuide(this,input,handlers);return this.reliefGuide;}
  clearLogoPlacement(){this.logoGuide?.dispose();this.logoGuide=null;}
  setLogoPlacement(input,handlers){this.clearLogoPlacement();if(input)this.logoGuide=new LogoPlacementGuide(this,input,handlers);return this.logoGuide;}
  clearScopeOverlay(){if(!this.scopeOverlay)return;this.modelRoot.remove(this.scopeOverlay);this.disposeObject(this.scopeOverlay);this.scopeOverlay=null;}
  setScopeOverlay(sourceEdges,selectedIds,expandedIds){
    this.clearScopeOverlay();
    const selected=new Set(selectedIds),expanded=new Set(expandedIds),group=new THREE.Group();
    for(const edge of sourceEdges||[]){
      if(!selected.has(edge.edgeId)&&!expanded.has(edge.edgeId)||edge.positions.length<6)continue;
      const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(edge.positions,3));
      const line=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color:expanded.has(edge.edgeId)?0x00b7c7:0xff8b22,depthTest:false,transparent:true,opacity:1}));
      line.renderOrder=1000;line.userData={type:'scope-preview',edgeId:edge.edgeId};group.add(line);
    }
    this.modelRoot.add(group);this.scopeOverlay=group;
  }
  setWorkFrame(frame){if(!frame)return;this.anchorProxy.position.fromArray(frame.origin);this.anchorProxy.quaternion.fromArray(frame.quaternion);this.anchorVisual.position.copy(this.anchorProxy.position);this.anchorVisual.quaternion.copy(this.anchorProxy.quaternion);if(frame.locked)this.setAnchorDrag(false);}
  setAnchorVisible(visible){this.anchorVisible=!!visible;this.anchorMarker.hidden=!this.anchorVisible;localStorage.setItem('webcad.anchorVisible',String(this.anchorVisible));}
  setAnchorDrag(enabled){this.setModelingPrecision();this.anchorDragEnabled=!!enabled&&!this.interactionLocked;this.anchorGizmoHelper.visible=this.anchorDragEnabled;if(this.anchorDragEnabled){this.setGizmo('off');this.anchorGizmo.attach(this.anchorProxy);}else{this.anchorGizmo.detach();this.controls.enabled=true;}}
  cancelAnchorDrag(){if(this.anchorStart){this.anchorProxy.position.copy(this.anchorStart);this.anchorVisual.position.copy(this.anchorStart);this.anchorStart=null;}this.snapCandidates=[];this.setAnchorDrag(false);}
  setSurfaceAnalysis(report){
    this.clearSurfaceAnalysis();this.surfaceAnalysis=installSurfaceAnalysis(this,report);
    this.renderFrame(true);return this.surfaceAnalysis?.state??null;
  }
  clearSurfaceAnalysis(){this.surfaceAnalysis?.dispose();this.surfaceAnalysis=null;}
  setBodies(bodies,hidden=[]){this.clearRoundGuide();this.clearProgressiveMesh();this.clearSurfaceAnalysis();
    this.clearScopeOverlay();
    // Keep unchanged GPU objects alive. Kernel render versions survive a rebuild
    // only when the exact geometry was reused (including undo/preview branches).
    this.hidden=hidden;
    if(this.faceOverlay){this.modelRoot.remove(this.faceOverlay);this.disposeObject(this.faceOverlay);this.faceOverlay=null;}
    const incoming=new Map(bodies.map(body=>[body.id,body]));
    for(const [id,entry] of this.objects){
      const body=incoming.get(id);
      if(!body||body.renderVersion===undefined||body.renderVersion!==entry.body.renderVersion){
        this.modelRoot.remove(entry.root);
        for(const leaf of entry.parts||[entry]){
          this.exactDisplayDetail.release(leaf);
          for(const patch of leaf.displayPatches||[])patch.full.dispose();
          this.disposeObject(leaf.root);if(!leaf.edges.parent)this.disposeObject(leaf.edges);leaf.selectedEdgeMaterial?.dispose();
        }
        this.objects.delete(id);
      }
    }
    for(const body of bodies){
      const retained=this.objects.get(body.id);
      if(retained){retained.body=body;if(retained.mesh)retained.mesh.userData.body=body;retained.root.visible=!hidden.includes(body.id);continue;}
      let entry;
      if(body.parts){
        const root=new THREE.Group();root.userData.bodyId=body.id;
        const parts=body.parts.map(part=>this.createRenderEntry({...part,adaptiveDisplay:undefined},body.id));
        root.add(...parts.map(part=>part.root));
        entry={root,body,parts};
      }else entry=this.createRenderEntry(body,body.id);
      entry.root.visible=!hidden.includes(body.id);
      this.modelRoot.add(entry.root);this.objects.set(body.id,entry);
      for(const leaf of entry.parts||[entry])this.exactDisplayDetail.attach(leaf);
    }
    if(this.grid?.position)this.grid.position.z=floorGridZ(bodies);this.setDisplay(this.mode);this.setMetalFinish(this.finishKey);this.applyClipping();this.updateHud();
  }
  *drawEntries(){for(const entry of this.objects.values()){if(entry.parts)yield* entry.parts;else yield entry;}}
  createRenderEntry(body,logicalId){
      const root=new THREE.Group();root.userData.bodyId=logicalId;const geometry=new THREE.BufferGeometry();
      const assemblyPart=logicalId!==body.id;
      if(body.previewOrigin)root.position.fromArray(body.previewOrigin);
      geometry.setAttribute('position',new THREE.BufferAttribute(body.positions instanceof Float32Array?body.positions:new Float32Array(body.positions),3));
      if(body.normals?.length)geometry.setAttribute('normal',new THREE.BufferAttribute(body.normals instanceof Float32Array?body.normals:new Float32Array(body.normals),3));
      geometry.setIndex(new THREE.BufferAttribute(body.indices instanceof Uint32Array?body.indices:new Uint32Array(body.indices),1));if(!body.normals?.length)geometry.computeVertexNormals();
      const defaultColor=this.displayPreferences.defaultColor,color=this.partColors[body.id]||defaultColor;const material=new THREE.MeshPhysicalMaterial({color,metalness:.15,roughness:.42,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1,side:THREE.DoubleSide});
      this.metals.apply(material,this.partFinishes[body.id]||this.finishKey,{bounds:body.bounds,baseColor:color});material.clippingPlanes=this.clipPlanes;
      const mesh=new THREE.Mesh(geometry,material);mesh.userData={bodyId:logicalId,assemblyPart,body,baseColor:color,defaultColor,type:'body'};root.add(mesh);
      let displayGroup=null,displayPatches=null;
      if(body.displayPatches){displayGroup=new THREE.Group();displayPatches=body.displayPatches.map(patch=>{
        const full=new THREE.BufferGeometry();full.setAttribute('position',geometry.getAttribute('position'));full.setAttribute('normal',geometry.getAttribute('normal'));full.setIndex(new THREE.BufferAttribute(patch.indices,1));full.boundingBox=new THREE.Box3(new THREE.Vector3(...patch.bounds.min),new THREE.Vector3(...patch.bounds.max));full.boundingSphere=full.boundingBox.getBoundingSphere(new THREE.Sphere());
        const piece=new THREE.Mesh(full,material);piece.userData={type:'display-only',bodyId:body.id};displayGroup.add(piece);return {piece,full};
      });root.add(displayGroup);}
      const edges=new THREE.Group(),edgeMaterial=new THREE.LineBasicMaterial({color:0x465b6e,transparent:true,opacity:.72}),selectedEdgeMaterial=edgeMaterial.clone();
      edgeMaterial.clippingPlanes=this.clipPlanes;selectedEdgeMaterial.clippingPlanes=this.clipPlanes;
      for(const edge of body.edges||[]){if(edge.positions.length<6)continue;const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(edge.positions,3));const line=new THREE.LineSegments(geo,edgeMaterial);line.userData={bodyId:logicalId,assemblyPart,type:'edge',edgeId:edge.edgeId};edges.add(line);}
      if(!edges.children.length&&body.geometryType!=='rawMesh'){const outline=new THREE.LineSegments(new THREE.EdgesGeometry(geometry,25),new THREE.LineBasicMaterial({color:0x465b6e}));outline.userData={bodyId:logicalId,assemblyPart,type:'outline'};edges.add(outline);}
      root.add(edges);
      const edgeBatch=createTechnicalEdgeBatch(edges,{bodyId:body.id,eligible:!body.displayPatches&&body.geometryType!=='rawMesh'});
      // Picking keeps the original coordinates/IDs, but thousands of hidden
      // LineSegments need not participate in every scene matrix/stamp traversal.
      if(edgeBatch){root.remove(edges);root.add(edgeBatch.root);}
      return {root,mesh,edges,edgeBatch,edgeMaterial,selectedEdgeMaterial,body,displayGroup,displayPatches,logicalId};
  }
  setHidden(ids){if(ids.length===this.hidden.length&&ids.every((id,i)=>id===this.hidden[i]))return;this.hidden=ids;this.applyTemporaryDisplay();if(this.sceneLighting){const next=this.computeSceneLighting(this.finishKey);if(next.mode!==this.sceneLighting.mode)this.setMetalFinish(this.finishKey);else this.sceneLighting=next;}}
  setTemporaryDisplay(mode){if(!['normal','selectedOnly','transparentOthers'].includes(mode))throw new Error('未知临时显示方式');this.temporaryDisplay=mode;this.applyTemporaryDisplay();}
  applyTemporaryDisplay(){
    const solo=this.temporaryDisplay==='selectedOnly';
    for(const [id,entry] of this.objects)entry.root.visible=!this.hidden.includes(id)&&(!solo||this.selected.includes(id));
    for(const entry of this.drawEntries()){const id=entry.logicalId??entry.body?.id;if(id==null)continue;const selected=this.selected.includes(id),persistentlyHidden=this.hidden.includes(id)||entry.body?.member?.hidden;entry.root.visible=!persistentlyHidden&&(!solo||selected);const translucent=this.temporaryDisplay==='transparentOthers'&&!selected&&!persistentlyHidden,technical=this.mode==='transparentEdges';const material=entry.mesh.material,baseOpacity=material.userData?.surfaceOpacity??1,opacity=translucent?Math.min(baseOpacity,.2):technical?Math.min(baseOpacity,.35):baseOpacity,transparent=opacity<1||material.userData?.surfaceTextureAlpha===true;if(material.transparent!==transparent)material.needsUpdate=true;material.transparent=transparent;material.opacity=opacity;material.depthWrite=!transparent;for(const edge of entry.edges.children){const selectedEdge=this.topology?.bodyId===id&&this.topology?.type==='edge'&&this.topology.ids.includes(edge.userData.edgeId);edge.material.opacity=metalEdgeOpacity({selected,selectedEdge,translucent,mode:this.mode,finish:entry.mesh.material.userData?.metalFinish||'design'});edge.material.transparent=true;}entry.edgeBatch?.invalidate();}this.updateHud();}
  setSelection(ids=[],topology=null){
    this.selected=ids;this.topology=topology;
    for(const entry of this.drawEntries()){const id=entry.logicalId??entry.body?.id;if(id==null)continue;const active=ids.includes(id);this.metals.setSelected(entry.mesh.material,active);entry.mesh.material.emissive.set(0x000000);const finish=entry.mesh.material.userData.metalFinish||'design',edgeColor=finish.includes('gold')||finish==='antique-brass'?0x705638:0x465b6e;entry.edges.children.forEach(line=>{const edge=topology?.bodyId===id&&topology?.type==='edge'&&topology.ids.includes(line.userData.edgeId);if(entry.edgeMaterial)line.material=edge?entry.selectedEdgeMaterial:entry.edgeMaterial;line.material.color.set(edge?0xf08e2b:active?new THREE.Color(this.displayPreferences.themeColor):edgeColor);line.material.opacity=edge?1:.72;line.material.depthTest=!edge;line.renderOrder=edge?1000:0;});}
    if(this.faceOverlay){this.modelRoot.remove(this.faceOverlay);this.disposeObject(this.faceOverlay);this.faceOverlay=null;}
    if(topology?.type==='face'){const entry=this.objects.get(topology.bodyId);if(entry?.mesh&&!this.hidden.includes(topology.bodyId)){const indices=[];for(const g of entry.body.faceGroups||[])if(topology.ids.includes(g.faceId))for(let i=g.start;i<g.start+g.count;i++)indices.push(entry.body.indices[i]);if(indices.length){const geo=new THREE.BufferGeometry();geo.setAttribute('position',entry.mesh.geometry.getAttribute('position').clone());geo.setIndex(indices);this.faceOverlay=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({color:0xff9d2e,transparent:true,opacity:.88,toneMapped:false,side:THREE.DoubleSide,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}));this.faceOverlay.position.copy(entry.root.position);this.modelRoot.add(this.faceOverlay);}}}
    this.applyTemporaryDisplay();this.applyClipping();this.syncGizmo();
  }
  setSelectionMode(mode){this.selectionMode=this.interactionLocked?'view':mode;this.setDisplay(this.mode);this.updateHud();}
  setInteractionLocked(locked){
    const changed=this.interactionLocked!==!!locked;this.interactionLocked=!!locked;
    if(locked&&changed){this.cancelAnchorDrag();this.setGizmo('off');this.cancelTask();this.setSelectionMode('view');this.disposeRectangleSelection?.();this.disposeRectangleSelection=installRectangleSelection(this);this.down=null;this.controls.enabled=true;}
    this.gizmo.enabled=!locked&&!this.busy&&!this.transformPending;this.anchorGizmo.enabled=!locked;
  }
  viewFrame(frame){const previous={position:this.camera.position.toArray(),up:this.camera.up.toArray(),target:this.controls.target.toArray()},q=new THREE.Quaternion(...frame.quaternion),origin=new THREE.Vector3(...frame.origin),normal=new THREE.Vector3(0,0,1).applyQuaternion(q),distance=Math.max(this.camera.position.distanceTo(this.controls.target),20);this.camera.up.copy(new THREE.Vector3(0,1,0).applyQuaternion(q));this.controls.target.copy(origin);this.camera.position.copy(origin).addScaledVector(normal,distance);this.controls.update();return previous;}
  restoreFrameView(previous){this.camera.position.fromArray(previous.position);this.camera.up.fromArray(previous.up);this.controls.target.fromArray(previous.target);this.controls.update();}
  computeSceneLighting(key){
    const entries=[...this.drawEntries()].filter(entry=>!this.hidden.includes(entry.logicalId??entry.body.id)&&!entry.body.member?.hidden);
    const finishes=Object.fromEntries(entries.map(entry=>[entry.body.id,this.partFinishes[entry.logicalId??entry.body.id]||entry.body.member?.finish||key]));
    return sceneLightingState(key,finishes,entries.map(entry=>entry.body.id));
  }
  setMetalFinish(key){
    if(!METAL_FINISHES[key])throw new Error('未知金属材质。');
    this.finishKey=key;this.lastFrameKey=null;
    this.sceneLighting=this.computeSceneLighting(key);
    const metal=this.sceneLighting.mode==='metal-global';
    this.renderer.toneMapping=metal?THREE.ACESFilmicToneMapping:THREE.NoToneMapping;
    const p=this.displayPreferences;
    this.renderer.toneMappingExposure=p.exposure;
    this.scene.background.set(p.background);
    const intensity=metal?[p.ambientIntensity,p.keyIntensity,p.fillIntensity]:[p.ambientIntensity*2.4/.7,p.keyIntensity*3.1/1.3,p.fillIntensity*1.8/.6];
    this.studioLights?.forEach((light,index)=>light.intensity=intensity[index]);
    const az=p.lightAzimuth*Math.PI/180,el=p.lightElevation*Math.PI/180;
    this.studioLights?.[1].position.set(100*Math.cos(el)*Math.cos(az),100*Math.cos(el)*Math.sin(az),100*Math.sin(el));
    this.studioLights?.[2].position.set(-100*Math.cos(az),-100*Math.sin(az),50);
    for(const entry of this.drawEntries()){
      const id=entry.logicalId??entry.body.id,member=entry.body.member;
      const surface=member?{...member.surface,...this.partSurfaces?.[id]}:this.partSurfaces?.[id];
      const finish=this.partFinishes[id]||member?.finish||key;
      entry.mesh.userData.defaultColor=p.defaultColor;entry.mesh.userData.baseColor=this.partColors[id]||member?.color||p.defaultColor;
      this.metals.apply(entry.mesh.material,finish,{bounds:entry.body.bounds,baseColor:entry.mesh.userData.baseColor,displayPreferences:p});
      applyDesignSurface(entry.mesh.material,finish,surface);
      applyCompoundColors(entry,member&&this.partColors[id]?undefined:surface?.solidColors,entry.mesh.userData.baseColor);if(entry.mesh.material.transmission>0){entry.mesh.material.envMap=this.metals.environment||this.metals.studioTarget?.texture||null;entry.mesh.material.envMapIntensity=p.environmentIntensity;}applyBodyTexture(entry,surface?.texture,this.surfaceTextureAssets,{anisotropy:Math.min(4,this.renderer.capabilities.getMaxAnisotropy()),onChange:()=>{this.lastFrameKey=null;this.applyTemporaryDisplay();},onError:error=>this.callbacks.onRenderError?.(error)});}
    this.setSelection(this.selected,this.topology);
    return METAL_FINISHES[key].label;
  }
  setPartMetal(ids,key){if(!METAL_FINISHES[key])throw new Error('Unknown material');for(const id of ids)this.partFinishes={...this.partFinishes,[id]:key};this.setMetalFinish(this.finishKey);}
  setBusy(value){this.busy=value;this.gizmo.enabled=!this.interactionLocked&&!value&&!this.transformPending;}
  setModelingPrecision(){const mm=this.displayPreferences?.dimensionPrecisionMm??0.01,deg=this.displayPreferences?.anglePrecisionDeg??0.1;this.gizmo.setTranslationSnap(mm);this.gizmo.setRotationSnap(THREE.MathUtils.degToRad(deg));this.anchorGizmo.setTranslationSnap(mm);}
  setTranslationAxes(axes){
    if(this.translationAxes===axes)return;
    this.cancelTransform();this.translationAxes=axes;this.syncGizmo();
  }
  get translationZLocked(){return this.gizmoMode==='translate'&&this.translationAxes==='xy';}
  setGizmo(mode){this.setModelingPrecision();if(!['off','translate','rotate'].includes(mode))throw new Error('Invalid transform mode');if(this.interactionLocked)mode='off';if(mode==='off')this.cancelTransform();this.cancelTask();this.gizmoMode=mode;this.syncGizmo();this.updateHud();}
  beginTransform(){
    if(!this.getTransformState().canDrag)return;
    const bodyId=this.selected[0];this.transformGesture={bodyId,context:this.callbacks.onTransformStart?.(bodyId)};
    this.draggingGizmo=true;this.gizmoOrigin=this.gizmoProxy.position.clone();this.dragSkipSnap=this.skipSnapBodyId===bodyId;this.skipSnapBodyId=null;this.dragAxis=this.gizmo.axis;
  }
  cancelTransform(){
    if(!this.draggingGizmo||this.transformPending)return;
    this.draggingGizmo=false;this.gizmo.dragging=false;this.controls.enabled=true;
    const entry=this.objects.get(this.transformGesture?.bodyId||this.selected[0]);if(entry){entry.root.matrixAutoUpdate=true;entry.root.matrix.identity();entry.root.updateMatrix();}
    if(this.gizmoOrigin)this.gizmoProxy.position.copy(this.gizmoOrigin);this.gizmoProxy.quaternion.identity();
    this.transformGesture=null;
  }
  getTransformState(){
    const bodyIds=[...this.selected],entry=bodyIds.length===1?this.objects.get(bodyIds[0]):null;
    const blocker=this.gizmoMode==='off'?'MODE_OFF':this.busy||this.transformPending?'BUSY':!bodyIds.length?'NO_SELECTION':bodyIds.length!==1?'MULTIPLE_SELECTION':!entry?'STALE_SELECTION':!entry.root.visible?'HIDDEN_SELECTION':null;
    return {mode:this.gizmoMode,bodyIds,attached:!!this.gizmo.object,canDrag:!blocker,blocker,translationAxes:this.translationAxes};
  }
  syncGizmo(){
    if(this.draggingGizmo||this.transformPending)return;this.gizmo.detach();
    const entry=this.selected.length===1?this.objects.get(this.selected[0]):null;
    if(this.gizmoMode==='off'||!entry?.root.visible)return;
    this.gizmoProxy.position.copy(new THREE.Box3().setFromObject(entry.mesh).getCenter(new THREE.Vector3()));this.gizmoProxy.quaternion.identity();this.gizmoProxy.updateMatrixWorld();
    this.gizmo.showZ=!this.translationZLocked;this.gizmo.setMode(this.gizmoMode);this.gizmo.attach(this.gizmoProxy);
  }
  previewTransform(){
    if(!this.draggingGizmo)return;const entry=this.objects.get(this.transformGesture?.bodyId||this.selected[0]);if(!entry)return;
    if(this.translationZLocked)this.gizmoProxy.position.z=this.gizmoOrigin.z;
    this.gizmoProxy.updateMatrix();entry.root.matrixAutoUpdate=false;
    entry.root.matrix.copy(this.gizmoProxy.matrix).multiply(new THREE.Matrix4().makeTranslation(...this.gizmoOrigin.clone().negate().toArray()));entry.root.matrixWorldNeedsUpdate=true;
  }
  async finishAnchorDrag(){
    const start=this.anchorStart,axis=this.anchorAxis;if(!start)return;this.anchorStart=null;this.anchorAxis=null;this.controls.enabled=false;this.anchorGizmo.enabled=false;
    try{const snap=await snapReleasedDrag(this,{pointWorld:this.anchorProxy.position.toArray(),axis,skip:this.anchorSkipSnap});if(snap){this.anchorProxy.position.add(new THREE.Vector3(...snap.delta));this.anchorVisual.position.copy(this.anchorProxy.position);}if(start.distanceTo(this.anchorProxy.position)>1e-8){await this.callbacks.onWorkFrameMove?.(this.anchorProxy.position.toArray());if(snap)this.skipAnchorSnap=true;}}catch(error){this.anchorProxy.position.copy(start);this.anchorVisual.position.copy(start);this.callbacks.onTransformError?.(error);}finally{this.controls.enabled=true;this.anchorGizmo.enabled=!this.interactionLocked;}
  }
  async finishTransform(){
    if(!this.draggingGizmo)return;this.draggingGizmo=false;this.suppressPickUntil=Date.now()+150;
    const gesture=this.transformGesture||{bodyId:this.selected[0]},sourceId=gesture.bodyId,center=this.gizmoOrigin.clone(),position=this.gizmoProxy.position.clone(),quaternion=this.gizmoProxy.quaternion.clone();this.transformPending=true;this.gizmo.enabled=false;let snapped=false;
    const lockZ=this.translationZLocked;
    if(lockZ)position.z=center.z;
    try{if(this.gizmoMode==='translate'&&!this.objects.get(sourceId)?.parts){const delta=position.clone().sub(center);if(delta.length()>1e-8){const snap=await snapReleasedDrag(this,{bodyId:sourceId,translation:delta.toArray(),axis:this.dragAxis,skip:this.dragSkipSnap});if(snap){position.add(new THREE.Vector3(...snap.delta));this.gizmoProxy.position.copy(position);snapped=true;}}}}catch(error){this.callbacks.onTransformError?.(error);this.transformPending=false;this.transformGesture=null;this.gizmo.enabled=!this.interactionLocked&&!this.busy;const failed=this.objects.get(sourceId);if(failed){failed.root.matrixAutoUpdate=true;failed.root.matrix.identity();failed.root.updateMatrix();}this.syncGizmo();return;}
    if(lockZ)position.z=center.z;
    const euler=new THREE.Euler().setFromQuaternion(quaternion,'ZYX');
    const shift=position.sub(center.clone().applyQuaternion(quaternion));
    const params={x:shift.x,y:shift.y,z:shift.z,rx:THREE.MathUtils.radToDeg(euler.x),ry:THREE.MathUtils.radToDeg(euler.y),rz:THREE.MathUtils.radToDeg(euler.z)};
    const entry=this.objects.get(sourceId);
    const changed=Object.values(params).some(v=>Math.abs(v)>1e-7);
    // Leave the dragged geometry in place while the worker commits. A successful
    // commit replaces this entry; failure restores it without changing history.
    this.transformPending=true;this.gizmo.enabled=false;
    try{
      if(changed){const result=await this.callbacks.onTransform?.(params,gesture);if(snapped&&result?.bodyId)this.skipSnapBodyId=result.bodyId;}
    }catch(error){this.callbacks.onTransformError?.(error);}
    finally{
      if(entry&&this.objects.get(entry.body.id)===entry){entry.root.matrixAutoUpdate=true;entry.root.matrix.identity();entry.root.updateMatrix();}
      this.transformPending=false;this.transformGesture=null;this.gizmo.enabled=!this.interactionLocked&&!this.busy;this.syncGizmo();
    }
  }
  applyClipping(){this.modelRoot.traverse(object=>{if(object.material){for(const material of [object.material].flat()){material.clippingPlanes=this.clipPlanes;material.needsUpdate=true;}}});for(const entry of this.drawEntries())if(entry.edgeBatch){for(const material of [entry.edgeMaterial,entry.selectedEdgeMaterial])if(material){material.clippingPlanes=this.clipPlanes;material.needsUpdate=true;}entry.edgeBatch.invalidate();}}
  edgePickTargets(entry){if(entry.edgeBatch){entry.root.updateWorldMatrix(true,false);for(const line of entry.edges.children)line.matrixWorld.copy(entry.root.matrixWorld);}return entry.edges.children;}
  setSection({axis='Z',position=0,enabled=true}={}){
    if(!['X','Y','Z'].includes(axis)||!Number.isFinite(Number(position)))throw new Error('Invalid section plane');
    this.sectionState={axis,position:Number(position),enabled:!!enabled};
    const normal=new THREE.Vector3(axis==='X'?1:0,axis==='Y'?1:0,axis==='Z'?1:0);
    this.clipPlanes=enabled?[new THREE.Plane(normal,-Number(position))]:[];this.applyClipping();
  }
  isVisiblePoint(point){return this.clipPlanes.every(plane=>plane.distanceToPoint(point)>=-1e-7);}
  findSnapCandidates(event,{constraint=null,start=null,verticesOnly=false}={}){
    if(!this.snapEnabled&&!verticesOnly)return [];
    const camera=event.viewportExperienceCamera??this.camera;
    const rect=event.viewportExperienceRect??this.renderer.domElement.getBoundingClientRect(),radius=event.pointerType==='touch'?22:10,all=[];
    for(const entry of this.drawEntries()){if(!entry.root.visible)continue;
      for(const item of entry.body.snapPoints||[]){if(verticesOnly&&(item.type!=='endpoint'||entry.body.geometryType==='mesh'))continue;const point=new THREE.Vector3(...item.point);if(!this.isVisiblePoint(point))continue;
        if(start&&constraint&&['X','Y','Z','XY','XZ','YZ'].includes(constraint)&&[0,1,2].some(i=>!constraint.includes('XYZ'[i])&&Math.abs(point.getComponent(i)-start.getComponent(i))>1e-5))continue;
        const projected=point.clone().project(camera);if(projected.z<-1||projected.z>1)continue;
        const distancePx=Math.hypot((projected.x+1)*rect.width/2+rect.left-event.clientX,(1-projected.y)*rect.height/2+rect.top-event.clientY);
        if(distancePx<=radius)all.push({point,type:item.type,bodyId:entry.body.id,edgeId:item.edgeId,distancePx,projected});
      }
    }
    all.sort((a,b)=>a.distancePx-b.distancePx||({endpoint:0,midpoint:1,center:2}[a.type]??3)-({endpoint:0,midpoint:1,center:2}[b.type]??3));
    const visible=[],meshes=[...this.drawEntries()].filter(entry=>entry.root.visible).map(entry=>entry.mesh),ray=new THREE.Raycaster(),epsilon=Math.max(.02,this.span*1e-4);
    for(const candidate of all.slice(0,40)){
      ray.setFromCamera(new THREE.Vector2(candidate.projected.x,candidate.projected.y),camera);
      const hit=ray.intersectObjects(meshes,false).find(item=>this.isVisiblePoint(item.point));
      if(hit&&hit.distance+epsilon<ray.ray.origin.distanceTo(candidate.point))continue;
      if(!visible.some(other=>other.point.distanceTo(candidate.point)<1e-7&&other.type===candidate.type))visible.push(candidate);
      if(visible.length>=12)break;
    }
    return visible;
  }
  showSnapCandidate(){const item=this.snapCandidates?.[this.snapCandidateIndex||0];if(!item)return;const label={endpoint:say('CAD 顶点','CAD vertex'),midpoint:say('真实边中点','Arc-length midpoint'),center:say('解析圆心','Circle center')}[item.type]||item.type;this.hud.textContent=`${label} · ${item.point.toArray().map(v=>Number(v.toFixed(4))).join(', ')} mm · ${this.snapCandidates.length>1?say('Tab 切换候选','Tab cycles candidates'):''}`;}
  snapPoint(event,fallback){
    const candidates=this.findSnapCandidates(event),same=this.lastSnapPosition&&Math.hypot(event.clientX-this.lastSnapPosition[0],event.clientY-this.lastSnapPosition[1])<3;
    this.snapCandidates=candidates;if(!same)this.snapCandidateIndex=0;
    return candidates[this.snapCandidateIndex||0]?.point||fallback;
  }
  ray(e){const camera=e.viewportExperienceCamera??this.camera;
    const r=e.viewportExperienceRect??this.renderer.domElement.getBoundingClientRect();this.pointer.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);this.raycaster.setFromCamera(this.pointer,camera);
    const box=this.bounds(),center=box.getCenter(new THREE.Vector3()),away=camera.getWorldDirection(new THREE.Vector3());
    center.addScaledVector(away,box.getSize(new THREE.Vector3()).length()/2);
    this.raycaster.params.Line.threshold=8*worldUnitsPerPixel(camera,center,r.height);return this.raycaster;}
  sketchCoordinates(ray){const frame=this.sketch.frameSnapshot,q=new THREE.Quaternion(...frame.quaternion),origin=new THREE.Vector3(...frame.origin),normal=new THREE.Vector3(0,0,1).applyQuaternion(q),world=ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(normal,origin),new THREE.Vector3());if(!world)return null;const local=world.sub(origin).applyQuaternion(q.invert());return [local.x,local.y];}
  sketchWorldPoint(point){const frame=this.sketch.frameSnapshot;return new THREE.Vector3(point[0],point[1],0.04).applyQuaternion(new THREE.Quaternion(...frame.quaternion)).add(new THREE.Vector3(...frame.origin));}
  pick(e){if(!e.viewportExperienceRect&&this.callbacks.onExperiencePick?.(e))return;
    if(this.interactionLocked&&!this.locationMarking)return;
    if(this.surfaceFillVertexPicking&&!this.locationMarking){
      const snap=this.findSnapCandidates(e,{verticesOnly:true})[0];
      this.callbacks.onPick?.(snap?{type:'vertex',id:snap.bodyId,topologyId:snap.edgeId,point:snap.point.toArray()}:{type:'vertex'});
      return;
    }
    const ray=this.ray(e);
    if(this.locationMarking){const rect=this.renderer.domElement.getBoundingClientRect();try{const hit=this.pickLocation([(e.clientX-rect.left)/rect.width,(e.clientY-rect.top)/rect.height]);this.lastLocationClick=performance.now();this.cancelTask();this.callbacks.onLocationMark?.(hit);}catch(error){if(error.code!=='LOCATION_NO_HIT')this.callbacks.onRenderError?.(error);}return;}
    if(this.sketch){const p=this.sketchCoordinates(ray);if(p){
      const snap=Math.max(.01,Number(this.overlay.querySelector('[name=snap]').value)||1);let point=this.sketch.snap?[Math.round(p[0]/snap)*snap,Math.round(p[1]/snap)*snap]:p;
      const previous=this.sketch.points.at(-1),constraint=this.overlay.querySelector('[name=constraint]').value;
      if(previous&&(constraint!=='free'||e.shiftKey)){const dx=Math.abs(point[0]-previous[0]),dy=Math.abs(point[1]-previous[1]);if(constraint==='horizontal'||(constraint==='auto'||e.shiftKey)&&dx>=dy)point[1]=previous[1];else point[0]=previous[0];}
      if(!previous||Math.hypot(point[0]-previous[0],point[1]-previous[1])>1e-7){this.sketch.points.push(point);this.drawSketch();}
    }return;}
    const visibleEntries=[...this.drawEntries()].filter(v=>v.root.visible);
    const meshesAtPointer=visibleEntries.map(v=>v.mesh),hits=(e.altKey&&!this.measuring?raycastThroughSurfaces(ray,meshesAtPointer):ray.intersectObjects(meshesAtPointer,false)).filter(hit=>this.isVisiblePoint(hit.point));
    if(this.measuring){const point=this.snapPoint(e,hits[0]?.point);if(point)this.addMeasure(point);return;}
    if(this.selectionMode==='view')return;
    if(e.altKey){const type=this.selectionMode,raw=type==='edge'?rankEdgeHits(ray.intersectObjects(visibleEntries.filter(v=>!v.body.member).flatMap(v=>this.edgePickTargets(v)),false).filter(hit=>this.isVisiblePoint(hit.point)),this.camera,this.pointer,(e.viewportExperienceRect?.width??this.renderer.domElement.clientWidth),(e.viewportExperienceRect?.height??this.renderer.domElement.clientHeight),9):hits,seen=new Set(),candidates=[];for(const hit of raw){if(type!=='body'&&hit.object.userData.assemblyPart)continue;const id=hit.object.userData.bodyId,topologyId=type==='edge'?hit.object.userData.edgeId:type==='face'?hit.object.userData.body.faceGroups?.find(group=>hit.faceIndex*3>=group.start&&hit.faceIndex*3<group.start+group.count)?.faceId:undefined,key=`${id}:${type}:${topologyId}`;if(!id||seen.has(key)||type!=='body'&&topologyId===undefined)continue;seen.add(key);candidates.push({id,type,topologyId,point:hit.point.toArray(),distance:hit.distance});if(candidates.length===50)break;}this.callbacks.onPickCandidates?.(candidates);return;}
    let hit=hits[0],type=this.selectionMode,topologyId;
    if(type==='body'){
      const curves=visibleEntries.filter(v=>!v.body.indices.length).flatMap(v=>this.edgePickTargets(v));
      const lineHit=ray.intersectObjects(curves,false).find(h=>this.isVisiblePoint(h.point));
      if(lineHit&&(!hit||lineHit.distance<hit.distance))hit=lineHit;
    }
    if(type==='edge'){
      const visible=visibleEntries,edges=visible.filter(v=>!v.body.member).flatMap(v=>this.edgePickTargets(v).filter(o=>o.userData.type==='edge')),
        rect=e.viewportExperienceRect??this.renderer.domElement.getBoundingClientRect(),occlusionRay=new THREE.Raycaster(),meshes=visible.map(v=>v.mesh);
      const candidates=rankEdgeHits(ray.intersectObjects(edges,false).filter(h=>this.isVisiblePoint(h.point)),this.camera,this.pointer,rect.width,rect.height);
      hit=candidates.find(candidate=>{
        const p=candidate.point.clone().project(this.camera);occlusionRay.setFromCamera(new THREE.Vector2(p.x,p.y),this.camera);
        const front=occlusionRay.intersectObjects(meshes,false).find(h=>this.isVisiblePoint(h.point));
        const tolerance=Math.max(this.span*1e-5,.75*worldUnitsPerPixel(this.camera,candidate.point,rect.height));
        return !front||occlusionRay.ray.origin.distanceTo(candidate.point)<=front.distance+tolerance;
      });
      if(hit)topologyId=hit.object.userData.edgeId;
    }
    else if(type==='face'&&hit?.object.userData.assemblyPart)hit=null;
    else if(type==='face'&&hit){const index=hit.faceIndex*3;topologyId=hit.object.userData.body.faceGroups?.find(g=>index>=g.start&&index<g.start+g.count)?.faceId;}
    this.callbacks.onPick?.(hit?{id:hit.object.userData.bodyId,type,topologyId,point:(type==='body'?this.snapPoint(e,hit.point):hit.point).toArray()}:null,e.shiftKey||e.ctrlKey||e.metaKey);
  }
  onMove(e){this.lastPointerEvent=e;if(this.sketch){const p=this.sketchCoordinates(this.ray(e));if(p)this.hud.textContent=`当前轮廓平面 · X ${p[0].toFixed(1)}  Y ${p[1].toFixed(1)} mm · ${this.sketch.points.length} ${say('点','points')}`;return;}if(this.measuring||this.anchorDragEnabled){const moved=!this.lastSnapPosition||Math.hypot(e.clientX-this.lastSnapPosition[0],e.clientY-this.lastSnapPosition[1])>3;if(moved){this.snapCandidateIndex=0;this.lastSnapPosition=[e.clientX,e.clientY];}this.snapCandidates=this.findSnapCandidates(e,{constraint:this.anchorStart?this.anchorAxis:null,start:this.anchorStart});if(this.snapCandidates.length)this.showSnapCandidate();else this.updateHud();}}
  setDisplay(mode){if(!['solid','edges','wire','transparentEdges'].includes(mode))throw new Error('未知显示模式');applyViewportDisplay(this,mode);}
  toggleGrid(){this.grid.visible=!this.grid.visible;return this.grid.visible;}
  bounds(){const box=new THREE.Box3(),point=new THREE.Vector3();for(const entry of this.objects.values())if(entry.root.visible){box.expandByPoint(point.fromArray(entry.body.bounds.min));box.expandByPoint(point.fromArray(entry.body.bounds.max));}if(box.isEmpty())box.set(new THREE.Vector3(-15,-15,-5),new THREE.Vector3(15,15,20));return box;}
  // Progressive import preview: display-only batches streamed from the kernel
  // worker before the authoritative body arrives; cleared by setBodies/failure.
  addProgressiveMesh({positions,normals,indices}){
    if(!this.progressRoot){this.progressRoot=new THREE.Group();this.progressRoot.userData={type:'display-only'};this.scene.add(this.progressRoot);this.progressMaterial=new THREE.MeshStandardMaterial({color:0x9aa7b4,metalness:.1,roughness:.6,side:THREE.DoubleSide});}
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));geometry.setAttribute('normal',new THREE.BufferAttribute(normals,3));geometry.setIndex(new THREE.BufferAttribute(indices,1));geometry.computeBoundingBox();
    const first=!this.progressRoot.children.length;this.progressRoot.add(new THREE.Mesh(geometry,this.progressMaterial));
    if(first)this.fit(new THREE.Box3().setFromObject(this.progressRoot));
  }
  clearProgressiveMesh(){if(!this.progressRoot)return;for(const mesh of this.progressRoot.children)mesh.geometry.dispose();this.progressRoot.clear();}
  fit(box=this.bounds()){const center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());this.span=Math.max(size.x,size.y,size.z,5);const dir=this.camera.position.clone().sub(this.controls.target).normalize();const aspect=this.camera.aspect||1;const legacyExtent=this.span*Math.max(1,1/aspect)*1.55;const extent=this.camera.isOrthographicCamera?orthographicFitExtent(box,this.camera,aspect,legacyExtent):legacyExtent;const distance=extent/(2*Math.tan(THREE.MathUtils.degToRad(35/2)));if(this.camera.isOrthographicCamera){this.camera.top=extent/2;this.camera.bottom=-extent/2;this.camera.left=-extent*aspect/2;this.camera.right=extent*aspect/2;this.camera.zoom=1;}this.controls.target.copy(center);this.camera.position.copy(center).addScaledVector(dir,distance);this.camera.near=Math.max(.001,this.span/10000);this.camera.far=Math.max(10000,this.span*500);this.camera.updateProjectionMatrix();this.controls.update();this.updateHud();}
  setOrthographicHeight(height){
    const cam=this.camera,half=height/2,aspect=cam.aspect||1;
    cam.top=half;cam.bottom=-half;cam.left=-half*aspect;cam.right=half*aspect;cam.zoom=1;
    cam.updateProjectionMatrix();
  }
  orthographicHeightForDistance(distance){
    return 2*Math.max(distance,1)*Math.tan(THREE.MathUtils.degToRad(35/2));
  }
  cameraPose(){
    const cam=this.camera;
    return {position:cam.position.toArray(),target:this.controls.target.toArray(),up:cam.up.toArray(),
      ...(cam.isOrthographicCamera?{orthographicHeightMm:(cam.top-cam.bottom)/cam.zoom}:{})};
  }
  setProjection(mode,{fit=true,orthographicHeightMm}={}){
    const old=this.camera,aspect=old.aspect||1,orthographic=mode==='orthographic';
    if(orthographic===!!old.isOrthographicCamera)return;
    const cam=orthographic?new THREE.OrthographicCamera(-50,50,50,-50,.01,100000):new THREE.PerspectiveCamera(35,aspect,.01,100000);
    cam.aspect=aspect;cam.position.copy(old.position);cam.up.copy(old.up);cam.quaternion.copy(old.quaternion);
    this.camera=cam;this.gizmo.camera=cam;this.anchorGizmo.camera=cam;this.controls.object=cam;this.controls.update();
    if(fit){this.fit();return;}
    const distance=cam.position.distanceTo(this.controls.target),span=this.span||Math.max(distance,1);
    cam.near=Math.max(.001,span/10000);cam.far=Math.max(10000,span*500);
    if(orthographic)this.setOrthographicHeight(orthographicHeightMm??this.orthographicHeightForDistance(distance));
    else cam.updateProjectionMatrix();
  }
  setCamera({position,target,up,orthographicHeightMm}={}){
    // Drain residual orbit/pan deltas before installing an absolute pose.
    // R7-012: an explicit camera uses Z-up unless up is given; up:'inherit'
    // keeps the previous roll (e.g. after a top/bottom view).
    const damping=this.controls.enableDamping;this.controls.enableDamping=false;
    try{
      this.controls.update();
      const cam=this.camera,before=cam.position.distanceTo(this.controls.target);
      if(Array.isArray(up))cam.up.fromArray(up).normalize();else if(up!=='inherit')cam.up.set(0,0,1);
      cam.position.fromArray(position);this.controls.target.fromArray(target);this.controls.update();
      const after=cam.position.distanceTo(this.controls.target);
      // Orbiting or panning at the same distance keeps the user's wheel zoom.
      if(cam.isOrthographicCamera&&(orthographicHeightMm!==undefined||Math.abs(after-before)>1e-9*Math.max(1,before,after)))
        this.setOrthographicHeight(orthographicHeightMm??this.orthographicHeightForDistance(after));
    }
    finally{this.controls.enableDamping=damping;}
  }
  view(direction='iso'){const vectors={iso:[1,-1,.85],front:[0,-1,0],back:[0,1,0],top:[0,0,1],bottom:[0,0,-1],left:[-1,0,0],right:[1,0,0]};const distance=this.camera.position.distanceTo(this.controls.target);this.camera.up.set(0,0,1);if(direction==='top'||direction==='bottom')this.camera.up.set(0,1,0);const target=this.bounds().getCenter(new THREE.Vector3());this.setCamera({position:target.clone().addScaledVector(new THREE.Vector3(...(vectors[direction]||vectors.iso)).normalize(),distance).toArray(),target:target.toArray(),up:'inherit'});this.fit();}
  updateLanguage(){this.updateHud();this.renderer.domElement.setAttribute('aria-label',say('三维建模视口','3D modeling viewport'));if(this.measuring)this.startMeasure();if(this.sketch)this.startSketch({...this.sketch});}
  updateHud(){if(!this.sketch)this.hud.textContent=this.selectionMode==='view'?say('查看','View'):this.selectionMode==='edge'?say('选边','Edge'):this.selectionMode==='face'?say('选面','Face'):say('选实体','Body');}
  startMeasure(){this.cancelTask();this.measuring=[];this.callbacks.onInteraction?.('measure');this.overlay.style.display='block';this.overlay.innerHTML=`<strong>${say('两点测距','Point distance')}</strong><p>${say('点击两个位置，靠近端点/中点/圆心时吸附。选边或面后点测量可测精确几何。','Click two points. Snap to endpoints, midpoints and circle centers. Select an edge or face for exact geometry measures.')}</p><div data-measure>${say('请选择第一个点','Select first point')}</div><button type="button" data-cancel>${say('结束测量','Finish')}</button>`;this.overlay.querySelector('[data-cancel]').onclick=()=>this.cancelTask();}
  addMeasure(point){if(this.measuring.length===2){this.clearGuides();this.measuring=[];}this.measuring.push(point.clone());const dot=new THREE.Mesh(new THREE.SphereGeometry(this.span*.009,12,8),new THREE.MeshBasicMaterial({color:0xe88423,depthTest:false}));dot.position.copy(point);this.guideRoot.add(dot);if(this.measuring.length===2){const [a,b]=this.measuring,delta=b.clone().sub(a),d=a.distanceTo(b);this.guideRoot.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([a,b]),new THREE.LineBasicMaterial({color:0xe88423,depthTest:false})));this.overlay.querySelector('[data-measure]').textContent=`${d.toFixed(3)} mm · ΔX ${delta.x.toFixed(3)} ΔY ${delta.y.toFixed(3)} ΔZ ${delta.z.toFixed(3)}`;this.callbacks.onMeasure?.(d,delta.toArray());}else this.overlay.querySelector('[data-measure]').textContent='请选择第二个点';}
  startSketch(options={}){
    this.cancelTask();const frameSnapshot=options.frameSnapshot||{origin:[0,0,0],quaternion:[0,0,0,1]};this.sketch={points:options.points||[],snap:options.snap!==false,frameSnapshot,frameVersion:options.frameVersion,previousGridVisible:this.grid.visible};this.callbacks.onInteraction?.('sketch');const origin=new THREE.Vector3(...frameSnapshot.origin),q=new THREE.Quaternion(...frameSnapshot.quaternion),normal=new THREE.Vector3(0,0,1).applyQuaternion(q);this.camera.up.copy(new THREE.Vector3(0,1,0).applyQuaternion(q));this.controls.target.copy(origin);this.camera.position.copy(origin).addScaledVector(normal,Math.max(this.span*2,30));this.controls.update();this.controls.enableRotate=false;this.grid.visible=false;this.overlay.style.display='block';
    this.overlay.innerHTML=`<strong>${say('当前参考锚点平面 → 拉伸','Current anchor plane → extrusion')}</strong><p>${say('点击放置顶点，完成时闭合。Shift 临时水平/竖直。','Click vertices; finish closes the profile. Hold Shift for horizontal / vertical.')}</p><label>${say('吸附','Snap')} mm <input name="snap" type="number" min="0.1" value="1" step="0.5" style="width:60px"></label> <label>${say('高度','Height')} mm <input name="height" type="number" value="10" step="1" style="width:70px"></label><p><select name="constraint"><option value="free">${say('自由线段','Free line')}</option><option value="auto">${say('水平/竖直','Horizontal / vertical')}</option><option value="horizontal">${say('水平','Horizontal')}</option><option value="vertical">${say('竖直','Vertical')}</option></select></p><p data-count></p><button data-back>${say('撤回一点','Remove last')}</button> <button data-done>${say('完成并拉伸','Finish & extrude')}</button> <button data-cancel>${say('取消','Cancel')}</button>`;
    this.overlay.querySelector('[name=constraint]').value=options.snapHV?'auto':'free';if(Number.isFinite(options.height))this.overlay.querySelector('[name=height]').value=options.height;this.drawSketch();
    this.overlay.querySelector('[data-back]').onclick=()=>{this.sketch.points.pop();this.drawSketch();};this.overlay.querySelector('[data-cancel]').onclick=()=>this.cancelTask();
    this.overlay.querySelector('[data-done]').onclick=()=>{if(this.sketch.points.length<3){this.overlay.querySelector('[data-count]').textContent='至少需要三个不同顶点';return;}const height=Number(this.overlay.querySelector('[name=height]').value);if(!Number.isFinite(height)||height===0){this.overlay.querySelector('[data-count]').textContent='拉伸高度必须是非零数值';return;}const points=this.sketch.points.map(p=>[...p]),frameVersion=this.sketch.frameVersion;this.cancelTask();this.callbacks.onSketch?.({profile:'polygon',points,height,plane:'XY',useWorkFrame:true,expectedFrameVersion:frameVersion});};
  }
  drawSketch(){this.clearGuides();const points=this.sketch.points.map(p=>this.sketchWorldPoint(p));if(points.length>1)this.guideRoot.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([...points,points[0]]),new THREE.LineBasicMaterial({color:0x008d7e,depthTest:false})));for(const point of points){const dot=new THREE.Mesh(new THREE.SphereGeometry(this.span*.007,10,6),new THREE.MeshBasicMaterial({color:0x008d7e}));dot.position.copy(point);this.guideRoot.add(dot);}this.overlay.querySelector('[data-count]').textContent=`${points.length} ${say('个顶点','vertices')}`;}
  cancelTask(){if(this.sketch)this.grid.visible=this.sketch.previousGridVisible;this.locationMarking=false;this.callbacks.onInteraction?.(null);this.sketch=null;this.measuring=null;this.controls.enableRotate=true;this.overlay.style.display='none';this.clearGuides();this.updateHud();}
  startLocationMarking(){this.cancelTask();this.setGizmo('off');this.locationMarking=true;this.callbacks.onInteraction?.('locationMarker');}
  setLocationMarkers(markers){
    this.locationMarkers=markers.map(marker=>{const label=document.createElement('span');label.textContent=marker.label;label.style.cssText='position:absolute;padding:2px 5px;border:1px solid #fff;border-radius:10px;background:#155e75;color:#fff;font:600 11px system-ui;transform:translate(-50%,-120%)';return {marker,label};});
    this.locationLabels.replaceChildren(...this.locationMarkers.map(x=>x.label));
  }
  updateLocationMarkers(){
    for(const {marker,label} of this.locationMarkers||[]){const point=new THREE.Vector3(...marker.point),p=point.clone().project(this.camera);label.hidden=p.z < -1||p.z>1||marker.context.revision!==this.modelContext?.revision||marker.context.documentInstanceId!==this.modelContext?.documentInstanceId||!this.isVisiblePoint(point)||!this.objects.get(marker.bodyId)?.root.visible;label.style.left=`${(p.x+1)*50}%`;label.style.top=`${(1-p.y)*50}%`;}
  }
  pickLocation(screen){
    const rect=this.renderer.domElement.getBoundingClientRect(),ray=this.ray({clientX:rect.left+screen[0]*rect.width,clientY:rect.top+screen[1]*rect.height});
    const hit=ray.intersectObjects([...this.drawEntries()].filter(v=>v.root.visible&&v.mesh.visible).map(v=>v.mesh),false).find(item=>this.isVisiblePoint(item.point));
    if(!hit)throw Object.assign(new Error('没有拾取到可见模型表面，请重新点击。'),{code:'LOCATION_NO_HIT'});
    const group=hit.object.userData.assemblyPart?null:hit.object.userData.body.faceGroups?.find(g=>hit.faceIndex*3>=g.start&&hit.faceIndex*3<g.start+g.count);
    return {bodyId:hit.object.userData.bodyId,faceId:group?.faceId??null,point:hit.point.toArray()};
  }
  markModel(context){this.modelContext={...context};this.displayError=null;}
  setViewInteraction(phase){
    if(!['start','update','end'].includes(phase))throw new Error('Unknown view interaction phase');
    this.viewInteraction=phase==='end'?'settled':'moving';this.interactionDeadline=phase==='end'?0:performance.now()+300;
  }
  updateDisplayDetail(forceFine=false){
    const active=!forceFine&&(this.userViewActive||performance.now()<this.interactionDeadline);
    let fullTriangles=0,patchCount=0;
    for(const entry of this.drawEntries()){
      if(!entry.displayGroup)continue;
      entry.displayGroup.visible=true;entry.mesh.visible=false;entry.mesh.material.wireframe=this.mode==='wire';if(entry.surfaceGrid)entry.surfaceGrid.visible=this.mode==='transparentEdges'&&!active;
      for(const patch of entry.displayPatches)fullTriangles+=patch.full.index.count/3;
      patchCount+=entry.displayPatches.length;
    }
    this.displayDetail={phase:active?'interactive-preview':'fine',approximate:false,previewTriangles:fullTriangles,fullTriangles,patchCount,screenErrorBudgetPx:0,sourceChanged:false,selectionSource:'full-original-display-mesh',culling:'spatial-patch frustum; occlusion not implemented'};
    const exactDetail=this.exactDisplayDetail.update(active);
    if(exactDetail)this.displayDetail={...this.displayDetail,...exactDetail,
      previewTriangles:fullTriangles+exactDetail.previewTriangles,fullTriangles:fullTriangles+exactDetail.fullTriangles,patchCount:patchCount+exactDetail.patchCount};
    if(!active)this.viewInteraction='settled';
  }
  resetPerformanceSamples(){this.performanceSampler.reset();}
  performanceState(){
    const sum=key=>{const values=[...this.objects.values()].map(e=>e.body[key]);return values.every(Number.isFinite)?values.reduce((a,b)=>a+b,0):null;};
    let uniqueTriangles=0;for(const entry of this.objects.values())if(entry.root.visible)entry.root.traverseVisible(o=>{if(o.isMesh&&o.geometry)uniqueTriangles+=Math.min(o.geometry.drawRange.count,o.geometry.index?.count??o.geometry.attributes.position?.count??0)/3;});
    this.performanceCounts={objectCount:this.objects.size,visibleObjectCount:[...this.objects.values()].filter(e=>e.root.visible).length,
      solidCount:sum('solidCount'),faceCount:sum('faceCount'),edgeCount:sum('edgeCount'),uniqueTriangles};
    const snapshot=this.performanceSampler.snapshot();return {...snapshot,counts:{...snapshot.counts,...this.performanceCounts}};
  }
  updateDepthRange(){
    if(this.progressRoot?.children.length||this.gizmoMode!=='off'||!this.objects.size)return;
    const camera=this.camera,box=this.bounds(),view=camera.matrixWorldInverse.elements;
    let min=Infinity,max=-Infinity;
    for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z]){
      const depth=-(view[2]*x+view[6]*y+view[10]*z+view[14]);
      min=Math.min(min,depth);max=Math.max(max,depth);
    }
    if(max<=0)return;
    const extent=Math.max(max-min,1),floor=Math.max(.001,(this.span||1)/10000);
    const near=min>0?Math.max(.001,min*.8):floor;
    const far=Math.max(near+extent,max+extent*.15);
    if(near!==camera.near||far!==camera.far){camera.near=near;camera.far=far;camera.updateProjectionMatrix();}
  }
  renderFrame(forceFine=false,frame={}){
    const experienceTiming=this.callbacks.onExperienceFrameStart?.(forceFine,frame);
    if(experienceTiming?.skip)return;
    try{
this.roundGuide?.render();this.controls.update();this.scene.updateMatrixWorld();this.camera.updateMatrixWorld();this.updateDepthRange();this.logoGuide?.render();this.reliefGuide?.render();this.updateDisplayDetail(forceFine);for(const entry of this.drawEntries())entry.edgeBatch?.sync();this.updateLocationMarkers();
    const restoreExperience = this.callbacks.onExperienceFrame?.();
    try {
    // Keep the surface and the already presented canvas intact. For dense views,
    // defer the extra cavity depth pass until the camera settles.
    const useOcclusion=this.mode!=='wire'&&this.mode!=='transparentEdges'&&
      !(this.displayDetail.phase==='interactive-preview'&&this.displayDetail.previewTriangles>=MOVING_OCCLUSION_TRIANGLE_LIMIT);
    const experienceStamp=this.callbacks.onExperienceStamp?.();const stamp=[experienceStamp?experienceStamp(this.camera.matrixWorld.elements):this.camera.matrixWorld.elements,experienceStamp?experienceStamp(this.camera.projectionMatrix.elements):this.camera.projectionMatrix.elements,this.scene.background?.getHex(),this.clipPlanes.map(p=>[p.normal.toArray(),p.constant]),this.renderer.toneMappingExposure,this.modelContext,this.scene.environment?.id,this.displayPreferences,this.finishKey,this.partFinishes,this.selected,this.topology,useOcclusion];
    this.scene[experienceStamp?'traverseVisible':'traverse'](o=>{if(o.geometry||o.isLight)stamp.push([o.id,o.visible,experienceStamp?experienceStamp(o.matrixWorld.elements):o.matrixWorld.elements,o.geometry?.id,o.intensity,o.material?.color?.getHex(),o.material?.emissive?.getHex(),o.material?.opacity,o.material?.wireframe,o.material?.version,o.material?.map?.id,o.material?.envMap?.id,o.material?.roughness,o.material?.metalness]);});
    const key=JSON.stringify(stamp),submitStart=performance.now(),autoReset=this.renderer.info.autoReset;let submittedTriangles=0,drawCalls=0;
    try{this.renderer.info.autoReset=false;this.renderer.info.reset();if(forceFine||key!==this.lastFrameKey){if(!this.callbacks.onExperienceRender?.()){this.metalOcclusion.render(this.scene,this.camera,{enabled:useOcclusion,clippingPlanes:this.clipPlanes});const drawPrimary=()=>this.renderer.render(this.scene,this.camera);if(!this.callbacks.onExperienceTransparency?.(drawPrimary))drawPrimary();}this.lastFrameKey=key;this.cachedFrameReused=false;submittedTriangles=this.renderer.info.render.triangles;drawCalls=this.renderer.info.render.calls;this.lastRenderedTriangles=submittedTriangles;}else this.cachedFrameReused=true;}finally{this.renderer.info.autoReset=autoReset;}
    const cpuSubmitMs=performance.now()-submitStart;this.displayDetail.actualRenderedTriangles=this.lastRenderedTriangles;const position=this.anchorProxy.position.clone().project(this.camera),width=this.host.clientWidth,height=this.host.clientHeight;this.anchorMarker.style.transform=`translate(${(position.x+1)*width/2}px,${(1-position.y)*height/2}px)`;this.anchorMarker.hidden=!this.anchorVisible||position.z>1;this.renderedContext=this.modelContext?{...this.modelContext}:null;this.frameSequence++;this.displayError=null;
    const context=this.callbacks.performanceContext?.()??{};
    this.performanceSampler.record({...context,...this.performanceCounts,timestampMs:frame.timestampMs??performance.now(),frameSource:frame.frameSource??'synchronous',
      foreground:document.hasFocus(),visible:document.visibilityState==='visible',interactive:!forceFine&&(this.userViewActive||this.viewInteraction==='moving'||this.viewInteraction==='settling'),
      capture:forceFine,cachedFrameReused:this.cachedFrameReused,resizing:performance.now()<(this.performanceResizingUntil??0),contextLost:this.renderer.getContext().isContextLost(),cpuSubmitMs,submittedTriangles,drawCalls});
    if(frame.frameSource==='animation-frame'&&frame.timestampMs>=this.nextPerformanceTick){this.nextPerformanceTick=frame.timestampMs+500;this.callbacks.onPerformanceTick?.();}
    } finally { restoreExperience?.(); }
    } finally { experienceTiming?.end?.(); }
  }
  // requestAnimationFrame is paused in hidden/background tabs (and throttled when occluded), which used to hang
  // setView/capture until the user looked at the tab. Render synchronously when hidden; otherwise race rAF
  // against a short timer. WebGL renders into the canvas either way, so capture reads a real frame.
  async frame({fallbackMs=100}={}){
    const hidden=typeof document!=='undefined'&&document.visibilityState==='hidden';
    if(hidden)this.frameSource='sync-hidden';
    else this.frameSource=await new Promise(resolve=>{let timer=null;const done=source=>{if(timer!==null)clearTimeout(timer);timer=null;resolve(source);};
      requestAnimationFrame(()=>done('animation-frame'));timer=setTimeout(()=>done('timer-fallback'),fallbackMs);});
    this.renderFrame();return this.displayState();}
  displayState(){return {surfaceAnalysis:this.surfaceAnalysis?.state??null,model:this.modelContext||null,rendered:this.renderedContext||null,frame:this.frameSequence,status:this.displayError?'failed':this.renderedContext?'rendered':'pending',error:this.displayError||null,detail:this.displayDetail||null,metalRendering:{...this.metalOcclusion?.state,sceneLighting:this.sceneLighting?.mode||'design',designBodiesUnderMetalLighting:this.sceneLighting?.designBodiesUnderMetalLighting||0,edgeStyle:'soft-metal-technical-selection',lighting:(METAL_FINISHES[this.finishKey]?.environmentMode==='inherit'?this.displayPreferences.environmentMode:METAL_FINISHES[this.finishKey]?.environmentMode||this.displayPreferences.environmentMode)==='studio'?'side-softbox-studio':'hdr-environment'},cachedFrameReused:!!this.cachedFrameReused,frameSource:this.frameSource||null,submittedTriangles:this.lastRenderedTriangles??0,refractionBodies:[...this.drawEntries()].filter(entry=>entry.root.visible&&entry.mesh.material.transmission>0).length,camera:{projection:this.camera.isOrthographicCamera?'orthographic':'perspective',...this.cameraPose(),near:this.camera.near,far:this.camera.far}};}
  evidenceSignature(){return evidenceDisplaySignature(this);}
  evidenceCapture(opts){return captureEvidence(this,opts);}
  screenshot(opts={}){
    // R7-003: renderFrame(true) is synchronous and cannot be pre-empted by a
    // timer. detail:'current' reuses the current display state instead of
    // forcing the settled full-detail pass; renderMs is reported either way.
    const renderStarted=performance.now(),settled=opts.detail!=='current';
    this.renderFrame(settled);const renderMs=Math.round(performance.now()-renderStarted);
    const canvas=this.renderer.domElement,format=opts.format==='webp'?'image/webp':'image/png',quality=opts.quality;
    const scale=opts.maxWidth&&canvas.width>opts.maxWidth?opts.maxWidth/canvas.width:1,w=Math.max(1,Math.round(canvas.width*scale)),h=Math.max(1,Math.round(canvas.height*scale));
    const off=document.createElement('canvas');off.width=w;off.height=h;const ctx=off.getContext('2d');ctx.drawImage(canvas,0,0,w,h);
    // P labels live in a DOM overlay. Include those same visible labels in the
    // public viewport image so the Agent sees the user's numbered locations.
    for(const {marker,label} of this.locationMarkers||[]){if(label.hidden)continue;const p=new THREE.Vector3(...marker.point).project(this.camera),x=(p.x+1)*w/2,y=(1-p.y)*h/2;ctx.font='600 11px system-ui';ctx.textAlign='center';const width=ctx.measureText(marker.label).width+10;ctx.fillStyle='#155e75';ctx.fillRect(x-width/2,y-22,width,16);ctx.strokeStyle='#fff';ctx.strokeRect(x-width/2,y-22,width,16);ctx.fillStyle='#fff';ctx.fillText(marker.label,x,y-10);}
    const cssWidth=this.host?.clientWidth||w,cssHeight=this.host?.clientHeight||h;
    return {mime:format,dataUrl:off.toDataURL(format,quality),width:w,height:h,scope:'modeling-viewport',viewportCss:{width:cssWidth,height:cssHeight},pixelRatio:this.renderer.getPixelRatio(),renderMs,detailSource:settled?'settled-full-display-detail':'current-display-state'};
  }
  destroy(){this.disposeRectangleSelection?.();this.multiView?.dispose();this.resizeObserver.disconnect();this.renderer.setAnimationLoop(null);this.controls.dispose();this.gizmo.dispose();for(const entry of this.drawEntries()){this.exactDisplayDetail.release(entry);if(!entry.edges.parent)this.disposeObject(entry.edges);entry.selectedEdgeMaterial?.dispose();}this.disposeObject(this.scene);this.metalOcclusion.dispose();this.metals.dispose();this.renderer.dispose();}
}


