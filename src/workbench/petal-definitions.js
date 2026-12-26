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

function example(definitionId,title,fields,body) {
  const source = `defineWorkbench({
  apiVersion: 1, title: ${JSON.stringify(title)},
  fields() { return ${JSON.stringify(fields,null,2)}; },
  build(values, cad) {
${geometry}${body}
  }
});`;
  return {definitionId,title,fields,source,version:'1',apiVersion:1};
}

export const pairDefinition = example('example.petal-pair','双瓣接谷',[
  {type:'enum',key:'stage',label:'构造阶段',default:'分开看',options:['单瓣 A','单瓣 B','分开看','原位干拼','接一道谷']},
  curl('A'),curl('B'),
  {type:'enum',key:'continuity',label:'接续方式',default:'G2',options:['G2','G1']},
],`
    const {stage='分开看',curlA=0,curlB=0,continuity='G2'}=values;
    const baseZ=-.18;
    if (stage==='接一道谷') {
      const shape=cad.makeBridgedSolid({grids:[grid(A,curlA),grid(B,curlB)],baseZ,
        joins:[{before:.04,after:.04,tension:.72,continuity}]});
      cad.output({shape,key:'pair',name:'A + B · 径向瓣谷',color:'#edb37d',parameterPath:'continuity'});
      return;
    }
    function display(key,p,lift,offset,color) {
      const part=cad.makeFlatBackSolid({points:grid(p,lift),baseZ});
      const shape=stage==='分开看'?cad.translate(part,[offset*cos(PI/5),offset*sin(PI/5),0]):part;
      cad.output({shape,key,color,name:'花瓣 '+key,parameterPath:'curl'+key});
    }
    if(stage!=='单瓣 B') display('A',A,curlA,1.5,'#efa875');
    if(stage!=='单瓣 A') display('B',B,curlB,-1.5,'#7fc6c3');`);
