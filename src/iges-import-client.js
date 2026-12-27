// Serialized by the CAD worker queue. Both paths are internal to this WASM
// instance. The returned byte array is transferred into the project asset table.
export function translateIges(oc,bytes){
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>20*1024*1024)
    throw Object.assign(new Error('IGES 文件应为非空文件，最大 20 MiB。'),{code:'SIZE_LIMIT'});
  const fs=oc.FS,input='/webcad/source.igs',output='/webcad/result.brep';
  if(!fs.analyzePath('/webcad').exists)fs.mkdir('/webcad');
  try{
    fs.writeFile(input,bytes);
    const info=JSON.parse(oc.importIges());
    if(info.error||!info.valid||info.transferred!==info.roots)
      throw Object.assign(new Error('IGES 数据不完整或拓扑无效，请检查原件的实体和曲面。'),{code:'GEOMETRY_INVALID',details:info});
    return {data:fs.readFile(output),info};
  }finally{
    for(const path of [input,output])if(fs.analyzePath(path).exists)fs.unlink(path);
  }
}
