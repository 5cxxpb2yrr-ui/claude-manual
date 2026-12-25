import {createStoredDocumentCodec} from "./garage-sync-document-store.mjs";
// Ordered immutable operation receipts; no local application or queue clearing.
import {readRevision,readRevisionHeadMetadata} from "./garage-sync-persistence.mjs";
const valid=n=>Number.isSafeInteger(n)&&n>=0;
const LIMIT=25,MAX_BYTES=1536*1024;
export async function readDelta(bucket,user,{after,through,limit=LIMIT,documentWire=false}){
 if(!valid(after)||(through!==undefined&&(!valid(through)||through<after))||!valid(limit)||limit<1||limit>LIMIT)return {status:"invalid-cursor"};
 // Empty delta can use metadata atomically written with the current R2 head.
 // Never use it to acknowledge a receipt or serve a nonempty history page.
 const metadata=await readRevisionHeadMetadata(bucket,user);
 if(metadata&&after===metadata.revision&&(through===undefined||through===after))
  return {status:"delta",sourceSnapshotId:metadata.sourceSnapshotId,after,through:after,serverRevision:after,next:after,hasMore:false,entries:[],...(documentWire?{documentWire:1}:{})};
 const saved=await readRevision(bucket,user,{compact:true});
 if(!saved)return {status:"baseline-required"};
 const current=saved.current.revision,target=through??current;
 if(after>current||target>current)return {status:"invalid-cursor"};
 const applied=saved.current.applied,history=saved.history;
 if(applied.length!==current||history.length!==current)return {status:"history-unavailable"};
 const entries=[];let bytes=0;const codec=createStoredDocumentCodec(bucket,user);
 for(let revision=after+1;revision<=target&&entries.length<limit;revision++){
  const receipt=applied[revision-1],index=history[revision-1];
  if(!receipt||!index||receipt.revision!==revision||index.revision!==revision||receipt.deviceId!==index.deviceId||receipt.id!==index.batchId||receipt.baseRevision!==index.baseRevision||receipt.batch?.id!==receipt.id||!Array.isArray(receipt.batch?.operations))return {status:"history-unavailable"};
  const entry={revision,deviceId:receipt.deviceId,id:receipt.id,baseRevision:receipt.baseRevision,batch:documentWire?receipt.batch:await codec.decodeBatch(receipt.batch)};
  const size=new TextEncoder().encode(JSON.stringify(entry)).length+1;
  if(bytes+size>MAX_BYTES){if(!entries.length)return {status:"history-unavailable"};break;}
  bytes+=size;entries.push(entry);
 }
 const next=entries.at(-1)?.revision??after;
 return {status:"delta",sourceSnapshotId:saved.source?.snapshotId??null,after,through:target,serverRevision:current,next,hasMore:next<target,entries,...(documentWire?{documentWire:1}:{})};
}
