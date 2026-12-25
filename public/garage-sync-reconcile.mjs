// Pure candidate planner. No writes, transport acknowledgements or automatic client application.
const collections=["vehicles","logs","projects","inventory","inventoryLedger","vendorOrders","toolInventory","maintenancePlans","archivedMaintenance","sourceDocuments"];
const copy=v=>JSON.parse(JSON.stringify(v));
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const eq=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
// Legacy inventory quantity can be persisted as a decimal string by an input.
// Accept only a lossless number/string representation of the SAME quantity.
// Never rebase a different stock count or relax any other field comparison.
function sameInventoryQuantityRepresentation(a,b){
 if(!a||!b||typeof a.quantity===typeof b.quantity)return false;
 const n=typeof a.quantity==="number"?a.quantity:b.quantity;
 const s=typeof a.quantity==="string"?a.quantity:b.quantity;
 if(typeof n!=="number"||typeof s!=="string"||!Number.isFinite(n)||n<0||! /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(s)||String(n)!==s)return false;
 return eq({...a,quantity:n},{...b,quantity:n});
}
const rowId=r=>r&&["string","number"].includes(typeof r.id)&&String(r.id).trim()?String(r.id):null;
function indexed(rows){
 const map=new Map();for(const r of rows){const id=rowId(r);if(id===null||map.has(id))return null;map.set(id,r);}return map;
}
const validRevision=n=>Number.isSafeInteger(n)&&n>=0&&n<Number.MAX_SAFE_INTEGER;
const key=(collection,id)=>JSON.stringify([collection,id]);
export function planReconciliation(current,batch,{baseRevision,deviceId,validateState,ownedInput=false}={}){
 const fail=(code,detail={})=>({status:"review-required",revision:current?.revision,conflict:{code,...detail}});
 if(!current||!validRevision(current.revision)||!current.state||!Array.isArray(current.tombstones)||!Array.isArray(current.applied))return fail("invalid-baseline");
 if(!batch||batch.version!==1||typeof batch.id!=="string"||!batch.id||typeof deviceId!=="string"||!deviceId||!validRevision(baseRevision)||baseRevision>current.revision||!Array.isArray(batch.operations)||!batch.operations.length)return fail("invalid-batch");
 if(batch.reviewRequired!==false||batch.reason==="Backup recovery")return fail("restore-review");
 const prior=current.applied.find(x=>x.deviceId===deviceId&&x.id===batch.id);
 if(prior)return eq(prior.batch,batch)&&prior.baseRevision===baseRevision?{status:"duplicate",revision:current.revision,appliedRevision:prior.revision}:fail("operation-id-reuse");
 // The server exclusively owns a freshly parsed JSON head and uses a read-only validator.
 // Copy mutable collection arrays, never mutate existing records or receipts. The browser
 // and other callers retain isolated deep-copy semantics by default.
 const state=ownedInput?{...current.state}:copy(current.state),tombstones=ownedInput?[...current.tombstones]:copy(current.tombstones),deleted=new Map(tombstones.map(t=>[key(t.collection,t.recordId),t]));
 const revision=current.revision+1;
 if(!validRevision(revision))return fail("revision-exhausted");
 const touched=new Set(),orders=new Map(),copiedCollections=new Set();
 for(const op of batch.operations){
  if(!op||typeof op!=="object")return fail("invalid-operation");
  const {kind,collection,recordId}=op;
  if(kind==="setting"||kind==="replace-collection")return fail("collection-review",{collection,kind});
  if(!collections.includes(collection)||!Array.isArray(state[collection]??[]))return fail("invalid-collection",{collection});
  if(!has(state,collection))state[collection]=[];
  if(ownedInput&&!copiedCollections.has(collection)){state[collection]=[...state[collection]];copiedCollections.add(collection);}
  const rows=state[collection];
  if(kind==="order"){
   if(orders.has(collection)||!Array.isArray(op.before)||!Array.isArray(op.after)||![...op.before,...op.after].every(x=>typeof x==="string")||new Set(op.before).size!==op.before.length||new Set(op.after).size!==op.after.length)return fail("invalid-order",{collection});
   orders.set(collection,op);continue;
  }
  if(!["create","update","delete"].includes(kind)||typeof recordId!=="string"||!recordId.trim())return fail("invalid-operation",{collection});
  const k=key(collection,recordId),map=indexed(rows);
  if(!map||touched.has(k))return fail("ambiguous-record",{collection,recordId});
  touched.add(k);
  const old=map.get(recordId),dead=deleted.get(k);
  if(kind==="create"){
   if(dead)return fail("deleted-record",{collection,recordId,deletedRevision:dead.revision});
   if(old!==undefined||rowId(op.after)!==recordId||has(op,"before"))return fail("create-conflict",{collection,recordId});
   rows.push(copy(op.after));
  }else{
   if(dead||old===undefined)return fail("missing-or-deleted",{collection,recordId});
   if(rowId(op.before)!==recordId||(!eq(old,op.before)&&!(collection==="inventory"&&kind==="update"&&sameInventoryQuantityRepresentation(old,op.before))))return fail("stale-record",{collection,recordId});
   if(collection==="inventoryLedger")return fail("immutable-ledger",{collection,recordId});
   const i=rows.findIndex(r=>rowId(r)===recordId);
   if(kind==="update"){
    if(rowId(op.after)!==recordId)return fail("invalid-operation",{collection,recordId});
    rows[i]=copy(op.after);
   }else{
    if(has(op,"after"))return fail("invalid-operation",{collection,recordId});
    rows.splice(i,1);const t={collection,recordId,revision};deleted.set(k,t);tombstones.push(t);
   }
  }
 }
 for(const [collection,op] of orders){
  const old=indexed(current.state[collection]||[]),next=indexed(state[collection]);
  if(!old||!next)return fail("ambiguous-order",{collection});
  // Existing relative order changes are manual-review only. Natural creates/deletes commute.
  const before=new Set(op.before),after=new Set(op.after);
  const retainedBefore=op.before.filter(x=>after.has(x)),retainedAfter=op.after.filter(x=>before.has(x));
  const reviewedAdditive=batch.reason==="Reviewed additive database recovery";
  if(!eq(retainedBefore,retainedAfter)&&!(reviewedAdditive&&collection==="logs"))return fail("reorder-review",{collection});
  if(op.before.some(x=>!after.has(x)&&!touched.has(key(collection,x)))||op.after.some(x=>!before.has(x)&&!touched.has(key(collection,x))))return fail("unexplained-order",{collection});
  // Recovery may insert historical ledger creates in their proven positions.
  // This is not a general reorder: exact membership, existing relative order,
  // one deleted item, and exclusively that item's new ledger rows are required.
  if(reviewedAdditive){
   if(baseRevision!==current.revision||!eq([...old.keys()],op.before)||next.size!==op.after.length||op.after.some(id=>!next.has(id))||op.before.some(id=>!next.has(id))||collection!=="logs"&&!eq(op.after.filter(id=>old.has(id)),op.before))return fail("additive-recovery-order-review",{collection});
   state[collection]=op.after.map(id=>next.get(id));
  }else if(collection==="inventoryLedger"&&batch.reason==="Reviewed deleted inventory recovery"){
   const changes=batch.operations.filter(o=>o.kind!=="order"),deletes=changes.filter(o=>o.kind==="delete"&&o.collection==="inventory"),id=deletes[0]?.recordId;
   const creates=changes.filter(o=>o.kind==="create"&&o.collection==="inventoryLedger");
   if(deletes.length!==1||!creates.length||changes.length!==creates.length+1||orders.size!==1||creates.some(o=>String(o.after?.itemId)!==id)||!eq([...old.keys()],op.before)||next.size!==op.after.length||op.after.some(id=>!next.has(id))||!eq(op.after.filter(id=>old.has(id)),op.before)||op.before.some(id=>!next.has(id)))return fail("recovery-ledger-order-review",{collection});
   state[collection]=op.after.map(id=>next.get(id));
  }
 }
 if(batch.reason==="Reviewed additive database recovery"){
  const changes=batch.operations.filter(o=>o.kind!=="order"),deletes=changes.filter(o=>o.kind==="delete"&&o.collection==="inventory"),id=deletes[0]?.recordId;
  const ledgerCreates=changes.filter(o=>o.kind==="create"&&o.collection==="inventoryLedger");
  const extraCreates=changes.filter(o=>o.kind==="create"&&["vendorOrders","sourceDocuments"].includes(o.collection));
  if(baseRevision!==current.revision||deletes.length!==1||!ledgerCreates.length||changes.length!==1+ledgerCreates.length+extraCreates.length||ledgerCreates.some(o=>String(o.after?.itemId)!==id)||extraCreates.filter(o=>o.collection==="vendorOrders").length>1||extraCreates.filter(o=>o.collection==="sourceDocuments").length>30||![...orders.keys()].every(k=>["inventoryLedger","logs","vendorOrders","sourceDocuments"].includes(k)))return fail("additive-recovery-scope");
 }
 if(typeof validateState!=="function")return fail("validator-required");
 try{
  const issues=validateState(state);
  if(!Array.isArray(issues)||issues.length)return fail("state-integrity");
 }catch{return fail("state-integrity");}
 return {status:"candidate",revision,next:{revision,state,tombstones,applied:[...(ownedInput?current.applied:copy(current.applied)),{deviceId,id:batch.id,baseRevision,revision,batch:copy(batch)}]}};
}
