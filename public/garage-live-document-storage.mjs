// Preparation only: do not replace live state until every persistence consumer
// supports hydration. Verified originals are retained in the existing vault.
import {createLocalDocumentVault} from "./garage-document-vault.mjs";
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const size=x=>new TextEncoder().encode(JSON.stringify(x)).byteLength;
export async function planLiveDocumentStorage(state,vault){
 if(!state||!vault||(state.sourceDocuments!==undefined&&!Array.isArray(state.sourceDocuments)))throw Error("Live document state unavailable.");
 // Older and empty databases omit the collection. Preserve that exact shape.
 const currentBytes=size(state);
 if(!(state.sourceDocuments||[]).length)return {compact:state,report:{documents:0,originals:0,embeddedBytes:0,verifiedBytes:0,verified:true,inlineBytes:currentBytes,compactBytes:currentBytes,currentBytes,logicalBytesSaved:0,remainingLogicalBytesSaved:0,referenceCount:0,liveStateChanged:false}};
 const full=await vault.hydrate(state);
 const {compact,report}=await vault.prepare(full);
 const restored=await vault.hydrate(compact);
 if(!equal(full,restored))throw Error("Live document round-trip verification failed.");
 const inlineBytes=size(full),compactBytes=size(compact);
 return {compact,report:{...report,inlineBytes,compactBytes,logicalBytesSaved:inlineBytes-compactBytes,currentBytes,remainingLogicalBytesSaved:currentBytes-compactBytes,referenceCount:state.sourceDocuments.filter(row=>row?.source?.syncFileRef===1).length,liveStateChanged:false}};
}
export async function prepareLiveDocumentStorage(db,state){
 return planLiveDocumentStorage(state,createLocalDocumentVault(db));
}
