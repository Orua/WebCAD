import {readLocalSettings} from '../../local-settings.js';

export function showLocalCalculation({openDialog,element,button,closeDialog}){
 const dialog=openDialog('本地计算设置');
 const field=element('label',{class:'form-field'},'等待提醒（秒）');
 const seconds=element('input',{type:'number',min:1,max:600,step:1,'aria-label':'等待提醒（秒）'});
 seconds.value=readLocalSettings().localTimeoutMs/1000;
 field.append(seconds);
 const feedback=element('p',{class:'property-footnote',role:'status'});
 const save=button('保存',async()=>{
   if(!seconds.value||!seconds.checkValidity()){feedback.textContent='请输入 1 至 600 之间的整数。';seconds.focus();return;}
   const api=window.webcad.api;
   try{
     const result=await api.setLocalCalculation({context:api.createRequestContext(),localTimeoutMs:seconds.valueAsNumber*1000});
     if(result.status!=='applied')throw new Error(result.error?.message??'设置未保存');
     closeDialog();
   }catch(error){feedback.textContent=error.message;}
 },'primary');
 const footer=element('div',{class:'dialog-footer'});
 footer.append(button('取消',closeDialog,'secondary'),save);
 dialog.append(field,element('p',{class:'property-footnote'},'超过设定时间后提醒你。计算会继续，也可以停止并恢复上次提交的工程。'),feedback,footer);
}
