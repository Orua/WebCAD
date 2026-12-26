import {cameraDifferences, readCameraState} from '../navigation/camera-state.js';

const changed = (a, b) => a.documentId !== b.documentId || a.documentInstanceId !== b.documentInstanceId;
const sizeDiffers = (a, b) => a.width !== b.width || a.height !== b.height;
const fail = (code, message, details) => Object.assign(new Error(message), {code, details});

export function frameDifferences(a, b) {
  return [
    ...(changed(a, b) ? ['document'] : []),
    ...cameraDifferences(a.camera, b.camera),
    ...(sizeDiffers(a, b) ? ['resolution'] : []),
  ];
}

export function createFrameComparison({
  viewport, getContext, restoreCamera, readLighting, encode = canvas => new Promise(resolve => canvas.toBlob(resolve, 'image/png')),
}) {
  const canvas = viewport.renderer.domElement;
  let frames = {};
  const images=new Map();
  let inProgress = false;
  let generation = 0;

  function snapshot() {
    if (viewport.host?.dataset.eMultiActive === 'true') {
      throw fail('COMPARE_SPLIT_VIEW', '请回到单视图再采集同机位画面');
    }
    const context = getContext();
    if (!context?.documentId || !context?.documentInstanceId || !Number.isInteger(context.revision)) {
      throw fail('COMPARE_DOCUMENT_REQUIRED', '没有可采集的活动文档');
    }
    if (!canvas.width || !canvas.height) throw fail('COMPARE_VIEW_HIDDEN', '请显示视口后再采集');
    const {documentId, documentInstanceId, revision} = context;
    return {
      documentId, documentInstanceId, revision, width: canvas.width, height: canvas.height,
      camera: readCameraState(viewport),
    };
  }

  function againstFirst(record) {
    if (!frames.A) throw fail('COMPARE_A_REQUIRED', '请先保存画面 A');
    const differences = frameDifferences(frames.A, record);
    if (differences.length) {
      const changedSize = differences.includes('aspect') || differences.includes('resolution');
      const message = differences.includes('document') ? '请切回采集画面 A 的文档'
        : changedSize ? '请恢复画面 A 的视口比例和分辨率' : '机位已变化，请恢复 A 机位后重新采集 B';
      throw fail('COMPARE_FRAME_MISMATCH', message, differences);
    }
  }

  function drop(slot) {
    if (frames[slot]) URL.revokeObjectURL(frames[slot].url);
    images.delete(slot);
    delete frames[slot];
  }

  function clear() {
    generation++;
    drop('A');
    drop('B');
  }

  async function capture(slot) {
    if (!['A', 'B'].includes(slot)) throw fail('COMPARE_SLOT_INVALID', '画面必须为 A 或 B');
    if (inProgress) throw fail('COMPARE_BUSY', '正在采集画面');
    if (viewport.renderer.getContext().isContextLost()) throw fail('COMPARE_RENDER_UNAVAILABLE', '图形上下文已断开');
    const token = generation;
    const before = snapshot();
    if (slot === 'B') againstFirst(before);
    inProgress = true;
    try {
      viewport.renderFrame(true);
      const readback = viewport.displayState();
      if (readback.status !== 'rendered' || !readback.rendered || changed(readback.rendered, before)
        || readback.rendered.revision !== before.revision) {
        throw fail('COMPARE_RENDER_STALE', '当前修订尚未显示，请在模型更新后重试');
      }
      const drawn = snapshot(),lighting=readLighting?.();
      if (slot === 'B') againstFirst(drawn);
      const blob = await encode(canvas);
      if (!blob) throw fail('COMPARE_CAPTURE_FAILED', '无法读取视口画面');
      const after = snapshot();
      if (token !== generation || drawn.revision !== after.revision || frameDifferences(drawn, after).length) {
        throw fail('COMPARE_CAPTURE_STALE', '采集期间文档或机位已变化');
      }
      const frame = {...drawn,lighting, url: URL.createObjectURL(blob)};
      if (slot === 'A') clear();
      else drop('B');
      frames[slot] = frame;
      images.set(slot,blob);
      return structuredClone(frame);
    } finally {
      inProgress = false;
    }
  }

  function restore() {
    if (!frames.A) throw fail('COMPARE_A_REQUIRED', '请先保存画面 A');
    if (changed(frames.A, getContext())) throw fail('COMPARE_FRAME_MISMATCH', '请切回采集画面 A 的文档', ['document']);
    return restoreCamera(structuredClone(frames.A.camera), {animate: false});
  }
  function metadata(slot){
    const frame=frames[slot];
    if(!frame||changed(frame,getContext()))return null;
    const {revision,width,height,camera,lighting}=frame;
    return structuredClone({slot,revision,width,height,camera,lighting});
  }
  async function readImage({comparisonSlot:slot,maxWidth,format='png',quality}){
    const saved=metadata(slot),source=images.get(slot);
    if(!saved||!source)throw fail('EVIDENCE_UNAVAILABLE','当前工程尚未采集该画面。');
    const width=Math.min(maxWidth??saved.width,saved.width);
    const height=Math.max(1,Math.round(saved.height*width/saved.width));
    let dataUrl;
    if(format==='png'&&width===saved.width){
      dataUrl=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(fail('DISPLAY_FAILED','无法读取已采集画面。'));
        reader.readAsDataURL(source);
      });
    }else{
      const decoded=await createImageBitmap(source);
      try{
        const canvas=document.createElement('canvas');
        canvas.width=width;canvas.height=height;
        canvas.getContext('2d').drawImage(decoded,0,0,width,height);
        dataUrl=canvas.toDataURL('image/'+format,quality??.8);
      }finally{decoded.close();}
    }
    if(images.get(slot)!==source||!metadata(slot))throw fail('EVIDENCE_SUPERSEDED','读取期间已替换或清除对比画面。');
    if(!dataUrl.startsWith('data:image/'+format+';'))throw fail('DISPLAY_FAILED','无法按指定格式读取画面。');
    return {comparison:saved,scope:'saved-comparison',dataUrl,mime:'image/'+format,format,width,height};
  }
  return {capture, restore, metadata,readImage,read: () => structuredClone(frames), clear, dispose: clear};
}
