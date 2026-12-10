// Reuse the existing inventory engine in the Worker; no client-supplied validation.
import "./public/inventory-engine.js";
const collections=["vehicles","logs","projects","inventory","inventoryLedger","vendorOrders","toolInventory","maintenancePlans","archivedMaintenance","sourceDocuments"];
export function validateSyncState(state){
 const errors=[];
 if(!state||typeof state!=="object"||Array.isArray(state))return ["Invalid state"];
 for(const key of collections){
  const rows=state[key]??[];
  if(!Array.isArray(rows)){errors.push("Invalid collection: "+key);continue;}
  const ids=new Set();
  for(const row of rows){
   const id=row?.id;
   if(!["string","number"].includes(typeof id)||!String(id).trim()||ids.has(String(id)))errors.push("Invalid record identity: "+key);
   ids.add(String(id));
  }
 }
 if(errors.length)return errors;
 if(!Array.isArray(state.inventory)||!Array.isArray(state.inventoryLedger))return ["Missing inventory baseline"];
 const engine=globalThis.MotorNoteInventoryEngine;
 if(!engine)return ["Inventory validator unavailable"];
 try{
  const inspection=engine.inspectInventory(state.inventory,state.inventoryLedger,state);
  errors.push(...inspection.issues.map(x=>x.message),...engine.audit(state.inventoryLedger,state.inventory));
  for(const row of state.inventory){
   if(row.stockAllocations?.length)engine.allocationPools(row,state);
  }
 }catch{return ["Inventory validation failed"];}
 return errors;
}
