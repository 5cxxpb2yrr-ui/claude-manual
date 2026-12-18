import assert from "node:assert/strict";

export async function verifyMultipageServicePdf({page,app,report}){
 const {getDocument}=await import("pdfjs-dist/legacy/build/pdf.mjs");
 const labels=Array.from({length:96},(_,i)=>"GSFIX"+String(i+1).padStart(3,"0"));
 const original=await app(page,a=>JSON.parse(JSON.stringify(a.logs)));
 try{
  // Extend only the browser's disposable view. Never save these synthetic rows.
  await app(page,(a,labels)=>{
   const vehicleId=a.activeVehicle.id;
   a.logs=labels.map(label=>({id:label,vehicleId,date:"2026-12-01",mileage:125000,serviceType:label,category:"Maintenance",cost:12.50}));
  },labels);
  await report.locator("[data-report-print-ledger] tbody tr").last().waitFor();
  assert.equal(await report.locator("[data-report-print-ledger] tbody tr").count(),labels.length);
  const pdf=await page.pdf({format:"Letter",preferCSSPageSize:true,printBackground:false});
  const loading=getDocument({data:new Uint8Array(pdf),disableFontFace:true,useSystemFonts:false});
  try{
   const doc=await loading.promise;
   assert.ok(doc.numPages>=2,"Fixture must produce a multipage ledger");
   const seen=[];
   for(let n=1;n<=doc.numPages;n++){
    const p=await doc.getPage(n),viewport=p.getViewport({scale:1});
    assert.equal(viewport.width,612,"PDF must be US Letter width");
    assert.equal(viewport.height,792,"PDF must be US Letter height");
    const str=(await p.getTextContent()).items.map(item=>item.str??"").join(" ").replace(/\s+/g," ");
    assert.match(str,/\bDATE\s+MILEAGE\s+SERVICE DESCRIPTION\s+CATEGORY\s+COST\b/i,"Every page must repeat the table header");
    assert.doesNotMatch(str,/Print\s*\/\s*PDF Export/i,"Print controls must not enter the PDF");
    const rows=str.match(/\bGSFIX\d{3}\b/g)??[];
    assert.ok(rows.length,"Printed ledger contains an empty page");
    seen.push(...rows);
   }
   assert.deepEqual(seen,labels,"PDF must contain every ledger row exactly once in display order");
   console.log("chromium verified "+doc.numPages+" Letter PDF pages with complete, nonduplicated ledger and repeated headers");
  }finally{await loading.destroy();}
 }finally{
  await app(page,(a,logs)=>{a.logs=logs;},original);
 }
}
