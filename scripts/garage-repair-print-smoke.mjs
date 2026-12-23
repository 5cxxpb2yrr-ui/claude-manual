import assert from "node:assert/strict";

export async function verifyRepairDraftPdf(printPage, expectedSteps){
 const {getDocument}=await import("pdfjs-dist/legacy/build/pdf.mjs");
 const pdf=await printPage.pdf({format:"Letter",preferCSSPageSize:true,printBackground:false});
 const loading=getDocument({data:new Uint8Array(pdf),disableFontFace:true,useSystemFonts:false});
 try{
  const doc=await loading.promise;
  assert.ok(doc.numPages>=2,"Repair fixture must exercise a real page break");
  const pages=[];
  for(let n=1;n<=doc.numPages;n++){
   const page=await doc.getPage(n),viewport=page.getViewport({scale:1});
   assert.equal(viewport.width,612,"PDF must use US Letter");
   assert.equal(viewport.height,792,"PDF must use US Letter");
   const {items}=await page.getTextContent();
   const text=items.map(i=>i.str??"").join(" ").replace(/\s+/g," ").trim();
   assert.ok(text.length,"PDF must not contain empty pages");
   pages.push(text);
  }
  const content=pages.join(" ");
  assert.match(content,/REVIEW DRAFT.+not an approved executable repair guide/);
  assert.match(content,/Torque evidence.+candidates only/);
  assert.match(content,/Completion notes/);
  assert.doesNotMatch(content,/Use your browser Print command/);
  for(const step of expectedSteps)assert.equal(content.split(step).length-1,1,"Printed step must appear exactly once: "+step);
  assert.ok(expectedSteps.every((step,i)=>i===0||content.indexOf(step)>content.indexOf(expectedSteps[i-1])),"Printed steps must remain in source order");
  console.log("chromium repair-print fixture: "+doc.numPages+" Letter PDF pages preserve steps and evidence labels");
  return pdf;
 }finally{await loading.destroy();}
}

export async function verifyOfflineRepairReview({browser,html,operation}){
 const context=await browser.newContext({offline:true,serviceWorkers:"block"});
 try{
  const page=await context.newPage(),external=[];
  page.on("request",req=>{if(/^https?:/i.test(req.url()))external.push(req.url());});
  await page.setContent(html,{waitUntil:"load"});
  assert.match(await page.locator("body").innerText(),operation);
  const image=page.locator('img[src^="data:image/"]').first();
  assert.ok(await image.evaluate(img=>img.complete&&img.naturalWidth>0),"Original illustration must decode offline");
  assert.deepEqual(external,[],"Offline review must not need remote assets");
 }finally{await context.close();}
}
