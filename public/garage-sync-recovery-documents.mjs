// Verify the exact original bytes before offering or committing a replay restoration.
// This codec uses a no-write callback: no originals are uploaded or overwritten.
import {createDocumentCodec} from "./garage-sync-document-codec.mjs";
const HASH=/^[a-f0-9]{64}$/;
export async function verifyRecoveryDocuments(rows){
 if(!Array.isArray(rows)||rows.length>30)throw Error("Invalid recovery document collection.");
 const ids=new Set(),hashes=new Set();
 for(const d of rows){
  if(!d||!HASH.test(d.textHash||"")||!/^document-[a-f0-9]{64}$/.test(d.id||"")||ids.has(d.id)||hashes.has(d.textHash)||typeof d.text!=="string"||!d.text.trim()||d.text.length>50000||!Array.isArray(d.links)||!d.links.length||d.links.some(l=>!l||!["part","purchase","service","reminder"].includes(l.kind)||l.id==null||typeof l.label!=="string"))throw Error("Recovered document metadata requires review.");
  ids.add(d.id);hashes.add(d.textHash);
  if(d.source){
   const a=d.source,productPhoto=d.kind==="product-lookup"&&d.id==="document-"+d.textHash&&["image/jpeg","image/png","image/webp"].includes(a.type)&&a.size<=524288;
   if(!HASH.test(a.sha256||"")||(!productPhoto&&d.id!=="document-"+a.sha256)||Object.hasOwn(a,"syncFileRef"))throw Error("Recovered original document requires review.");
  }else if(d.id!=="document-"+d.textHash)throw Error("Recovered pasted document identity requires review.");
 }
 const codec=createDocumentCodec({upload:async(_blob,descriptor)=>descriptor,download:async()=>{throw Error("Recovery requires verified inline originals.");}});
 await codec.encodeState({sourceDocuments:rows});
 const bytes=new TextEncoder().encode(JSON.stringify(rows));
 const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
 return fingerprint;
}
