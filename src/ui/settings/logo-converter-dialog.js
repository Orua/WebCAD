import {humanError} from '../../error-recovery.js';
import {getServicesConfig,saveServicesConfig,clearServicesCredential,defaultServicesConfig} from '../../services/settings.js';
import {createServicesClient} from '../../services/client.js';
export function showLogoConverterSettings({openDialog,element,button,closeDialog}){
 const dialog=openDialog('标志文件转换'),saved=getServicesConfig(),defaults=defaultServicesConfig(),status=element('p',{class:'property-footnote',role:'status'});
 const field=(label,input)=>{const row=element('label',{class:'form-field'},label);row.append(input);return row;};
 const addressValue=value=>{try{const parsed=new URL(value,globalThis.location?.href);return parsed.origin===globalThis.location?.origin?parsed.pathname+parsed.search:parsed.href;}catch{return value||'';}};
 const url=element('input',{type:'text',inputmode:'url',placeholder:'/cadservices/api.ashx','aria-label':'文件转换地址'});url.value=addressValue(saved.url||defaults.url);
 const address=field('文件转换地址',url),help=button('',()=>{},'secondary services-help');
 const addressRow=element('div');addressRow.style.cssText='display:flex;gap:6px;align-items:center';url.style.cssText='flex:1;min-width:0';help.style.cssText='flex:none;width:28px;min-width:28px;min-height:28px;padding:4px;border:0;background:transparent';
 help.title='填写地址即启用。相对路径自动使用本站连接；跨域地址在高级设置填写转换凭据。留空并保存可停用。验证仅检查连接、授权和协议，仅用于标志文件识别。';help.setAttribute('aria-label','标志文件转换说明');
 const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('width','18');icon.setAttribute('height','18');icon.setAttribute('fill','none');icon.setAttribute('stroke','currentColor');icon.setAttribute('stroke-width','1.6');icon.setAttribute('aria-hidden','true');icon.innerHTML='<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 .5c0 2-2.5 2-2.5 4M12 16v1"/>';help.append(icon);addressRow.append(url,help);address.append(addressRow);dialog.append(address);
 status.hidden=true;
 const advanced=element('details');advanced.append(element('summary',{},'高级设置'));
 const custom=element('div'),secret=element('input',{type:'password',autocomplete:'new-password','aria-label':'文件转换凭据'});
 secret.title='仅用于跨域文件转换。留空保留当前标签页已有授权。';custom.append(field('转换凭据',secret));advanced.append(custom);
 const clear=button('清除自定义授权',()=>{clearServicesCredential();secret.value='';status.textContent='已清除本标签页的自定义授权。';},'secondary');advanced.append(clear);
 const sameOrigin=()=>{try{return new URL(url.value.trim(),globalThis.location?.href).origin===globalThis.location?.origin;}catch{return false;}};
 const refresh=()=>{custom.hidden=clear.hidden=sameOrigin();status.hidden=true;};url.addEventListener('input',refresh);refresh();
 const save=button('验证并保存',async()=>{
  save.disabled=true;status.hidden=false;status.style.color='';status.textContent='正在连接…';
  for(const input of [url,secret])input.disabled=true;
  try{
   const config={enabled:!!url.value.trim(),url:url.value.trim(),authMode:sameOrigin()?'siteSession':'bearer'};
   const connection=config.enabled?await createServicesClient({config,credential:sameOrigin()?undefined:secret.value||undefined}).handshake():null;
   if(!dialog.isConnected)return;
   saveServicesConfig({...config,...(!sameOrigin()&&secret.value?{credential:secret.value}:{})});secret.value='';
   if(connection){const check=icon.cloneNode();check.innerHTML='<circle cx="12" cy="12" r="9"/><path d="m7.5 12 3 3 6-6"/>';status.replaceChildren(check,document.createTextNode('连接成功'));status.style.cssText='color:#187341;display:flex;align-items:center;gap:6px';status.title=`设置已保存 · ${connection.elapsedMs} ms`;}else status.textContent='已停用';
  }catch(error){status.textContent='设置未保存。'+(error.httpStatus===401?(sameOrigin()?'本站文件转换未通过授权检查。':'请检查高级设置中的转换凭据。'):error.code==='SERVICES_CONNECTION_UNKNOWN'?'连接未在 5 秒内返回，请检查地址或服务。':humanError(error));}finally{save.disabled=false;for(const input of [url,secret])input.disabled=false;}
 },'primary');
 dialog.append(advanced,status,save,button('关闭',closeDialog,'secondary'));
}
