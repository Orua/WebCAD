// Live, optional inspection details. Never add these arrays to automatic
// document snapshots. The reader owns a copy and cannot modify the UI.
export function createInspectionFeedback(changed){
  let current=null;
  function publish(owner,context,value){
    if(!value){
      if(current?.owner!==owner)return;
      current=null;
    }else current={owner,context,value};
    changed();
  }
  function read(context){
    if(!current||!['sessionId','documentId','documentInstanceId','revision'].every(key=>current.context[key]===context[key]))return null;
    return structuredClone(current.value);
  }
  return {publish,read};
}
