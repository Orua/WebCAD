import initOpenCascade from 'replicad-opencascadejs';
import wasmURL from 'replicad-opencascadejs/wasm?url';

export async function loadKernelWasm(onProgress=()=>{}){
  onProgress({phase:'download',receivedBytes:0});
  let response;
  let compressed=import.meta.env.PROD&&typeof DecompressionStream==='function';
  if(compressed){
    response=await fetch(`${wasmURL}.gzip.wasm`);
    if(response.status===404)compressed=false;
  }
  if(!compressed)response=await fetch(wasmURL);
  if(!response.ok||!response.body)throw new Error(`无法读取内核资源（HTTP ${response.status}）。`);
  let receivedBytes=0,lastReport=-Infinity;
  let stream=response.body.pipeThrough(new TransformStream({
    transform(chunk,controller){
      receivedBytes+=chunk.byteLength;
      const now=performance.now();
      if(now-lastReport>=500){onProgress({phase:'download',receivedBytes});lastReport=now;}
      controller.enqueue(chunk);
    },
    flush(){onProgress({phase:'initialize',receivedBytes});},
  }));
  if(compressed)stream=stream.pipeThrough(new DecompressionStream('gzip'));
  const wasmResponse=new Response(stream,{headers:{'Content-Type':'application/wasm'}});
  const module=typeof WebAssembly.compileStreaming==='function' ? await WebAssembly.compileStreaming(wasmResponse) :
    await WebAssembly.compile(await wasmResponse.arrayBuffer());
  return initOpenCascade({instantiateWasm(imports,receive){
    const instance=new WebAssembly.Instance(module,imports);
    receive(instance,module);
    return instance.exports;
  }});
}
