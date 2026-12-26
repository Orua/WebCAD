// Portable examples run through the same sandbox as user definitions.
// Keep the fields in one place for version comparison and the script itself.
const geometry = `    const {PI, sin, cos, exp} = Math;
    const bell = (x,c,w) => exp(-(((x-c)/w)**2));
    const ease = t => t*t*t*(10+t*(6*t-15));
    // Angles are in degrees, positions in millimeters.
    const A = {a:53,b:126,l:7.82,r:7.36,reach:15.60,drift:.032,waist:.64,bend:.103,
      notch:1.13,tip:.474,rise:2.37,twist:1.07,phase:0,turn:1};
    const B = {a:126,b:192,l:7.36,r:8.04,reach:14.65,drift:-.044,waist:.74,bend:.125,
      notch:.54,tip:.576,rise:1.67,twist:.79,phase:.86,turn:.24};
    function section(p, t, v, lift) {
      const w = sin(PI*t)**2, f = sin(PI*(t+p.drift*w))**2;
      const side = p.l + (p.r-p.l)*ease(t);
      const end = side + (p.reach-side)*f*(1+p.waist*(1-f))
        + w*(.19*sin(4*PI*t+p.phase)-p.notch*bell(t,p.tip,.081));
      const s = v + .6*v**4*(1-v);
      const radius = 2.58+(end-2.58)*s;
      const angle = (p.a+(p.b-p.a)*(t-.19*sin(2*PI*t)/(2*PI)+w*(p.bend*s-.122*(1-s))))*PI/180;
      const lip = bell(t,.208+.092*s+.019*sin(2.5*p.phase),.128);
      const hollow = bell(t,.54-.057*s,.133);
      const mask = 1-exp(-7.5*w);
      const cross = p.rise+p.twist*(2.47*lip-1.32*hollow)+.62*bell(t,.763+.045*s,.115)
        +.34*s*sin(3*PI*t+p.phase);
      const spine = s*sin(PI*s)**2*(.45*w*bell(t,.36,.14)+.52*mask*bell(t,.46+.116*s,.063));
      const roll = .668+mask*(-.16*p.turn*sin(2*PI*t)+.085*sin(4*PI*t+2*p.phase));
      const z = (2.71 + ease(s)*(mask*cross-1.28) + spine)*(1-roll*v**5)*(1-v**18)
        + lift*mask*lip*bell(v,.78,.20)*(1-v**12);
      return [radius*cos(angle),radius*sin(angle),z];
    }
    // U across the sector, V from root to tip.
    const grid = (p,lift) => Array.from({length:19},(_,i)=>
      Array.from({length:13},(_,j)=>section(p,i/18,j/12,lift)));
`;

const curl = key => ({type:'number',key:'curl'+key,label:key+' 卷边增量 (mm)',
  min:-.4,max:.6,step:.05,default:0});

function example(definitionId,title,fields,body,version='1') {
  const source = `defineWorkbench({
  apiVersion: 1, title: ${JSON.stringify(title)},
  fields() { return ${JSON.stringify(fields,null,2)}; },
  build(values, cad) {
${geometry}${body}
  }
});`;
  return {definitionId,title,fields,source,version,apiVersion:1};
}

const pair = version => example('example.petal-pair','双瓣接谷',[
  {type:'enum',key:'stage',label:'构造阶段',default:'分开看',options:['单瓣 A','单瓣 B','分开看','原位干拼','接一道谷']},
  curl('A'),curl('B'),
  {type:'enum',key:'continuity',label:'接续方式',default:'G2',options:['G2','G1','G2 保留中段']},
],`
    const {stage='分开看',curlA=0,curlB=0,continuity='G2'}=values;
    const baseZ=-.18;
    if (stage==='接一道谷') {
      const shape=cad.makeBridgedSolid({grids:[grid(A,curlA),grid(B,curlB)],baseZ,
        joins:[{before:.04,after:.04,tension:.72,${version==='2'?'':' sections:{angleDeg:A.b,offsetsMm:[3.5,5,6.5]},'}
          ...(continuity==='G2 保留中段'?{continuity:'G2',preserveCenter:true}:{continuity})}]});
      cad.output({shape,key:'pair',name:'A + B · 径向瓣谷',color:'#edb37d',parameterPath:'continuity'});
      return;
    }
    function display(key,p,lift,offset,color) {
      const part=cad.makeFlatBackSolid({points:grid(p,lift),baseZ});
      const shape=stage==='分开看'?cad.translate(part,[offset*cos(PI/5),offset*sin(PI/5),0]):part;
      cad.output({shape,key,color,name:'花瓣 '+key,parameterPath:'curl'+key});
    }
    if(stage!=='单瓣 B') display('A',A,curlA,1.5,'#efa875');
    if(stage!=='单瓣 A') display('B',B,curlB,-1.5,'#7fc6c3');`,version);

const flower = version => example('example.free-flower','自由五瓣花',[
  {type:'enum',key:'stage',label:'构造阶段',default:'五瓣分开',options:['五瓣分开','原位干拼','三瓣试接','五瓣合面','花心与八蕊','整花']},
  {type:'number',key:'span',label:'最大平面跨度 (mm)',default:30,min:25,max:35,step:.1},
  ...(version==='2'?[]:[{type:'enum',key:'continuity',label:'接续方式',default:'G2',options:['G2','G1','G2 保留中段']}]),
  ...['A','B','C','D','E'].map(curl),
  {type:'number',key:'heartHeight',label:'花心高度 (mm)',default:.84,min:.3,max:1.6,step:.02},
  {type:'number',key:'stamenHeight',label:'花蕊基准高度 (mm)',default:.52,min:.2,max:1,step:.02},
],`
    const C = {a:192,b:265,l:8.04,r:6.85,reach:15.72,drift:.028,waist:.48,bend:.068,
      notch:.33,tip:.58,rise:2.02,twist:1.14,phase:1.72,turn:-.31};
    const D = {a:265,b:336,l:6.85,r:8.06,reach:14.85,drift:-.019,waist:.72,bend:.113,
      notch:1.08,tip:.454,rise:2.52,twist:.97,phase:2.58,turn:1};
    const E = {a:336,b:413,l:8.06,r:7.82,reach:15.19,drift:.006,waist:.66,bend:.138,
      notch:.60,tip:.51,rise:1.75,twist:.85,phase:3.44,turn:.71};
    const petals=[A,B,C,D,E],names=['A','B','C','D','E'];
    const colors=['#eab07b','#84bbb6','#e8a097','#a4b4d6','#d2b583'];
    const {stage='五瓣分开',span=30}=values;
    const scale=span/30.09730616083222, baseZ=-.18;
    const grids=petals.map((p,i)=>grid(p,values['curl'+names[i]]??0)
      .map(row=>row.map(([x,y,z],j)=>[x*scale,y*scale,j===0?2.71:z])));
    ${version==='2'?"const joins=petals.map(()=>({before:.04,after:.04,tension:.72,continuity:'G2'}));":`const {continuity='G2'}=values;
    const joins=petals.map(p=>({before:.04,after:.04,tension:.72,
      sections:{angleDeg:p.b,offsetsMm:[3.5,5,6.5].map(x=>x*span/30)},
      ...(continuity==='G2 保留中段'?{continuity:'G2',preserveCenter:true}:{continuity})}));`}
    if(stage==='五瓣分开'||stage==='原位干拼'){
      grids.forEach((points,i)=>{
        const part=cad.makeFlatBackSolid({points,baseZ});
        const angle=(petals[i].a+petals[i].b)*PI/360;
        const shape=stage==='五瓣分开'?cad.translate(part,[3*cos(angle),3*sin(angle),0]):part;
        cad.output({key:names[i],shape,name:'花瓣 '+names[i],color:colors[i],parameterPath:'curl'+names[i]});
      });
      return;
    }
    if(stage==='三瓣试接'){
      const shape=cad.makeBridgedSolid({grids:grids.slice(0,3),joins:joins.slice(0,2),baseZ});
      cad.output({shape,key:'three',name:'三瓣 · 两道谷',color:'#edb37d',parameterPath:'stage'});
      return;
    }
    // The last two rings lie in the seat plane. They fix the rim tangent
    // and let the cap use each exact edge without a cutter or extra wall.
    function crown(x,y,a,b,height){
      const seat=2.71;
      const profile=[[.18,1],[.44,.93],[.67,.72],[.82,.37],[.91,.08],[.96,0],[1,0]];
      const rings=profile.map(([r,h])=>Array.from({length:24},(_,i)=>{
        const t=i*PI/12;
        return [scale*(x+r*a*cos(t)),scale*(y+r*b*sin(t)),seat+height*h];
      }));
      return {center:[scale*x,scale*y,seat+height],rings};
    }
    const {heartHeight=.84,stamenHeight=.52}=values;
    const reliefs=[crown(0,0,.885,.854,heartHeight)];
    for(let i=0;i<8;i++){
      const t=PI*i/4+.13+.02*sin(i*1.7),r=1.63+.045*cos(i*2.7);
      const a=.534+.024*sin(2.15*i);
      reliefs.push(crown(r*cos(t),r*sin(t),a,a*.954,stamenHeight*(1+.09*cos(2.15*i))));
    }
    if(stage==='花心与八蕊'){
      reliefs.forEach((detail,i)=>{
        const shape=cad.makeRadialSolid({...detail,baseZ:2.60});
        cad.output({shape,key:'crown'+i,name:i?'花蕊 '+i:'花心',color:i?'#eeac55':'#ffd57d',
          parameterPath:i?'stamenHeight':'heartHeight'});
      });
      return;
    }
    const complete=stage==='整花';
    const shell=cad.makeBridgedSolid({grids,joins,baseZ,capCenter:[0,0,2.71],
      ...(complete?{capReliefs:reliefs}:{})});
    cad.output({shape:shell,key:'flower',name:complete?'自由五瓣花':'五瓣 · 平背',
      color:'#edb37d',parameterPath:'stage'});`,version);

export const pairDefinition=pair('3');
export const flowerDefinition=flower('3');
export const previousPetalDefinitions=[pair('2'),flower('2')];
