// Ordinary committed rebuilds (fillet, chamfer, shell, boolean, loft …) get a
// terminating deadline. The soft reminder at localTimeoutMs stays; the hard
// deadline terminates the Worker, rejects with KERNEL_TIMEOUT/not_committed and
// rebuild() restores the last committed document. Rounding postconditions
// (validateRoundingResult) are untouched: a timed-out candidate never commits.
export const REBUILD_HARD_TIMEOUT = Object.freeze({ minimumMs: 180000, multiplier: 3, maximumMs: 900000 });

export function rebuildHardTimeoutMs(localTimeoutMs = 60000) {
  const local = Number.isFinite(localTimeoutMs) && localTimeoutMs > 0 ? localTimeoutMs : 60000;
  return Math.min(REBUILD_HARD_TIMEOUT.maximumMs, Math.max(REBUILD_HARD_TIMEOUT.minimumMs, local * REBUILD_HARD_TIMEOUT.multiplier, local));
}

// Timer plan for one kernel request: soft reminder (never terminates) and an
// optional hard stop that is never extended by progress messages.
export function kernelRequestTimers(type, { localTimeoutMs = 60000, hardTimeoutMs } = {}) {
  if (type === 'ready') return { softMs: null, startMs: 45000, hardMs: null };
  const hardMs = Number.isFinite(hardTimeoutMs) && hardTimeoutMs > 0 ? hardTimeoutMs : null;
  return { softMs: hardMs !== null && hardMs <= localTimeoutMs ? null : localTimeoutMs, startMs: null, hardMs };
}

// Byte progress can reset startup inactivity. The startup and execution caps
// remain fixed even if the worker keeps reporting progress.
export function createKernelRequestClock(type,{now=Date.now,schedule=setTimeout,cancel=clearTimeout,queueTimeoutMs=180000,startupBudgetMs=150000,onSoft=()=>{},onStop=()=>{},...options}={}){
  const plan=kernelRequestTimers(type,options),enqueuedAt=now(),timers=new Set();let startedAt=null,finished=false;
  let phase='worker-start',receivedBytes=0;
  const add=(ms,fn)=>{if(ms!==null&&ms>0){const id=schedule(()=>{timers.delete(id);if(!finished)fn();},ms);timers.add(id);return id;}return null;};
  const finish=()=>{finished=true;for(const id of timers)cancel(id);timers.clear();};
  const stop=(reason,timeoutMs)=>{finish();onStop({reason,timeoutMs,queueMs:(startedAt??now())-enqueuedAt,executionMs:startedAt===null?0:now()-startedAt,
    ...(reason==='startup'?{phase,receivedBytes}:{})});};
  const armIdle=()=>add(plan.startMs??queueTimeoutMs,()=>stop(type==='ready'?'startup':'queue',plan.startMs??queueTimeoutMs));
  let queueTimer=armIdle();
  if(type==='ready')add(startupBudgetMs,()=>stop('startup',startupBudgetMs));
  return {finish,startupProgress(progress){
    if(type!=='ready'||finished||phase==='initialize')return;
    if(progress.phase==='download'&&progress.receivedBytes===0&&phase==='worker-start'){
      phase='download';return;
    }
    if(progress.phase==='download'&&Number.isFinite(progress.receivedBytes)&&progress.receivedBytes>receivedBytes){
      phase='download';receivedBytes=progress.receivedBytes;
    }else if(progress.phase==='initialize'){
      phase='initialize';receivedBytes=Math.max(receivedBytes,progress.receivedBytes||0);
    }else return;
    cancel(queueTimer);timers.delete(queueTimer);queueTimer=armIdle();
  },get state(){return {enqueuedAt,startedAt,queueMs:(startedAt??now())-enqueuedAt,executionMs:startedAt===null?0:now()-startedAt};},started(){
    if(startedAt!==null||finished)return;startedAt=now();
    if(type==='ready')return;cancel(queueTimer);timers.delete(queueTimer);
    add(plan.softMs,()=>onSoft(plan.softMs));add(plan.hardMs,()=>stop('execution',plan.hardMs));
  }};
}
