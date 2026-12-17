// Offline operator helper only. Never imported by the Worker or a deploy job.
import {auditSyncMigration} from "./garage-sync-migration-audit.mjs";
import {previewOrigin,productionOrigin} from "./garage-environment.mjs";

export async function rehearseRelease({source,destination,owner,expectedRevision,deviceChecks}={}){
 const blocked=code=>({status:"blocked",code});
 if(!/^[a-f0-9]{64}$/.test(owner||"")||!source?.list||!Array.isArray(deviceChecks))return blocked("missing-device-evidence");
 const prefix="devices/v1/"+owner+"/";
 async function roster(){
  const result=await source.list({prefix,limit:1000});
  if(result.truncated||!result.objects.length)return null;
  return result.objects.map(row=>row.key.slice(prefix.length)).sort();
 }
 const ids=await roster();
 if(!ids||ids.length!==deviceChecks.length||JSON.stringify(ids)!==JSON.stringify(deviceChecks.map(d=>d?.id).sort()))
  return blocked("incomplete-device-evidence");
 const key="sync-revisions/v1/"+owner+"/head.json";
 const head=await source.get(key);
 if(!head?.etag)return blocked("missing-source-head");
 const baseline=JSON.parse(await head.text()).source?.snapshotId;
 const result=await auditSyncMigration({source,destination,owner,expectedRevision,deviceChecks,sourceOrigin:previewOrigin,destinationOrigin:productionOrigin});
 if(result.status!=="server-copy-verified")return result;
 if(head.etag!==(await source.get(key))?.etag||JSON.stringify(ids)!==JSON.stringify(await roster()))
  return blocked("source-changed");
 return {...result,baseline};
}

// Returns an in-memory candidate. The checked-in production config stays disabled.
export function productionCandidate(config,audit){
 if(config.name!=="claude-manual"||config.main!=="worker.js"||config.r2_buckets.length!==1||
    config.r2_buckets[0].binding!=="MANUALS"||config.r2_buckets[0].bucket_name!=="motornote-manual-site"||
    audit?.status!=="server-copy-verified"||!Number.isSafeInteger(audit.revision)||audit.revision<1||
    audit.receipts!==audit.revision||!Number.isSafeInteger(audit.requiredDestinationObjects)||audit.requiredDestinationObjects<1||
    audit.verifiedDestinationObjects!==audit.requiredDestinationObjects||!/^[a-f0-9]{64}$/.test(audit.baseline||""))
  throw Error("Verified production copy required");
 return {...config,preview_urls:false,
  r2_buckets:[...config.r2_buckets,{binding:"GARAGE_PRODUCTION_BACKUPS",bucket_name:"motornote-backups"}],
  vars:{...config.vars,GARAGE_RELEASE:"production",GARAGE_MIN_REVISION:String(audit.revision),GARAGE_BASELINE_SHA256:audit.baseline,
   GARAGE_SYNC_STAGING:"enabled",GARAGE_SYNC_REVISIONS:"enabled",GARAGE_SYNC_ATTACHMENTS:"enabled"}};
}
