import {once} from 'node:events';
import {createKernel} from '../../tests/freeform-exchange.mjs';
import {exercise} from './geometry.mjs';
const [workerData]=await once(process,'message');
const kernel=await createKernel();
try{
  for(const c of workerData){
    const trace={};
    try{
      await exercise(kernel.oc,c,trace);
      process.send({rss:process.memoryUsage.rss()});
    }catch(error){
      const failure={...trace,error:error.message||String(error),code:error.code,stack:error.stack,rss:process.memoryUsage.rss()};
      // Remove the trailing rigid operation only if the same check still fails.
      if(c.output!=='single'){
        const shorter={...c,output:'single'},trial={};
        try{await exercise(kernel.oc,shorter,trial);}
        catch(other){
          if(trial.stage===trace.stage&&other.code===error.code&&
            String(other.message).split(' actual=')[0]===String(error.message).split(' actual=')[0])
            failure.reduced={case:shorter,input:trial.input};
        }
      }
      process.send(failure);
      break;
    }
  }
}finally{kernel.dispose();}
