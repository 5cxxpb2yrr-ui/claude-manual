// Preparation only: do not replace live state until every persistence consumer
// supports hydration. Verified originals are retained in the existing vault.
import {createLocalDocumentVault} from "./garage-document-vault.mjs";
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const size=x=>new TextEncoder().encode(JSON.stringify(x)).byteLength;
export async function planLiveDocumentStorage(state,vault){
 if(!state||!Array.isArray(state.sourceDocuments)||!vault)throw Error("Live document state unavailable.");
 const full=await vault.hydrate(state);
 const {compact,report}=await vault.prepare(full);
 const restored=await vault.hydrate(compact);
 if(!equal(full,restored))throw Error("Live document round-trip verification failed.");
 const inlineBytes=size(full),compactBytes=size(compact);
 return {compact,report:{...report,inlineBytes,compactBytes,logicalBytesSaved:inlineBytes-compactBytes,liveStateChanged:false}};
}
export async function prepareLiveDocumentStorage(db,state){
 return planLiveDocumentStorage(state,createLocalDocumentVault(db));
}
