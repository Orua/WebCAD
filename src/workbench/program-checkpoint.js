// Retain a single verified prefix as private BRep text in this Worker.
// A suffix may depend on the checkpoint but never on earlier hidden
// intermediate shapes. Every placement and clearance test is run again.
const expensive=new Set(['repairTrimParameters','matchPeriodicBoundary','replaceFaceRegion',
  'replaceCutWindow','filletLaw','clipFlatBack','union','cut','intersect']);
const suffix=new Set(['place','checkClearance','cylinder','box']);
const byteLimit=12*1024*1024;

export function workbenchCheckpoint(nodes,refs,context){
  if(!context||nodes.length<2)return null;
  let cut=nodes.length-1;
  while(cut>=0&&suffix.has(nodes[cut].op))cut--;
  if(cut<0||cut===nodes.length-1||!expensive.has(nodes[cut].op)||
     nodes.slice(cut+1).some(n=>n.inputs.some(i=>i<cut)))return null;
  const {snapshots,featureId,store}=context;
  if(snapshots.length!==refs.length||snapshots.some(x=>typeof x!=='string')||
     snapshots.reduce((sum,s)=>sum+s.length,0)>byteLimit)return null;
  const key=JSON.stringify([featureId,refs,nodes.slice(0,cut+1)]);
  const previous=store.entry;
  const hit=previous?.key===key&&snapshots.every((text,i)=>text===previous.snapshots[i]);
  let pending;
  return {
    cut,
    read(){return hit?{brep:previous.brep,checks:structuredClone(previous.checks)}:null;},
    stage(shape,checks){
      if(hit)return;
      const brep=shape.serialize();
      if(brep.length<=byteLimit&&JSON.stringify(checks).length<=128*1024)
        pending={key,snapshots:[...snapshots],brep,checks:structuredClone(checks)};
    },
    commit(){if(pending)store.entry=pending;},
  };
}
