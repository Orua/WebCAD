import {cast,getOC} from 'replicad';

// Synchronous worker-local MEMFS exchange. The caller owns the returned
// downcast, which retains its shape independently of the transfer session.
export function readStepBytes(bytes) {
  const oc=getOC(), path='/webcad-read.step';
  let reader, session, shape;
  try {
    oc.FS.writeFile(path,bytes);
    reader=new oc.STEPControl_Reader();
    session=reader.WS();
    if(reader.ReadFile(path)!==oc.IFSelect_ReturnStatus.IFSelect_RetDone)
      throw new Error('STEP 文件解析失败，请检查文件格式和完整性。');
    if(!reader.TransferRoots())throw new Error('STEP 文件没有可读取的几何对象。');
    shape=reader.OneShape();
    if(!shape || shape.IsNull())throw new Error('STEP 转换结果为空。');
    return cast(shape);
  } finally {
    try { oc.FS.unlink(path); } catch { /* File creation may have failed. */ }
    try { reader?.ClearShapes(); } catch { /* Reader initialization may have failed. */ }
    try { session?.ClearData(7); } catch { /* Keep releasing the handles. */ }
    for(const handle of [shape,reader,session]){
      try { handle?.delete(); } catch { /* Release all remaining handles. */ }
    }
  }
}
