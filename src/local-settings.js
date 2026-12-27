const key='webcad.localCalculation.v1';
export function readLocalSettings(){
  let ms;
  try{ms=Number(globalThis.localStorage?.getItem(key));}catch{}
  return {localTimeoutMs:Number.isInteger(ms)&&ms>=1000&&ms<=600000?ms:60000};
}
export function saveLocalSettings(localTimeoutMs){
  if(!Number.isInteger(localTimeoutMs)||localTimeoutMs<1000||localTimeoutMs>600000)
    throw Object.assign(new Error('请填写 1 到 600 秒。'),{code:'PARAM_RANGE_INVALID'});
  globalThis.localStorage.setItem(key,String(localTimeoutMs));
  return readLocalSettings();
}
