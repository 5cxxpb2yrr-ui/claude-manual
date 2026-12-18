// Foreground-only scheduling. The caller owns the explicit device opt-in,
// editor-idle predicate and cross-tab lock. Never decide conflicts automatically.
export function createAutoSyncScheduler({run,eligible,now=()=>Date.now(),interval=30000,maxBackoff=300000}={}){
 if(typeof run!=="function"||typeof eligible!=="function")throw Error("Automatic synchronization configuration missing.");
 let running=false,paused=false,failures=0,nextAt=0;
 const resume=()=>{paused=false;failures=0;nextAt=0;};
 async function tick({wake=false}={}){
  if(running||paused||!eligible()||(!wake&&now()<nextAt))return {status:"deferred"};
  running=true;
  try{
   const result=await run(),status=result?.status;
   if(["review-required","baseline-required","reload-required","authorization-required"].includes(status)){paused=true;return result;}
   if(status==="busy"||status==="deferred"){nextAt=now()+interval;return result;}
   if(!["synchronized","more-work"].includes(status))throw Error(result?.message||"Synchronization temporarily unavailable.");
   failures=0;nextAt=now()+interval;return result;
  }catch(e){
   failures++;nextAt=now()+Math.min(maxBackoff,interval*2**Math.min(failures-1,10));
   return {status:"retry",message:e.message||"Synchronization temporarily unavailable.",nextAt};
  }finally{running=false;}
 }
 return {tick,resume,status:()=>({running,paused,failures,nextAt})};
}
