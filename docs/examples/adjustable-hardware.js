// Dimensions are in mm. Examples are independent design inputs.
const world = {version:1,frame:{kind:'world'},sourceAnchor:{kind:'model-origin'}};
const ref = id => ({$ref:`${id}.createdBodyIds.0`});
const add = (id,op,params,refs=[]) => ({id,method:'add',args:{op,params,refs:refs.map(ref),...(op==='union'?{}:{placement:world})}});
const downward = (depth,radius) => ({axis:'Z',direction:-1,depth,radius});
const bore = (id,source,x,y,z,radius,depth) =>
  add(id,'hole',{...downward(depth,radius),x,y,z},[source]);
const connected = (id,a,b) => add(id,'union',{requireConnected:true},[a,b]);

function requireGeometry(valid, field, message) {
  if (!valid) throw Object.assign(new Error(message),{code:'PARAM_SCHEMA_INVALID',path:`params.${field}`});
}

function placedTemplate(id,params,width,depth) {
  const step=add(id,'quickModel',params);
  step.args.placement={...world,frame:{kind:'snapshot',origin:[width/2,depth/2,0],quaternion:[0,0,0,1]}};
  return step;
}

export const adjustableHardware = {
  'four-hole-plate': {
    title:'四孔板', signals:[/板/, /四孔|四个.*孔|4个.*孔|4孔|四角.*各.*孔/, /角|边距/],
    example:'矩形板的四角各钻一个通孔，按边距定位',
    params:{width:50,depth:30,height:5,holeDiameter:4,margin:5},
    checks:'板宽、板深、板厚，四孔各自的孔心、孔径、Z 轴向和贯通。',
    exclude:'异形板、单边孔列、盲孔。',
    build({width,depth,height,holeDiameter,margin}) {
      requireGeometry(margin>holeDiameter/2 && Math.min(width,depth)>2*margin+holeDiameter,'margin','孔须完整落在板内并相互分离');
      return [placedTemplate('plate',{kind:'fourHolePlate',width,depth,thickness:height,
        cornerRadius:0,holeDiameter,insetX:margin,insetY:margin},width,depth)];
    },
  },
  'counterbored-bushing': {
    title:'沉孔衬套', signals:[/套|轴套|衬套/, /沉孔|台阶孔|扩孔/],
    example:'轴套做中心通孔，然后从上端扩出平底沉孔',
    params:{outerDiameter:24,height:16,boreDiameter:10,counterboreDiameter:16,counterboreDepth:4},
    checks:'外径与高度，中心通孔径及贯通，顶部同轴沉孔径与台肩深度。',
    exclude:'锥形埋头孔；沉孔深度是从顶面量到台肩的长度。',
    build({outerDiameter,height,boreDiameter,counterboreDiameter,counterboreDepth}) {
      requireGeometry(boreDiameter<counterboreDiameter && counterboreDiameter<outerDiameter,'counterboreDiameter','沉孔径须介于通孔径和外径之间');
      requireGeometry(counterboreDepth<height,'counterboreDepth','沉孔不得贯穿全高');
      return [add('blank','cylinder',{radius:outerDiameter/2,height}),
        bore('bore','blank',0,0,height+1,boreDiameter/2,height+2),
        bore('counterbore','bore',0,0,height,counterboreDiameter/2,counterboreDepth)];
    },
  },
  'bolt-circle-flange': {
    title:'圆法兰', signals:[/法兰|圆盘/, /节圆|分度圆|PCD|均布/i, /孔/],
    example:'圆法兰带中心通孔，节圆上均布螺栓通孔',
    params:{outerDiameter:50,height:6,boreDiameter:16,pcd:36,count:6,holeDiameter:4},
    checks:'外径、厚度、中心通孔及各安装通孔，节圆直径、首孔 +X 和等分角。',
    exclude:'方形法兰、非均布孔、带颈法兰。',
    build({outerDiameter,height,boreDiameter,pcd,count,holeDiameter}) {
      requireGeometry(Number.isInteger(count)&&count>=2&&count<=64,'count','孔数须为 2–64 的整数');
      requireGeometry(pcd+holeDiameter<outerDiameter && pcd-holeDiameter>boreDiameter &&
        pcd*Math.sin(Math.PI/count)>holeDiameter,'pcd','节圆孔须避开外边、中心孔和相邻孔');
      const points = Array.from({length:count},(_,i)=>{
        const a=2*Math.PI*i/count;
        return [pcd/2*Math.cos(a),pcd/2*Math.sin(a),height+1];
      });
      return [add('blank','cylinder',{radius:outerDiameter/2,height}),
        bore('bore','blank',0,0,height+1,boreDiameter/2,height+2),
        add('boltHoles','multiHole',{...downward(height+2,holeDiameter/2),points},['bore'])];
    },
  },
  'round-corner-slot-tag': {
    title:'圆角槽牌', signals:[/牌|板/, /圆角/, /长圆|腰形|胶囊|圆端/, /槽|孔/],
    example:'四角倒圆的铭牌，中间开水平长圆贯穿槽',
    params:{width:42,depth:26,height:3,cornerRadius:5,slotLength:18,slotWidth:6},
    checks:'外形、四角圆弧半径、水平中心槽的总长、槽端半径、通透及周边材料。',
    exclude:'盲槽、竖直槽、矩形端槽。',
    build({width,depth,height,cornerRadius,slotLength,slotWidth}) {
      requireGeometry(cornerRadius<Math.min(width,depth)/2,'cornerRadius','圆角半径必须小于短边的一半');
      requireGeometry(slotLength>slotWidth && slotWidth<depth && slotLength<width,'slotLength','长圆槽的总长须大于槽宽且槽须完全位于牌内');
      return [placedTemplate('badge',{kind:'rectBadge',length:width,width:depth,thickness:height,cornerRadius,frontChamfer:0,backChamfer:0},width,depth),
        add('opening','slot',{length:slotLength,width:slotWidth,x:width/2,y:depth/2,z:height+1,
          axis:'Z',direction:-1,depth:height+2,angle:0},['badge'])];
    },
  },
  'drain-box': {
    title:'排水盒', signals:[/盒|方盆/, /排水|泄水|漏水|底.*孔/],
    example:'矩形开口盒，等厚侧壁，底部中央钻排水通孔',
    params:{width:60,depth:40,height:18,wall:2,bottom:3,holeDiameter:6},
    checks:'盒口敞开、四壁和底厚，中央排水孔心、孔径、Z 轴向及从腔体贯通。',
    exclude:'顶盖、侧排水口、侧壁拔模或厚度不一致。',
    build({width,depth,height,wall,bottom,holeDiameter}) {
      requireGeometry(bottom<height,'bottom','底厚须小于盒高');
      requireGeometry(2*wall+holeDiameter<Math.min(width,depth),'wall','内腔和排水孔须避开侧壁');
      return [add('blank','box',{width,depth,height}),
        add('cavity','multiPocket',{axis:'Z',direction:-1,depth:height-bottom,
          pockets:[{x:width/2,y:depth/2,z:height,width:width-2*wall,height:depth-2*wall,cornerRadius:0}]},['blank']),
        bore('drain','cavity',width/2,depth/2,bottom+1,holeDiameter/2,bottom+2)];
    },
  },
  'straight-chord-d-buckle': {
    title:'直弦 D 扣', signals:[/D\s*[扣形]|半圆/i,/直弦|直杆|直边|直线|直底/,/圆线|线径|圆截面/],
    example:'上半圆下直弦的圆线 D 扣，接受接头直接相交',
    params:{radius:12,chord:24,wireDiameter:3},
    checks:'直段与弧段避开接头至少 8 个截面，量线径、检查内外材料及中心开口，输出一个闭合实体。',
    exclude:'底边带弧度应另看 template.dBuckle。相切过渡须另定转接几何。',
    build({radius,chord,wireDiameter}) {
      requireGeometry(Math.abs(chord-2*radius)<=1e-9,'chord','直弦长度须等于半圆直径');
      requireGeometry(wireDiameter<radius,'wireDiameter','截面过大，会压缩扣内开口');
      return [add('crown','curveSweep',{pathType:'arc',points:[[radius,0,0],[0,radius,0],[-radius,0,0]],radius:wireDiameter/2}),
        add('bar','sweep',{profile:'circle',points:[[-chord/2,0,0],[chord/2,0,0]],radius:wireDiameter/2}),
        connected('joined','crown','bar')];
    },
  },
  'variable-wire-ring': {
    title:'闭合变径环', signals:[/环|圈/, /闭合|无缝|整圈/, /变径|渐粗|渐细|粗细变化|线径.*变/],
    example:'整圈闭合的圆线环，从 +X 最细对称渐粗到 −X 最粗',
    params:{radius:10,minDiameter:2,maxDiameter:4},
    checks:'至少 32 站（基准 128 站）各 4 向，直径误差 ≤0.02 mm，检查粗细方向、两个接头、单闭合实体与开口。',
    exclude:'恒径用 template.ring；禁止用 segments 加 widthLaw，或向 sections 传 closed:true。',
    build({radius,minDiameter,maxDiameter}) {
      requireGeometry(minDiameter<maxDiameter && maxDiameter<2*radius,'maxDiameter','最大线径须大于最小线径并小于中心线直径');
      const half = offset => Array.from({length:17},(_,i)=>{
        const angle = (offset+i)*Math.PI/16;
        const cos = Math.cos(angle);
        const sin = i===0||i===16 ? 0 : Math.sin(angle);
        const diameter = (minDiameter+maxDiameter-(maxDiameter-minDiameter)*cos)/2;
        return {centerMm:[radius*cos,radius*sin,0],normal:[-sin,cos,0],widthDirection:[cos,sin,0],
          widthMm:diameter,depthMm:diameter,profile:{kind:'ellipse'}};
      });
      return [add('upper','curveSweep',{pathType:'sections',stations:half(0),autoAlign:false,loftDegree:5}),
        add('lower','curveSweep',{pathType:'sections',stations:half(16),autoAlign:false,loftDegree:5}),
        connected('ring','upper','lower')];
    },
  },
};

export function planAdjustableHardware(id, params={}) {
  const recipe = Object.hasOwn(adjustableHardware,id) ? adjustableHardware[id] : null;
  if (!recipe) throw new RangeError(`Unknown recipe: ${id}`);
  for (const name of Object.keys(params)) requireGeometry(Object.hasOwn(recipe.params,name),name,'未知尺寸');
  for (const name of Object.keys(recipe.params)) requireGeometry(Number.isFinite(params[name]) && params[name]>0,name,'须明确给出正数尺寸或数量');
  const steps = recipe.build(params);
  steps.push({id:'measure',method:'measure',args:{bodyId:ref(steps.at(-1).id)}});
  return {steps,checks:recipe.checks};
}

export async function runAdjustableHardware(api,id,params) {
  const {steps,checks} = planAdjustableHardware(id,params);
  const session = api.connect();
  if (!session.canExecute) return {status:'blocked',blockers:session.blockers};
  const receipt = await api.run({context:session.requestContext,idempotencyKey:crypto.randomUUID(),steps});
  return {status:receipt.status,receipt,checks,
    next:receipt.status==='completed'?'复核精确几何及 STEP。':'先核对原回执与当前修订，只处理确知未提交的工序。'};
}
