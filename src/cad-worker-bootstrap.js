let runtime;

self.onmessage=event=>{
  const {requestId}=event.data;
  if(!runtime){
    self.postMessage({requestId,kind:'startup',progress:{phase:'worker-module',receivedBytes:0}});
    runtime=import('./cad-worker.js');
  }
  void runtime.then(
    worker=>worker.handleKernelRequest(event),
    error=>self.postMessage({requestId,ok:false,code:'KERNEL_START_FAILED',error:error.message||'建模内核程序加载失败。'}),
  );
};
