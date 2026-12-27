import {getServicesConfig,saveServicesConfig} from './services/settings.js';
export function getLogoConverterConfig(){
 const {url,enabled,configured,hasCredential}=getServicesConfig();
 return {url,enabled,configured,hasKey:hasCredential};
}
export function setLogoConverterConfig({url,key}){
 saveServicesConfig({url,enabled:!!url,...(key?{credential:key}:{})});
 return getLogoConverterConfig();
}
