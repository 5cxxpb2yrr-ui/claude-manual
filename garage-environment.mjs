export const previewOrigin="https://motornote-preview.phillipstg.workers.dev";
export const productionOrigin="https://claude-manual.phillipstg.workers.dev";

export function garageEnvironment(url,env){
 if(url.origin===previewOrigin&&!env.GARAGE_PRODUCTION_BACKUPS&&!env.GARAGE_RELEASE)return "preview";
 if(url.origin===productionOrigin&&env.GARAGE_RELEASE==="production"&&env.GARAGE_PRODUCTION_BACKUPS&&
    ["GARAGE_SYNC_STAGING","GARAGE_SYNC_REVISIONS","GARAGE_SYNC_ATTACHMENTS"].every(k=>env[k]==="enabled"))return "production";
 return null;
}

// Production accepts only an already migrated owner. Never initialize a new
// baseline from the empty browser storage of a different origin.
export async function productionRevisionReceipt(bucket,user,env){
 const floor=Number(env.GARAGE_MIN_REVISION);
 if(!Number.isSafeInteger(floor)||floor<1||!/^[a-f0-9]{64}$/.test(env.GARAGE_BASELINE_SHA256||""))return null;
 try{
  const object=await bucket.get("sync-revisions/v1/"+user+"/head.json");
  if(!object)return null;
  const head=JSON.parse(await object.text()),revision=head.current?.revision;
  const valid=head.version===1&&head.source?.snapshotId===env.GARAGE_BASELINE_SHA256&&
   Number.isSafeInteger(revision)&&revision>=floor&&Array.isArray(head.history)&&head.history.length===revision&&
   head.history.every((entry,i)=>entry.revision===i+1)&&Array.isArray(head.current.tombstones)&&
   Array.isArray(head.current.applied)&&head.current.applied.length===revision;
  return valid?{snapshotId:head.source.snapshotId,revision}:null;
 }catch{return null;}
}

export async function productionReady(bucket,user,env){
 return !!await productionRevisionReceipt(bucket,user,env);
}
