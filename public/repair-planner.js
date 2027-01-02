/* MotorNote Repair Intelligence V1: local, evidence-first proposal resolver. */
(function(root){
"use strict";
const norm=s=>String(s||"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const stop=new Set("i need to my the a an on in for of and with replace replacement replacing change changing repair fix install remove inspect check service subaru scion crosstrek xb vehicle car both".split(" "));
const action=/\b(removal|installation|inspection|replacement|testing|service and repair|components|disassembly|reassembly|assembly|specifications)\b/i;
const configs={"subaru-crosstrek":{vi:0,name:"2019 Subaru Crosstrek",tree:"subaru-repair.json",manual:"subaru-service-manual",folder:"2019 Subaru Crosstrek Limited"},"scion-xb":{vi:1,name:"2006 Scion xB",tree:"scion-repair.json",manual:"scion-service-manual",folder:"2006 Scion xB Standard"}};
const rearBrakeScope=s=>/\brear\b/.test(norm(s))&&/\b(brakes?|shoes?|drums?)\b/.test(norm(s))&&!/\b(abs|sensor|sensors|front|caliper|calipers|disc|discs|rotor|rotors)\b/.test(norm(s));
const rearBrakeComponent=s=>/^rear brake shoe wheel cylinder brake drum$/.test(norm(s).replace(/\band\b/g,"").replace(/\s+/g," ").trim());
function resolveSections(tree,scope,scionRearBrakes=false){
 let query=norm(scope).replace(/\b(upstream|downstream)\b/g,m=>m==="upstream"?"front":"rear").replace(/\b(o2|oxygen sensors)\b/g,"oxygen sensor").replace(/\b(alternators?)\b/g,"generator").replace(/\b(a f|air fuel ratio)\b/g,"front oxygen");
 const words=query.split(" ").filter(w=>w&&!stop.has(w)).map(w=>w.replace(/s$/,""));
 if(!words.length)return [];
 // Some factory procedures are nested by side under Removal/Installation.
 // Require an exact component ancestor and explicit operation; never treat
 // generic inspection-reference tables as executable replacement instructions.
 const sideGroups=new Map(), keyOfPart=s=>norm(s).split(" ").filter(w=>w&&!stop.has(w)).map(w=>w.replace(/s$/,"")).join(" ");
 const operationWord=/^(?:replace\w*|replac\w*|change\w*|remove\w*|install\w*|inspect\w*|check\w*|test\w*|service|repair|fix|disassembl\w*|reassembl\w*|assembl\w*|component\w*|specification\w*)$/i;
 const wantedPart=words.filter(w=>!operationWord.test(w)).join(" ");
 const wantsReplacement=/\b(?:replac\w*|chang\w*)\b/i.test(query)||/\bremov\w*\b/i.test(query)&&/\binstall\w*\b/i.test(query);
 const operationIntent=wantsReplacement?["Removal","Installation"]:/\bremov\w*\b/i.test(query)?["Removal"]:/\binstall\w*\b/i.test(query)?["Installation"]:[];
 function sideScan(n,path=[]){for(const c of n.c||[]){
  const trail=[...path,String(c.n||"")];if(c.c)sideScan(c,trail);
  if(!Number.isSafeInteger(c.p)||c.p<=0||/other variant|different variant|labor times|specifications|map -|diagnostic trouble/i.test(trail.join(" ")))continue;
  const i=path.map(keyOfPart).lastIndexOf(wantedPart);
  if(i<0||i!==path.length-2||! /^(removal|installation)$/i.test(path[i+1])||! /^(rh|lh|right|left)(?: side)?$/i.test(c.n))continue;
  const key=JSON.stringify(path.slice(0,i+1)),group=sideGroups.get(key)||{component:path[i],path:path.slice(0,i+1),score:words.length*10+40,pages:[]};
  const operation=path[i+1],label=c.n;
  if(!group.pages.some(p=>p.operation===operation&&norm(p.title)===norm(label)))group.pages.push({page:c.p,title:label,operation,nestedSide:true});
  sideGroups.set(key,group);
 }}
 if(operationIntent.length&&wantedPart)sideScan(tree);
 const completeSide=[...sideGroups.values()].map(g=>({...g,pages:g.pages.filter(p=>operationIntent.includes(p.operation))}))
  .filter(g=>operationIntent.length&&operationIntent.every(op=>g.pages.filter(p=>p.operation.toLowerCase()===op.toLowerCase()).length>=2))
  .sort((a,b)=>b.pages.length-a.pages.length||a.path.length-b.path.length);
 if(completeSide.length)return [completeSide[0]];
 const sections=new Map();
 function walk(n,path){for(const c of n.c||[]){if(c.p===undefined){walk(c,[...path,c.n]);continue;}
 if(!path.length||!action.test(c.n)||/different variant|other variant|map -|diagnostic trouble|connector end view|wiring diagram/i.test([...path,c.n].join(" ")))continue;
 const component=path.at(-1),cn=norm(component),leaf=norm(c.n);
 if(/\bDTC\b/i.test(component)||/:\s*(?:specifications|labor times)$/i.test(component)||(scionRearBrakes&&!rearBrakeComponent(component)))continue;
 const corpus=cn.replace(/s\b/g,""),matches=words.filter(w=>corpus.includes(w));
 if(!matches.length||matches.length<Math.min(2,words.length))continue;
 const front=/\b(front|upstream)\b/.test(query),rear=/\b(rear|downstream)\b/.test(query);
 if(front&&!rear&&/\brear\b/.test(cn)||rear&&!front&&/\bfront\b/.test(cn))continue;
 if(/tumble generator/i.test(component))continue;
 const key=JSON.stringify(path.map(norm)),score=matches.length*10+(words.every(w=>corpus.includes(w))?20:0)+(leaf.includes("removal")||leaf.includes("installation")?2:0);
 let g=sections.get(key);if(!g){g={component,path,score,pages:[]};sections.set(key,g);}
 g.score=Math.max(g.score,score);if(!g.pages.some(p=>norm(p.title)===leaf))g.pages.push({page:c.p,title:c.n});
 }}
 walk(tree,[]);
 // Keep distinct components, choose the most complete highest-scoring path for each.
 const distinct=new Map();
 for(const g of [...sections.values()].sort((a,b)=>b.score-a.score||b.pages.length-a.pages.length)){const k=norm(g.component);if(!distinct.has(k))distinct.set(k,g);}
 if(distinct.size)return [...distinct.values()].filter(g=>g.score>=Math.max(...[...distinct.values()].map(x=>x.score))-4).slice(0,6);
 // Exact direct component leaves are valid candidates when no operation folders match.
 if(scionRearBrakes)return [];
 const keyOf=s=>norm(s).split(" ").filter(w=>w&&!stop.has(w)).map(w=>w.replace(/s$/,"")).join(" ");
 const wanted=words.join(" "),direct=[];
 function scan(n,path=[]){for(const c of n.c||[]){
  const trail=[...path,c.n],full=trail.join(" > ");
  if(c.c)scan(c,trail);
  if(!Number.isSafeInteger(c.p)||c.p<=0||/labor times|specifications|wiring diagram|connector end view|diagnostic trouble|other variant|different variant/i.test(full))continue;
  const name=String(c.n||"").split(":")[0],suffix=String(c.n||"").split(":").slice(1).join(":").trim();
  if(keyOf(name)!==wanted||suffix&&!action.test(suffix))continue;
  direct.push({name,path:trail,page:c.p,title:c.n,rank:/ignition system/i.test(full)?2:/maintenance|tune-up/i.test(full)?1:0});
 }}
 scan(tree);
 if(!direct.length)return [];
 direct.sort((a,b)=>b.rank-a.rank||a.page-b.page);
 const unique=[...new Map(direct.map(d=>[d.page,d])).values()];
 return [{component:unique[0].name,path:unique[0].path,score:words.length*10+20,pages:unique.slice(0,8).map(d=>({page:d.page,title:d.title,direct:true}))}];
}
// Page-level illustrations remain source-bound reference evidence, not step assignments.
function pageIllustrations(html){
 const found=[];
 for(const m of mainHtml(html).matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)){
  const src=m[1].trim();if(!/^(?:(?:\.\.\/|\/)?images\/)[a-z0-9_ .\/%-]+\.(?:png|jpe?g|gif|webp)$/i.test(src)||/\/(?:icon|logo|nav|arrow|bullet|spacer)[_./-]/i.test(src))continue;
  if(!found.includes(src))found.push(src);if(found.length>=24)break;
 }
 return found;
}
function mainHtml(html){const i=String(html).search(/<div\b[^>]*class=["'][^"']*\bmain\b[^"']*["']/i);return i>=0?html.slice(i):html;}
function supportingLinks(html,scionRearBrakes=false){
 const found=[];
 for(const m of mainHtml(html).matchAll(/<a\b[^>]*href=["'](?:\.\.\/)?(?:pages\/)?(\d+)\.html(?:#[^"']*)?["'][^>]*>([\s\S]*?)<\/a>/gi)){
  const label=m[2].replace(/<[^>]*>/g," ").replace(/&gt;/g,">").trim();
  if((/battery|under cover|undercover|belt|precaution|lifting|lift point|installation|removal/i.test(label)||(scionRearBrakes&&/^(?:brake fluid|bleeding|adjustment)$/i.test(label)))&&!found.some(x=>x.page===+m[1]))found.push({page:+m[1],title:label});
 }
 return found;
}
// Preserve the exact numbered factory block as evidence, separately from legacy outline/checklist IDs.
// Never treat a page-wide torque match as a step assignment or invent an instruction.
// Conservative local grouping: preserve literal factory units and labels. No cross-step borrowing.
function stepTorqueAssociations(detail,doc,engine){
 const text=String(detail||""),lines=text.split("\n"),groups=new Map();
 for(const t of engine?.extractTorque?.(text)||[]){if(!groups.has(t.lineIndex))groups.set(t.lineIndex,[]);groups.get(t.lineIndex).push(t);}
 const factors={"N·m":1,"kgf·cm":0.0980665,"kgf·m":9.80665,"ft·lbf":1.355817948,"in·lbf":0.112984829};
 const rows=[];
 for(const [lineIndex,items] of groups){
  const line=lines[lineIndex]||"",previous=lines[lineIndex-1]||"",units=new Set(items.map(t=>t.unit));
  const values=items.map(t=>({value:t.value,unit:t.unit}));
  const converted=values.map(t=>t.value*factors[t.unit]),min=Math.min(...converted),max=Math.max(...converted);
  const consistent=units.size===items.length&&converted.every(v=>Number.isFinite(v)&&v>0)&&(max-min)/Math.max((max+min)/2,0.0001)<=0.05;
  let association=null;
  // Generator-specific labels are supported only on the actual installation document.
  if(/\b(?:generator|alternator)\s*:\s*installation\b/i.test(doc.title||"")){
   const label=/\bfor bolt ([AB])\b/i.exec(line);
   if(label&&/\btighten\b/i.test(text)&&new RegExp("\\bbolt "+label[1]+"\\b","i").test(text))association={component:"Generator",fastener:"Bolt "+label[1].toUpperCase(),evidence:line};
   else if(/\b(?:install the generator wire with the nut|adjusting bar[^.]*tighten the nut)\b/i.test(previous)&&/^\s*Torque\s*:/i.test(line))association={component:/generator wire/i.test(previous)?"Generator wire":"Generator adjusting bar",fastener:"Nut",evidence:previous+" "+line};
  }
  rows.push({id:"torque-line-"+lineIndex,values,association,consistent,evidence:line,source:{documentId:doc.id,page:doc.page,route:doc.route},review:association&&consistent?"source-matched":"candidate",executionEnabled:false});
 }
 // A source-matched label is not a release decision; conflicting values remain visible for review.
 const grouped=new Map();
 for(const row of rows){if(!row.association)continue;const key=norm(row.association.component+" "+row.association.fastener);if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(row);}
 for(const same of grouped.values())if(same.length>1){const nm=same.flatMap(r=>r.values.map(v=>v.value*factors[v.unit]));if((Math.max(...nm)-Math.min(...nm))/Math.max((Math.max(...nm)+Math.min(...nm))/2,0.0001)>0.05)for(const r of same){r.review="conflict";r.consistent=false;}}
 return rows;
}
// A mention is evidence, not proof that a tool is required or a precaution has been satisfied.
function stepResources(title,detail,doc,engine){
 const text=[title,detail].filter(Boolean).join("\n"),lines=text.split("\n"),source={documentId:doc.id,page:doc.page,route:doc.route};
 const tools=[],precautions=[],seen=new Set();
 const add=(id,name,evidence,reference=null)=>{
  const key=JSON.stringify([id,reference]);if(seen.has(key))return;seen.add(key);
  tools.push({id,name,reference,evidence,source,review:"candidate",required:false});
 };
 for(const tool of engine?.TOOLS||[]){
  if(tool.id==="special-service-tool")continue;
  const line=lines.find(l=>tool.re.test(l));if(line)add(tool.id,tool.name,line);
 }
 // Reuse the hardened reference parser on only this step's escaped text.
 const escaped=text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").split("\n").map(l=>"<p>"+l+"</p>").join("");
 for(const t of engine?.extractProcedure?.(escaped,{title})?.toolReferences||[]){
  const index=lines.findIndex(l=>l.includes(t.reference));
  if(index>=0)add(t.tool,t.reference,lines.slice(Math.max(0,index-1),index+1).join("\n"),t.reference);
 }
 // Preserve the entire remaining local passage as context, not a truncated warning.
 // Never borrow a warning from a neighboring step or claim a complete safety review.
 for(let i=0;i<lines.length;i++){
  const m=/^\s*(?:-\s*)?(WARNING|CAUTION|NOTICE|NOTE|HINT)\s*:\s*(.*)$/i.exec(lines[i]);
  if(!m)continue;
  let end=i+1;
  while(end<lines.length&&!/^\s*(?:-\s*)?(?:WARNING|CAUTION|NOTICE|NOTE|HINT)\s*:/i.test(lines[end]))end++;
  precautions.push({type:m[1].toUpperCase(),text:lines.slice(i,end).join("\n"),source,review:"candidate"});
 }
 return {tools,precautions};
}
// Cross-document review is deliberately evidence-only. Do not choose a winning value,
// equate different fasteners, or assume a bulletin applies to the selected variant.
function reviewCrossDocumentTorque(docs){
 const buckets=new Map(),conflicts=[],incomparable=[];
 const keyFor=a=>{
  if(!a?.component||!a.fastener)return "";
  const component=norm(a.component).replace(/\balternator\b/g,"generator"),fastener=norm(a.fastener);
  // Initial supported identities are exact, generator-specific fasteners.
  if(component==="generator"&&/^bolt [ab]$/.test(fastener)||/^(generator adjusting bar|generator wire)$/.test(component)&&fastener==="nut")return component+"|"+fastener;
  return "";
 };
 for(const doc of docs||[]){
  if(!doc.id||!Number.isSafeInteger(doc.page)||!doc.route)continue;
  const rows=(doc.structuredSteps||[]).flatMap(step=>(step.torqueAssociations||[]).map(row=>({...row,stepId:step.id})));
  // Page-wide associations are considered only when the existing extractor
  // explicitly identifies a generator fastener, not from generic nearby text.
  for(const group of doc.facts?.torqueSpecs||[]){
   if(!/^Explicit (?:factory|preceding factory)/.test(group.association?.associationSource||""))continue;
   rows.push({...group,review:group.selectable?"source-matched":"candidate",evidence:group.association.evidence});
  }
  for(const row of rows){
   const key=keyFor(row.association);
   if(!key||!row.consistent||row.review!=="source-matched"||!row.evidence||!row.values?.length)continue;
   const record={documentId:doc.id,page:doc.page,route:doc.route,title:doc.title,stepId:row.stepId||null,values:row.values,evidence:row.evidence,association:row.association};
   if(!buckets.has(key))buckets.set(key,[]);
   const bucket=buckets.get(key);
   if(!bucket.some(x=>x.documentId===record.documentId&&x.stepId===record.stepId&&JSON.stringify(x.values)===JSON.stringify(record.values)))bucket.push(record);
  }
 }
 for(const [key,records] of buckets){
  for(let i=0;i<records.length;i++)for(let j=i+1;j<records.length;j++){
   const a=records[i],b=records[j];if(a.page===b.page)continue;
   const common=["N·m","kgf·cm","kgf·m","ft·lbf","in·lbf"].find(u=>a.values.some(v=>v.unit===u)&&b.values.some(v=>v.unit===u));
   if(!common){incomparable.push({key,sources:[a,b],reason:"No shared factory unit; manual review required"});continue;}
   const av=a.values.find(v=>v.unit===common).value,bv=b.values.find(v=>v.unit===common).value;
   if(av!==bv)conflicts.push({key,unit:common,values:[av,bv],sources:[a,b],status:"unresolved",executionEnabled:false});
  }
 }
 const blockedKeys=new Set(conflicts.map(c=>c.key));
 for(const doc of docs||[])for(const step of doc.structuredSteps||[])for(const row of step.torqueAssociations||[]){
  if(blockedKeys.has(keyFor(row.association))){row.crossDocumentReview="conflict";row.executionEnabled=false;}
 }
 return {status:conflicts.length||incomparable.length?"review-required":"partial-coverage",conflicts,incomparable,comparedDocumentCount:new Set([...buckets.values()].flatMap(rows=>rows.map(r=>r.documentId))).size,limitations:["Only explicitly matched generator fasteners in loaded sources are compared.","Unloaded specification tables, technical bulletins, variant applicability and unlabeled values require separate review. No automatic supersession."]};
}
function structuredFactorySteps(steps,doc,engine){
 const all=Array.isArray(steps)?steps:[],counts=new Map();
 for(const step of all){const k=norm(step.title);counts.set(k,(counts.get(k)||0)+1);}
 return all.map(step=>{
  const title=String(step.title||""),detail=String(step.detail||""),instruction=String(step.instruction||title+(detail?"\n"+detail:""));
  const id=doc.id+":"+step.id;
  const torque=(engine?.extractTorque?.(detail)||[]).map(t=>({value:t.value,unit:t.unit,evidence:t.context,review:"candidate",executionEnabled:false}));
  return {id,number:step.number,title,instruction,detail,...(Array.isArray(step.images)?{images:step.images}:{}),references:(step.references||[]).filter(ref=>Number.isSafeInteger(ref.page)&&ref.page>0).map(ref=>({page:ref.page,label:ref.label,route:doc.route.replace(/\d+$/,String(ref.page)),review:"candidate",executionEnabled:false})),substeps:(step.substeps||[]).map(sub=>({...sub,source:{documentId:doc.id,page:doc.page,route:doc.route,sourceLabel:doc.sourceLabel},review:"candidate",executionEnabled:false,torqueAssociations:stepTorqueAssociations(sub.detail,doc,engine),resources:stepResources("",sub.detail,doc,engine)})),safetyCritical:!!step.safetyCritical,requiresPrevious:!!step.requiresPrevious,
   source:{documentId:doc.id,page:doc.page,route:doc.route,sourceLabel:doc.sourceLabel,quote:title,detail,matchMode:counts.get(norm(title))===1?"unique-heading":"full-page"},
   torqueCandidates:torque,torqueAssociations:stepTorqueAssociations(detail,doc,engine),resources:stepResources(title,detail,doc,engine),review:"candidate",executionEnabled:false};
 });
}
// Discover supplemental references using the selected vehicle's actual navigation,
// not page numbers copied from a prototype or another revision of the corpus.
function discoverApplicabilityReferences(tree,vehicleId,scope){
 const cfg=configs[vehicleId],rows=new Map();
 if(!cfg||vehicleId!=="scion-xb"||!/\b(generator|alternator|charging system|accessory drive belt|generator belt)\b/i.test(scope||""))return {status:"not-covered",references:[],executionEnabled:false};
 const walk=(node,path=[])=>{
  for(const c of node?.c||[]){
   const trail=[...path,String(c.n||"")],full=trail.join(" > "),title=String(c.n||"");
   if(Number.isSafeInteger(c.p)&&c.p>0){
    const charging=/\b(charging(?: system| systems)?|alternator|generator)\b/i.test(full)&&!/tumble generator/i.test(full);
    const belt=/\b(accessory drive belts?|generator (?:v[- ]?)?belts?|alternator belts?)\b/i.test(full);
    const bulletin=/technical (?:service )?bulletins?|\bTSB\b/i.test(full)||/\bEG031-07\b/i.test(title);
    const torque=/\b(?:torque|mechanical) specifications\b/i.test(title)||/mechanical specifications/i.test(full)&&/charging system/i.test(title);
    const alternate=/\b(?:other variant|different variant|automatic(?: transmission)?|xB automatic)\b/i.test(full);
    const labor=/\blabor times\b/i.test(full);
    const kind=(charging||belt)&&bulletin?"technical-bulletin":charging&&torque?"specification-table":(charging||belt)&&labor?"labor-reference":null;
    if(kind){
     const candidate={page:c.p,title,breadcrumbs:trail,route:"#/v/"+cfg.vi+"/0/"+c.p,kind,applicability:alternate?"variant-review-required":"unverified",review:"candidate",executionEnabled:false,supersedes:null};
     const old=rows.get(c.p);
     // A duplicate navigation alias with a variant warning must not erase it.
     if(!old||candidate.applicability==="variant-review-required")rows.set(c.p,candidate);
    }
   }
   if(c.c)walk(c,trail);
  }
 };
 walk(tree);
 const references=[...rows.values()].sort((a,b)=>a.page-b.page);
 return {status:"review-required",references:references.slice(0,40),omittedCount:Math.max(0,references.length-40),executionEnabled:false,limitations:["Navigation evidence only; verify original bulletin applicability, production/VIN restrictions and revised specification conditions.","No automatic supersession or executable torque, belt tension or labor assignment. Absence of a bulletin in this index is not proof that none exists."]};
}
// Capture dimensions only when the factory text explicitly pairs them with a tool.
function preciseToolEvidence(text,source){
 const out=new Map(),size=String.raw`(?:[0-9]+(?:\.[0-9]+)?\s*mm|[0-9]+\/[0-9]+\s*(?:in(?:ch)?\.?|")?|[0-9]+(?:\.[0-9]+)?\s*(?:in(?:ch)?(?:es)?\.?|cm))`;
 const tool="(?:deep[- ]socket|spark plug socket|socket|combination wrench|box[- ]end wrench|open[- ]end wrench|wrench|ratchet|extension)";
 const patterns=[new RegExp("\\b("+size+")\\s*(?:[-–]\\s*)?(drive\\s+)?("+tool+")\\b","ig"),new RegExp("\\b("+tool+")\\s*\\(?("+size+")\\)?","ig")];
 for(const line of String(text||"").split("\n"))for(const [i,pattern] of patterns.entries())for(const match of line.matchAll(pattern)){
  const name=i===0?[match[1],match[2],match[3]].filter(Boolean).join(" "):match[2]+" "+match[1];
  // Keep actual context; a drive dimension is meaningful only when explicitly so labeled.
  const clean=name.replace(/\s+/g," ").trim(),key=norm(clean);
  if(!out.has(key))out.set(key,{name:clean,source,evidence:line.trim().slice(0,500),review:"candidate",executionEnabled:false});
 }
 return [...out.values()].slice(0,40);
}

const scionSparkReplacement=(vehicle,scope)=>vehicle==="scion-xb"&&/\bspark plugs?\b/.test(norm(scope))&&/\b(?:replac\w*|chang\w*)\b/.test(norm(scope))&&!/\b(?:coil|injector|alternator|brake|oil|diagnos\w*|inspect\w*|test\w*)\b/.test(norm(scope));
function scionSparkSources(tree){
 const selected=new Map(),criteria=[];
 const wanted=new Map([["ignition coil removal","coil-remove"],["on vehicle inspection","plug-excerpt"],["ignition coil installation","coil-install"],["service data","gap-reference"],["torque specifications","torque-reference"]]);
 function scan(n,path=[]){for(const c of n.c||[]){
  const t=[...path,String(c.n||"")],labels=t.map(norm);
  if(c.c)scan(c,t);
  if(!Number.isSafeInteger(c.p)||c.p<1)continue;
  if(labels.at(-1)==="spark plugs"&&labels.some(x=>/routine inspection|map engine performance/.test(x)))criteria.push({page:c.p,title:c.n,sparkRole:"criteria"});
  if(labels[0]!=="engine performance"||labels[1]!=="ignition system")continue;
  const kind=wanted.get(labels.at(-1));
  if(!kind||!labels.some(x=>x==="ignition 1nz fe"||x==="ignition system 1nz fe"))continue;
  if(kind==="plug-excerpt"&&labels.at(-2)!=="ignition system"||kind.startsWith("coil-")&&labels.at(-2)!=="ignition coil")continue;
  if(!selected.has(kind)||c.p<selected.get(kind).page)selected.set(kind,{page:c.p,title:c.n,sparkRole:kind});
 }}
 scan(tree);
 return [...["coil-remove","plug-excerpt","coil-install","gap-reference","torque-reference"].map(k=>selected.get(k)).filter(Boolean),...criteria.sort((a,b)=>a.page-b.page)];
}
const textOf=html=>String(html||"").replace(/<[^>]*>/g," ").replace(/&nbsp;|&#160;/gi," ").replace(/\s+/g," ").trim();
function sparkExcerpt(html){
 const body=mainHtml(html),match=/<li>\s*<span[^>]*>\s*INSPECT SPARK PLUG\s*<\/span>\s*<ol[^>]*>([\s\S]*?)<\/ol>/i.exec(body);
 if(!match)return null;
 const items=[...match[1].matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map(m=>({html:m[1],text:textOf(m[1])}));
 const remove=items.find(x=>/\b16\s*mm\s+plug wrench\b.*\bremove\s+the\s+4\s+spark plugs\b/i.test(x.text)),install=items.find(x=>/\b16\s*mm\s+plug wrench\b.*\binstall\s+the\s+4\s+spark plugs\b/i.test(x.text)&&/\b18\s*N\s*[·*m]?\s*m\b/i.test(x.text)),gap=items.find(x=>/\b0\.7\s+to\s+0\.8\s*mm\b/i.test(x.text)),part=items.find(x=>/DENSO\s+K16R-U/i.test(x.text)&&/NGK\s+BKR5EYA/i.test(x.text));
 if(!remove||!install||!gap||!part)return null;
 const steps=[remove,gap,install].map((item,i)=>({id:"spark-excerpt-"+i,number:i+1,title:["Remove four spark plugs","Verify new plug gap","Install four spark plugs"][i],detail:item.text,images:pageIllustrations(item.html)}));
 return {steps,images:[...new Set(steps.flatMap(s=>s.images))],parts:[{name:"Spark plugs (DENSO K16R-U or NGK BKR5EYA)",relationship:"required",quantity:4,partNumberCandidates:["K16R-U","BKR5EYA"]}],sourceText:[remove.text,gap.text,install.text].join("\n")};
}
function sparkCoverage(plan){
 if(!scionSparkReplacement(plan?.vehicleId,plan?.scope))return null;
 const docs=plan.documents||[],roles=["coil-remove","plug-excerpt","coil-install"],work=roles.map(k=>docs.find(d=>d.sparkOperation===k));
 return {complete:work.every(d=>d&&d.structuredSteps?.length)&&work[1]?.structuredSteps?.length===3,work:work.filter(Boolean)};
}

function needsSparkRegeneration(plan){const coverage=sparkCoverage(plan);return !!coverage&&!coverage.complete;}
async function reviewSparkRegeneration(project,{fetcher=root.fetch,engine=root.LifeOSRepairEngine,at=new Date().toISOString(),blockedRequirementIds=[]}={}){
 const old=project?.repairPlan;
 if(!needsSparkRegeneration(old)||project.vehicleId!==old.vehicleId)throw Error("No obsolete Scion spark plug plan to regenerate.");
 const fresh=await generate({vehicleId:old.vehicleId,scope:old.scope,fetcher,engine});
 if(!sparkCoverage(fresh)?.complete||fresh.unavailable?.length)throw Error("Complete replacement evidence is unavailable. Original plan retained.");
 const prior=project.partRequirements||[],plan=JSON.parse(JSON.stringify(fresh)),parts=JSON.parse(JSON.stringify(prior));
 const oldPlaceholder=parts.filter(r=>String(r.id)===String(project.id)+"-plan-part-0"&&norm(r.description)==="spark plugs"&&r.quantity===1&&r.source==="User scope; confirm diagnosis and VIN fitment"&&r.status==="Needs review"&&!r.partNumber&&!r.inventoryId&&!r.reserved&&!r.used&&!r.consumedQuantity&&!r.usedQuantity&&!r.maintenancePlanId&&!r.purchaseOrderId&&!r.orderId);
 const safePlaceholder=oldPlaceholder.length===1&&!blockedRequirementIds.includes(String(oldPlaceholder[0].id))&&!(project.purchaseOrders||[]).some(o=>(o.lines||[]).some(l=>String(l.requirementId)===String(oldPlaceholder[0].id)))&&!project.maintenancePlanId&&!project.guidedExecution?.completed?.readiness&&!Object.keys(project.guidedExecution?.factoryStepChecks||{}).length;
 plan.parts[0].verifiedQuantity=true;
 if(safePlaceholder){const row=oldPlaceholder[0],part=plan.parts[0];Object.assign(row,{description:part.name,quantity:part.quantity,relationship:part.relationship,source:part.source});part.requirementId=row.id;}
 else plan.limitations=[...(plan.limitations||[]),"Existing project stock requirements are preserved. Verify their quantities and fitment against the refreshed four-plug preparation; no stock has been reserved or consumed by this review."];
 const execution=JSON.parse(JSON.stringify(project.guidedExecution||{})),oldExecution=JSON.parse(JSON.stringify(execution)),history=execution.factoryReconciliationHistory||[];
 delete oldExecution.factoryReconciliationHistory;
 const record={recordedAt:at,reason:"Reviewed replacement of obsolete inspection-only spark plug plan",plan:JSON.parse(JSON.stringify(old)),documents:JSON.parse(JSON.stringify(old.documents||[])),priorReadiness:JSON.parse(JSON.stringify(project.readinessChecks||{})),priorPartRequirements:JSON.parse(JSON.stringify(prior)),execution:oldExecution,completed:oldExecution.completed||{}};
 for(const k of ["factoryStepChecks","factorySubstepChecks","factoryLinkedChecks","factoryDeferredChecks","torqueChecks"]){record[k]=JSON.parse(JSON.stringify(oldExecution[k]||{}));execution[k]=Array.isArray(oldExecution[k])?[]:{};}
 execution.completed=Object.fromEntries(Object.entries(oldExecution.completed||{}).filter(([k])=>k==="scope"));execution.factoryReconciliationHistory=[...history,record];
 return {plan,parts,execution,readinessChecks:{},placeholderCorrected:safePlaceholder,physicalReview:Object.keys(oldExecution.completed||{}).some(k=>k!=="scope")||Object.keys(oldExecution.factoryStepChecks||{}).length>0};
}
async function generate({vehicleId,scope,fetcher=root.fetch,engine=root.LifeOSRepairEngine}){
 const cfg=configs[vehicleId];if(!cfg)throw Error("No supported factory manual for this vehicle.");
 if(!engine)throw Error("Repair extraction engine is unavailable.");
 const text=String(scope||"").trim();if(!text)throw Error("Describe the repair first.");
 const get=async path=>{const r=await fetcher(path,{credentials:"same-origin"});if(!r.ok)throw Error("Source unavailable: "+path);return r;};
 const scionRearBrakes=vehicleId==="scion-xb"&&rearBrakeScope(text);
 const tree=await(await get("/api/navigation/"+cfg.tree)).json(),spark=scionSparkReplacement(vehicleId,text),sparkSources=spark?scionSparkSources(tree):[],sections=spark?[{component:"Spark plugs",pages:sparkSources}]:resolveSections(tree,text,scionRearBrakes);
 if(!sections.length)throw Error("No matching component sections. Try a specific component name, such as oxygen sensor or alternator.");
 const pages=new Map(),unavailable=[],contentKeys=new Map();
 const read=async(p,role,component)=>{
  if(spark&&["criteria","gap-reference","torque-reference"].includes(p.sparkRole))role="support";
  if(pages.has(p.page))return;
  const url="/m/"+[cfg.manual,cfg.folder,"pages",p.page+".html"].map(encodeURIComponent).join("/");
  const route="#/v/"+cfg.vi+"/0/"+p.page;
  try{const html=mainHtml(await(await get(url)).text());let facts=engine.extractProcedure(html);
   if(!facts.title||facts.title==="Manual procedure")throw Error("Missing factory title");
   const nestedTitle=norm(facts.title),sideTitle=norm(p.title),operationTitle=norm(p.operation||"");
   const sideAliases=/^(?:rh|right)(?: side)?$/i.test(p.title)?["rh side","right side"]:/^(?:lh|left)(?: side)?$/i.test(p.title)?["lh side","left side"]:[sideTitle];
   const nestedSideMatch=nestedTitle===sideTitle||sideAliases.some(label=>nestedTitle.includes(label)&&nestedTitle.includes(operationTitle));
   if(role==="component"&&p.nestedSide&&!((` ${nestedTitle} `).includes(` ${norm(component)} `)||nestedSideMatch))throw Error("Nested operation identity could not be verified: "+facts.title);

   // Compare explicit component-operation titles when the navigation contains one.
   // Generic index labels and supporting-link captions are not document identities.
   if(role==="component"&&p.direct&&!(` ${norm(facts.title)} `).includes(` ${norm(component)} `))throw Error("Direct component page identity could not be verified: "+facts.title);
    if(role==="component"&&String(p.title).includes(":")&&norm(p.title)!==norm(facts.title))throw Error("Factory page title does not match navigation: "+p.title+" / "+facts.title);
   let steps=engine.extractFactoryListSteps?.(html)||[],sparkOperation=null,illustrations=pageIllustrations(html),originalTitle=facts.title,aliases=[];
   if(spark){
    const key=JSON.stringify([textOf(html),illustrations.map(x=>x.replace(/^\.\.\//,"")).sort()]);
    if(contentKeys.has(key)){contentKeys.get(key).alternateSources.push({page:p.page,route});return;}
    if(p.sparkRole==="plug-excerpt"){
     const excerpt=norm(originalTitle)==="on vehicle inspection"?sparkExcerpt(html):null;if(!excerpt)throw Error("Exact spark plug replacement subsection not verified.");
     facts={...facts,title:"Spark plug removal and installation — excerpt from On-Vehicle Inspection",pageText:excerpt.sourceText,parts:[],toolReferences:[],toolDetails:[],warnings:[],torqueSpecs:[]};steps=excerpt.steps;illustrations=excerpt.images;sparkOperation=p.sparkRole;
    }else if(["coil-remove","coil-install"].includes(p.sparkRole)){
     const expected=p.sparkRole==="coil-remove"?"Ignition Coil: Removal":"Ignition Coil: Installation";
     if(norm(facts.title)!==norm(expected)||!steps.length||!/\b4\s+(?:ignition coils|bolts)\b/i.test(textOf(html)))throw Error("Ignition-coil access procedure not verified.");sparkOperation=p.sparkRole;
    }else steps=[];
    if(sparkOperation===null)role="support";
    contentKeys.set(key,{alternateSources:aliases});
   }
   const requiresSteps=role==="component"&&(p.nestedSide||scionRearBrakes&&/disassembly|inspection|reassembly/i.test(p.title)||vehicleId==="scion-xb"&&/\b(?:generator|alternator)\s*:\s*(?:removal|installation)\s*$/i.test(facts.title));
   if((requiresSteps||p.direct&&/\b(replac\w*|chang\w*|new)\b/i.test(text))&&!steps.length)unavailable.push({page:p.page,title:p.title,reason:"Complete numbered factory outline could not be extracted; consult full source."});
   pages.set(p.page,{id:"factory-"+cfg.vi+"-"+p.page,page:p.page,title:facts.title,component,role,route,sourcePath:route.slice(1),sourceLabel:"Factory manual #"+p.page,url,facts,steps:steps.map(s=>({number:s.number,title:s.title})),structuredSteps:structuredFactorySteps(steps,{id:"factory-"+cfg.vi+"-"+p.page,page:p.page,route,title:facts.title,sourceLabel:"Factory manual #"+p.page},engine).map(s=>sparkOperation==="plug-excerpt"?{...s,source:{...s.source,matchMode:"full-page"}}:s),links:spark?[]:supportingLinks(html,scionRearBrakes),pageIllustrations:illustrations,...(spark?{originalTitle,sparkOperation,alternateSources:aliases}: {})});
  }catch(e){unavailable.push({page:p.page,title:p.title,reason:e.message});}
 };
 for(const section of sections){
  const selected=section.pages.slice(0,24);
  for(const p of selected)await read(p,"component",section.component);
  for(const p of section.pages.slice(selected.length))unavailable.push({page:p.page,title:p.title,reason:"Additional component reference requires review; automatic document limit reached."});
 }
 if(scionRearBrakes)for(const kind of ["components","disassembly","inspection","reassembly"])if(![...pages.values()].some(p=>p.role==="component"&&new RegExp(": "+kind+"$","i").test(p.title)))unavailable.push({title:"Rear brake "+kind,reason:"Required factory document not found."});
 const refs=[...new Map([...pages.values()].flatMap(p=>p.links).map(p=>[p.page,p])).values()].filter(p=>!pages.has(p.page));
 for(const p of refs.slice(0,12))await read(p,"support","Supporting procedure");
 for(const p of refs.slice(12))unavailable.push({page:p.page,title:p.title,reason:"Additional supporting reference requires review; automatic document limit reached."});
 if(!pages.size&&!spark)throw Error("No factory procedure could be loaded. No plan was generated.");
 if(spark&&!sparkCoverage({vehicleId,scope:text,documents:[...pages.values()]}).complete)unavailable.push({title:"Spark plug replacement",reason:"Complete factory removal and installation evidence unavailable. Do not execute inspection criteria as a repair."});
 const docs=[...pages.values()],parts=[],tools=new Map(),warnings=[],specs=[];
 const replacement=/\b(replac\w*|chang\w*|new)\b/i.test(text);
 if(replacement&&scionRearBrakes)parts.push({name:"Rear brake shoe set",relationship:"candidate",source:"User scope; confirm shoe fitment and replacement scope. Drum and wheel-cylinder replacement are inspection-dependent.",quantity:1});
 else if(replacement&&!spark)for(const section of sections)parts.push({name:section.component,relationship:"candidate",source:"User scope; confirm diagnosis and VIN fitment",quantity:1,quantityEvidence:"Draft placeholder; verify actual quantity"});
 if(spark){const plug=docs.find(p=>p.sparkOperation==="plug-excerpt");if(plug){parts.push({name:"Spark plugs (DENSO K16R-U or NGK BKR5EYA)",relationship:"required",source:plug.sourceLabel+" · Toyota OE 90919-01176 catalog; confirm VIN fitment",quantity:4,partNumberCandidates:["90919-01176","K16R-U","BKR5EYA"]});tools.set("16mm-plug",{name:"16 mm spark plug wrench/socket",source:plug.sourceLabel});tools.set("drive-size",{name:"1/4 and 3/8 inch drive ratchets; extensions (length not specified)",source:"1A Auto 2004–06 xB guide · candidate; confirm physical fit"});tools.set("coil-size",{name:"10 mm socket for access fasteners (confirm actual fit)",source:"1A Auto 2004–06 xB guide · candidate, not factory dimensions"});tools.set("torque-wrench",{name:"Torque wrench suitable for 18 N·m plug torque and lower access fasteners",source:"Factory ignition torque references; verify range"});specs.push({text:"Spark plug gap: 0.7–0.8 mm",source:plug.sourceLabel,page:plug.page},{text:"Spark plug installation: 18 N·m (13 ft-lbf)",source:plug.sourceLabel,page:plug.page});}else unavailable.push({title:"Plug part numbers, quantity, socket and torque",reason:"Verified spark plug subsection unavailable."});}
 for(const p of docs){
  if(spark&&!p.sparkOperation)continue;
  if(spark&&p.sparkOperation==="coil-install"){const s=p.facts.pageText||"";if(/\b9\.0\s*N\s*[*·]?\s*m\b/i.test(s)&&/\b7\.0\s*N\s*[*·]?\s*m\b/i.test(s))specs.push({text:"Ignition coil bolt: 9.0 N·m",source:p.sourceLabel,page:p.page},{text:"Head cover cap nut: 7.0 N·m",source:p.sourceLabel,page:p.page});}
  for(const item of p.facts.parts||[]){if(!["required","consumable"].includes(item.relationship)||p.role==="support"||(scionRearBrakes&&item.relationship==="required"))continue;if(!parts.some(x=>norm(x.name)===norm(item.name)))parts.push({name:item.name,relationship:item.relationship,source:p.sourceLabel,quantity:1,quantityEvidence:"Draft placeholder; verify actual quantity",partNumberCandidates:[...new Set((item.oem||[]).map(o=>o.partNumber).filter(Boolean))].slice(0,8)});}
  const source=p.facts.pageText||"";
  for(const tool of preciseToolEvidence(source,p.sourceLabel))if(!tools.has(norm(tool.name)))tools.set(norm(tool.name),tool);
  const addPart=(name)=>{if(!parts.some(x=>norm(x.name)===norm(name)))parts.push({name,relationship:"consumable",source:p.sourceLabel,quantity:1,quantityEvidence:"Draft placeholder; verify actual quantity"});};
  const addTool=(name)=>{if(!tools.has(name))tools.set(name,{name,source:"Suggested from "+p.sourceLabel});};
  if(/spray-type lubricant/i.test(source))addPart("Spray-type lubricant"+(/004301003/.test(source)?" (004301003 or equivalent)":""));
  if(/anti-seize compound/i.test(source))addPart("Anti-seize compound"+(/NEVER-SEEZ NSN/i.test(source)?" (NEVER-SEEZ NSN, JET LUBE SS-30 or equivalent)":""));
  if(/oxygen.*sensor.*removal/i.test(p.title))addTool("Oxygen sensor socket (verify fit)");
  if(/lift up the vehicle/i.test(source))addTool("Vehicle lift or rated jack stands");
  if(/disconnect.*(?:ground terminal|negative battery terminal)/i.test(source))addTool("Battery terminal wrench");
  if(/remove the bolts and clips/i.test(source))addTool("Trim clip removal tool and ratchet");
  if(/measure the resistance/i.test(source))addTool("Digital multimeter");
  if(p.facts.torqueSpecs?.length)addTool("Torque wrench (appropriate range)");
  for(const t of p.facts.toolDetails||[])if(!tools.has(t.id))tools.set(t.id,{name:t.name,source:p.sourceLabel});
  for(const t of p.facts.toolReferences||[])if((!scionRearBrakes||/^\d{5}-\d{5}\b/.test(t.reference))&&!tools.has(t.reference))tools.set(t.reference,{name:t.reference,source:p.sourceLabel});
  if(scionRearBrakes&&/\bdrum gauge\b/i.test(source))addTool("Brake drum gauge (or equivalent)");
  if(scionRearBrakes&&/\bneedle-nose pliers\b/i.test(source))addTool("Needle-nose pliers");
  if(scionRearBrakes&&/\blithium soap base glycol grease\b/i.test(source))addPart("Lithium soap base glycol grease (if servicing wheel cylinder)");
  if(scionRearBrakes&&/\bhigh temperature grease\b/i.test(source))addPart("High temperature grease");
  for(const w of p.facts.warnings||[])warnings.push({text:w.text,source:p.sourceLabel});
  for(const t of (spark?[]:p.facts.torqueSpecs||[]))specs.push({text:t.values.map(v=>v.value+" "+v.unit).join(" / ")+(scionRearBrakes?" · Verify fastener, applicability and SST condition in source":t.association?" · "+t.association.component+" · "+t.association.fastener:" · Verify fastener in source"),source:p.sourceLabel,page:p.page,context:t.context});
 }
 if(sections.some(s=>/oxygen.*sensor/i.test(s.component)))tools.set("OBD-II",{name:"OBD-II diagnostic scanner",source:"Suggested diagnostic verification"});
 const tasks=[{name:"Confirm diagnosis, repair scope and part fitment",source:"Preparation"},{name:"Review factory precautions and prepare tools",source:"Preparation"},...docs.filter(p=>(!spark||p.sparkOperation)&&/inspection|removal|installation|replacement|service and repair|disassembly|reassembly|bleeding|adjustment/i.test(p.title)).map(p=>({name:(scionRearBrakes?"Review applicable factory steps: ":"Review / perform: ")+p.title,source:p.sourceLabel,route:p.route})),{name:"Verify completed work and record results",source:"Verification"}];
 const specificationReview=reviewCrossDocumentTorque(docs);
 const applicabilityReview=discoverApplicabilityReferences(tree,vehicleId,text);
 return {vehicleId,scope:text,specificationReview,applicabilityReview,title:sections.map(s=>s.component).join(" + ")+(replacement?" Replacement":" Repair"),sections:sections.map(s=>s.component),documents:docs.map(p=>({id:p.id,title:p.title,sourceLabel:p.sourceLabel,sourcePath:p.sourcePath,route:p.route,role:p.role,...(spark?{originalTitle:p.originalTitle,sparkOperation:p.sparkOperation,alternateSources:p.alternateSources}:{}),steps:p.steps,structuredSteps:p.structuredSteps,pageIllustrations:p.pageIllustrations,specs:specs.filter(s=>s.page===p.page).map(s=>s.text)})),parts,tools:[...tools.values()],warnings,specs,tasks,unavailable,limitations:[...(scionRearBrakes?["The factory rear-brake section covers the full drum, shoes and wheel-cylinder overhaul. Confirm which operations apply; do not assume cylinder disassembly, hydraulic work or replacement is necessary for a shoe-only job. Review the complete factory documents and diagrams; numbered outlines are references, not an approved job-specific procedure."]:[]),"Candidate parts are not confirmed failures or verified part numbers.","Review factory diagrams, fastener assignments and procedure dependencies before work.","No prices or tool ownership verified."]};
}

function chargingReferences(tree){
 const rows=[],seen=new Set();
 function walk(n,path=[]){for(const c of n.c||[]){const trail=[...path,c.n],text=trail.join(" > "),charging=/charging system/i.test(text),exact=/^(system diagram|alternator|electrical diagrams|locations|wiring color codes|how to read connector list|disconnection of male and female connectors|electrical specifications)$/i.test(c.n),connector=/connector end view/i.test(text)&&/generator|alternator/i.test(text);
 if(c.p!==undefined&&Number.isSafeInteger(c.p)&&c.p>0&&(connector||charging&&exact&&(/diagrams|locations|specifications/i.test(text)))&&!seen.has(c.p)){seen.add(c.p);rows.push({page:c.p,title:trail.slice(-2).join(" · "),sourcePath:"/v/1/0/"+c.p});}
 if(c.c)walk(c,trail);
 }}
 walk(tree);
 const ordered=rows.sort((a,b)=>{const rank=r=>/connector end view|system diagram|electrical diagrams|charging system · alternator/i.test(r.title)?0:/locations/i.test(r.title)?1:2;return rank(a)-rank(b)||a.page-b.page;});
 const groups=new Map();
 for(const row of ordered){const key=norm(row.title);if(!groups.has(key))groups.set(key,{...row,alternateSources:[]});else groups.get(key).alternateSources.push(row);}
 return [...groups.values()].slice(0,16);
}
async function electricalReferences({vehicleId,scope,fetcher=root.fetch}){
 if(vehicleId!=="scion-xb"||!/\b(alternator|generator)\b/i.test(scope||""))return [];
 const response=await fetcher("/api/navigation/"+configs[vehicleId].tree,{credentials:"same-origin"});if(!response.ok)throw Error("Vehicle index unavailable");return chargingReferences(await response.json());
}
function orderChargingDocuments(docs){
 const rank=d=>/precaution|battery|components|exploded/i.test(d.title)?0:/removal/i.test(d.title)?1:/inspection|testing/i.test(d.title)?2:/installation/i.test(d.title)?3:/adjustment|belt/i.test(d.title)?4:5;
 return docs.map((d,i)=>({d,i})).sort((a,b)=>rank(a.d)-rank(b.d)||a.i-b.i).map(x=>x.d);
}

// Presentation-only ordering: preserve document IDs, original step keys and phase completion.
function guidedDocumentGroups(plan,phase){
 const docs=phase?.documents||[];
 if(phase?.id!=="manual-work")return [{id:"references",title:"",documents:docs}];
 const classify=d=>{
  const title=norm(d.title);
  if(/\b(precaution|precautions|battery|safety)\b/.test(title))return "prepare";
  if(/\b(components|exploded views?|component location|locations|torque specifications|mechanical specifications)\b/.test(title))return "identify";
  if(/\b(removal|disassembly)\b/.test(title)&&/\b(installation|reassembly)\b/.test(title))return "combined";
  if(/\b(removal|disassembly)\b/.test(title))return "remove";
  if(/\b(installation|reassembly)\b/.test(title))return "install";
  if(/\b(belt|tension|adjustment|technical service bulletin)\b/.test(title))return "adjust";
  if(/\b(charging|electrical|wiring|connector|inspection|testing)\b/.test(title)&&/\b(inspection|testing|wiring|connector|diagrams?|electrical specifications)\b/.test(title))return "verify";
  return "other";
 };
 const categories=[["prepare","Preparation & precautions"],["identify","Component identification & specifications"],["remove","Removal"],["combined","Combined factory procedures"],["install","Installation"],["adjust","Adjustment & applicable bulletins"],["verify","Inspection, electrical checks & verification"],["other","Additional factory references"]];
 return categories.map(([id,title])=>({id,title,documents:docs.filter(d=>classify(d)===id)})).filter(g=>g.documents.length);
}

function guidedDocumentSequence(plan,phase){
 const seen=new Set(),rows=[];
 for(const group of guidedDocumentGroups(plan,phase))for(const doc of group.documents){
  if(seen.has(doc.id))continue;seen.add(doc.id);rows.push({doc,stage:group.title,category:group.id});
 }
 return rows;
}
// Check coverage without inventing a replacement procedure or marking it verified.
// Existing stored plans use the same audit as newly generated plans.
function chargingWorkCoverage(plan){
 if(plan?.vehicleId!=="scion-xb"||!/\b(?:alternator|generator)\b/i.test([plan.scope,plan.title,...(plan.sections||[]),...(plan.documents||[]).map(d=>d.title)].join(" ")))return null;
 const docs=plan.documents||[],issues=[];
 for(const operation of ["removal","installation"]){
  const matches=docs.filter(d=>/\b(?:generator|alternator)\s*:\s*/i.test(d.title||"")&&new RegExp(":\\s*"+operation+"$","i").test(d.title||""));
  if(matches.length!==1)issues.push({operation,message:matches.length?"Multiple generator "+operation+" sources; verify applicability.":"Generator "+operation+" source missing from the plan.",documentIds:matches.map(d=>d.id)});
  else if(!(matches[0].steps||[]).length)issues.push({operation,message:"Generator "+operation+" has no extracted numbered steps. Review the complete source; the sequence is incomplete.",documentIds:[matches[0].id]});
  else {
   const steps=matches[0].steps,verb=operation==="installation"?"INSTALL":"REMOVE";
   const componentHeading=new RegExp("\\b"+verb+"\\b.*\\b(?:GENERATOR|ALTERNATOR)\\b","i");
   // A terminal reconnection alone is not evidence of generator installation.
   // Require the actual component operation, not a belt, wire or bracket-only heading.
   const main=steps.findIndex(s=>componentHeading.test(s.title||"")&&!/\b(?:BELT|WIRE|CONNECTOR|BRACKET|PULLEY|COVER|CABLE|NUT|BOLT|ADJUSTING BAR)\b/i.test(s.title||""));
   const reconnect=steps.findIndex(s=>/\b(?:CONNECT|RECONNECT)\b.*\bNEGATIVE\b/i.test(s.title||"")&&!/\bDISCONNECT\b/i.test(s.title||""));
   if(main<0)issues.push({operation,message:"Generator "+operation+" outline lacks an explicit generator assembly operation. Review the full source; extracted headings may be incomplete.",documentIds:[matches[0].id]});
   else if(operation==="installation"&&reconnect>=0&&reconnect<main)issues.push({operation,message:"Battery reconnection precedes the generator installation heading. Review the original procedure before restoring power.",documentIds:[matches[0].id]});
  }
 }
 return {issues,status:issues.length?"review-required":"outline-present",limitations:"Numbered headings do not establish complete substep coverage or a safe cross-document sequence."};
}
// Keep safety and all existing sources accessible. This is a UI focus filter, not an applicability or execution decision.
function guidedPrimaryDocumentSequence(plan,phase){
 const spark=sparkCoverage(plan);if(spark&&phase?.id==="manual-work")return spark.complete?spark.work.map(doc=>({doc,stage:doc.sparkOperation==="coil-remove"?"Access":doc.sparkOperation==="coil-install"?"Restore access":"Spark plug removal and installation",category:"combined"})):[];
 const all=guidedDocumentSequence(plan,phase);
 if(phase?.id==="readiness"){
  return all.filter(({doc})=>/\b(precaution|precautions|safety|battery|tools and equipment)\b/i.test(doc.title||""));
 }
 if(phase?.id!=="manual-work")return all;
 const primary=all.filter(({doc,category})=>["remove","combined","install","adjust"].includes(category)&&!/\b(bulletins?|tsb)\b/i.test(doc.title||""));
 // Replacement of a complete generator is not an overhaul of its internals.
 // Linked supporting pages remain available through the parent step, not a second
 // mandatory execution of every operation (some checks occur after startup).
 if(plan?.vehicleId==="scion-xb"&&/\b(?:alternator|generator)\b/i.test(plan.scope||"")&&/\b(?:replac\w*|chang\w*)\b/i.test(plan.scope||"")){
  const component=primary.filter(({doc})=>/\b(?:generator|alternator)\s*:\s*(?:removal|installation)\s*$/i.test(doc.title||""));
  if(component.length===2&&component.some(({doc})=>/:\s*removal$/i.test(doc.title))&&component.some(({doc})=>/:\s*installation$/i.test(doc.title))){
   const linked=new Set(component.flatMap(({doc})=>(doc.structuredSteps||[]).filter(s=>s.source?.documentId===doc.id&&s.source?.route===doc.route).flatMap(s=>(s.references||[]).filter(r=>Number.isSafeInteger(r.page)&&r.page>0&&r.route===String(doc.route||"").replace(/\d+$/,String(r.page))).map(r=>r.route))));
   return primary.filter(({doc})=>!/\b(?:generator|alternator)\s*:\s*(?:disassembly|reassembly)\s*$/i.test(doc.title||"")&&!linked.has(doc.route));
  }
 }
 // Unknown repair types, or missing operation sources: do not hide the available evidence.
 return primary.length?primary:all;
}
// Phase templates organize evidence; they do not replace factory instructions.
function buildGuidedPhases(plan){
 if(!plan||!Array.isArray(plan.documents)||(!plan.documents.length&&!scionSparkReplacement(plan.vehicleId,plan.scope)))return [];
 const charging=plan.vehicleId==="scion-xb"&&/\b(alternator|generator)\b/i.test([plan.scope,...(plan.sections||[])].join(" "));
 const docs=charging?orderChargingDocuments(plan.documents):plan.documents,component=docs.filter(d=>d.role==="component"),support=docs.filter(d=>d.role==="support");
 const match=(arr,re)=>arr.filter(d=>re.test(d.title));
 const phase=(id,title,detail,refs,critical=false)=>({id,title,detail,critical,documents:[...new Map(refs.map(d=>[d.id,d])).values()]});
 // Scope identification for Scion rear drum brakes uses the factory component diagram.
 const rearDrum=plan.vehicleId==="scion-xb"&&rearBrakeScope(plan.scope)&&component.some(d=>rearBrakeComponent(String(d.title||"").split(":")[0]));
 const diagrams=component.filter(d=>/:\s*components$/i.test(d.title)&&(!rearDrum||rearBrakeComponent(String(d.title||"").split(":")[0])));
 // Prefer component identification per component; retain inspection for those with no diagram.
 const titleGroup=d=>norm(String(d.title||"").split(":")[0]);
 const covered=new Set(diagrams.map(titleGroup));
 const scopeRefs=[...diagrams,...match(component,/inspection|testing/i).filter(d=>!covered.has(titleGroup(d)))];
 const phases=[phase("scope","Confirm repair scope","Confirm the diagnosis, selected components and VIN-specific fitment. Do not buy or replace parts based on search matches alone.",scopeRefs,true),
 phase("readiness","Prepare parts and equipment","Verify all required parts and tools are available. Read all applicable warnings and supporting procedures before starting.",docs,true)];
 const oxygen=plan.vehicleId==="subaru-crosstrek"&&plan.sections?.length&&plan.sections.every(n=>/oxygen.*sensor/i.test(n));
 const battery=match(support,/note: battery/i),access=match(support,/under cover.*removal/i),close=match(support,/under cover.*installation/i);
 const remove=match(component,/: removal$/i),install=match(component,/: installation$/i),inspect=match(component,/: inspection$/i);
 if(oxygen&&battery.length&&access.length&&close.length&&remove.length===plan.sections.length&&install.length===plan.sections.length&&inspect.length===plan.sections.length){
  phases.push(phase("isolate","Isolate and support vehicle","Record diagnostic data before disconnecting power. Let the exhaust cool. Follow the factory battery precautions and safely support the vehicle.",[...battery,...remove],true),
  phase("access","Gain access","Follow the Crosstrek front under cover removal procedure. Never work beneath a vehicle supported only by a jack.",access,true),
  phase("remove","Remove selected sensors","Follow the selected sensor removal pages. Shared preparation has already been covered; verify each factory instruction and connector location.",remove,true),
  phase("inspect","Inspect sensors and connections","Use the inspection procedures to check damage and applicable resistance values. A resistance test alone does not prove sensor function.",inspect),
  phase("install","Install selected sensors","Follow each installation procedure. Verify thread compound instructions, torque and harness routing. Defer shared undercover and battery reconnection until both selected sensors are installed.",install,true),
  phase("reassemble","Restore access and power","Follow undercover installation and applicable battery reconnection and initialization instructions. Confirm the vehicle is safely lowered.",[...close,...battery],true));
 }else{
  // Unverified job sequences must not be presented as a prescribed factory order.
  const spark=sparkCoverage(plan);
  if(spark)phases.push(phase("manual-work",spark.complete?"Review factory-supported spark plug replacement":"Factory replacement sequence unavailable",spark.complete?"Review the exact coil access, spark plug subsection and reassembly sources. Diagnostics are not part of replacement. Confirm actual tool fitment before work.":"Inspection criteria are reference only. Regenerate or review the exact replacement evidence; do not execute these pages as a replacement.",spark.complete?spark.work:[],true));else phases.push(phase("manual-work","Perform verified factory procedure","Use these linked component and support documents to establish the correct procedure sequence for this repair. Confirm dependencies, variants and fastener assignments in the manual; this plan does not infer a safe disassembly or installation order.",docs,true));
 }
 phases.push(phase("verify","Verify repair and record outcome","Perform appropriate post-repair checks. Record results, installed parts, mileage and actual costs in the Garage project; marking this phase complete does not create a service record.",[...battery,...inspect],true));
 return phases;
}
// Review legacy extraction against freshly resolved factory sources. Never replace procedures or reorder checklist IDs silently.
function reviewToolRecovery(oldPlan,newPlan){
 if(!oldPlan||!newPlan||oldPlan.vehicleId!==newPlan.vehicleId||norm(oldPlan.scope)!==norm(newPlan.scope))throw Error("Repair scope or vehicle changed.");
 if(oldPlan.unavailable?.length||newPlan.unavailable?.length)throw Error("Complete factory sources are required for recovery.");
 const identity=d=>JSON.stringify([d.id,d.route,d.sourceLabel]);
 const oldDocs=(oldPlan.documents||[]).map(identity).sort(),newDocs=(newPlan.documents||[]).map(identity).sort();
 if(!oldDocs.length||JSON.stringify(oldDocs)!==JSON.stringify(newDocs))throw Error("Factory document coverage changed; review manually.");
 const key=t=>JSON.stringify([norm(t.name),t.source]);
 const fresh=new Set((newPlan.tools||[]).map(key)),oldTools=oldPlan.tools||[],oldKeys=new Set(oldTools.map(key));
 // Only remove legacy single-token prose unsupported by fresh extraction. Other differences require separate review.
 const removed=oldTools.flatMap((t,i)=>!fresh.has(key(t))&&/^[a-z]+$/i.test(String(t.name||"").trim())&&!/^Suggested/.test(t.source||"")?[{index:i,...t}]:[]);
 const omitted=new Set(removed.map(t=>t.index));
 const retained=oldTools.flatMap((t,i)=>omitted.has(i)?[]:[{oldIndex:i,tool:t}]);
 return {removed,retained,additional:(newPlan.tools||[]).filter(t=>!oldKeys.has(key(t)))};
}
function applyToolRecovery(plan,checks,review){
 const next={...(checks||{})};for(const k of Object.keys(next))if(/^tool-\d+$/.test(k))delete next[k];
 review.retained.forEach((r,i)=>{if(Object.prototype.hasOwnProperty.call(checks||{},"tool-"+r.oldIndex))next["tool-"+i]=checks["tool-"+r.oldIndex];});
 return {plan:{...plan,tools:[...review.retained.map(r=>r.tool),...review.additional]},checks:next};
}
// Re-read only the exact saved factory pages; never regenerate parts, tasks or scope.
// Match durable operation/substep identities exactly, including source text and order.

// Read-only dependency discovery. A reference is evidence, not an instruction to execute its entire target page.
async function resolveFactoryDependencies(plan,{fetcher=root.fetch,engine=root.LifeOSRepairEngine,maxDepth=4,maxPages=24}={}){
 const cfg=configs[plan?.vehicleId];
 if(!cfg||!engine?.extractFactoryListSteps||!engine?.extractProcedure||!Array.isArray(plan.documents))throw Error("Factory dependency review unavailable.");
 if(!Number.isSafeInteger(maxDepth)||maxDepth<1||maxDepth>6||!Number.isSafeInteger(maxPages)||maxPages<1||maxPages>48)throw Error("Invalid dependency review bounds.");
 const routeFor=p=>"#/v/"+cfg.vi+"/0/"+p;
 const validRoute=route=>{const m=new RegExp("^#/v/"+cfg.vi+"/0/(\\d+)$").exec(route||"");return m&&Number.isSafeInteger(+m[1])&&+m[1]>0?+m[1]:null;};
 const cache=new Map(),nodes=new Map(),edges=[],seenEdges=new Set(),issues=[];
 let reads=0;
 const load=async page=>{
  if(cache.has(page))return cache.get(page);
  if(reads>=maxPages)return {status:"page-limit"};
  reads++;
  const route=routeFor(page),url="/m/"+[cfg.manual,cfg.folder,"pages",page+".html"].map(encodeURIComponent).join("/");
  let node;
  try{
   const response=await fetcher(url,{credentials:"same-origin"});if(!response.ok)throw Error("Source unavailable");
   const html=mainHtml(await response.text()),facts=engine.extractProcedure(html);
   if(!facts.title||facts.title==="Manual procedure")throw Error("Missing factory title");
   const saved=plan.documents.filter(d=>d.route===route);
   if(saved.length>1||saved.length===1&&norm(saved[0].title)!==norm(facts.title))throw Error("Saved source identity ambiguous or changed");
   const id="dependency-"+cfg.vi+"-"+page,steps=engine.extractFactoryListSteps(html);
   node={status:steps.length?"source-read":"full-page-review",page,route,title:facts.title,steps:structuredFactorySteps(steps,{id,page,route,title:facts.title,sourceLabel:"Factory manual #"+page},engine),executionEnabled:false};
   nodes.set(page,node);
  }catch(e){node={status:"unavailable",page,route};}
  cache.set(page,node);return node;
 };
 const walk=async(doc,depth,ancestors)=>{
  for(const step of doc.steps||[])for(const ref of step.references||[]){
   const key=JSON.stringify([doc.route,step.number,step.title,ref.route,ref.label]);
   if(seenEdges.has(key))continue;seenEdges.add(key);
   const edge={from:doc.route,stepNumber:step.number,stepTitle:step.title,to:ref.route,label:ref.label,page:ref.page,depth,executionEnabled:false};
   edges.push(edge);
   if(!Number.isSafeInteger(ref.page)||ref.page<1||ref.route!==routeFor(ref.page)){edge.status="invalid-reference";}
   else if(ancestors.has(ref.page)){edge.status="cycle";}
   else if(depth>maxDepth){edge.status="depth-limit";}
   else{
    const node=await load(ref.page);edge.status=node.status;
    if(node.status==="source-read")await walk(node,depth+1,new Set([...ancestors,ref.page]));
   }
   if(edge.status!=="source-read")issues.push({from:edge.from,to:edge.to,status:edge.status});
  }
 };
 for(const doc of plan.documents){
  const page=validRoute(doc.route);
  if(!page||doc.sourcePath!==doc.route.slice(1)){issues.push({from:doc.route,status:"invalid-source"});continue;}
  const steps=(doc.structuredSteps||[]).filter(s=>s.source?.documentId===doc.id&&s.source?.route===doc.route);
  await walk({route:doc.route,steps},1,new Set([page]));
 }
 return {vehicleId:plan.vehicleId,nodes:[...nodes.values()],edges,issues,reads,status:issues.length?"review-required":"references-discovered",executionEnabled:false};
}
function assertFactoryHistoryCompatible(oldDocs,newDocs,recorded={},recordedSubsteps={},recordedLinks={}){
 const index=docs=>{const parents=new Map(),subs=new Map(),links=new Map();
  for(const doc of docs||[])for(const [i,step] of (doc.steps||[]).filter(s=>Number.isFinite(Number(s.number))&&String(s.title||"").trim()).entries()){
   const key=JSON.stringify([doc.id,i,step.number,step.title]);
   const matches=(doc.structuredSteps||[]).filter(s=>Number(s.number)===Number(step.number)&&s.title===step.title&&s.source?.documentId===doc.id&&s.source?.route===doc.route);
   const evidence=matches.length===1?matches[0]:null;
   parents.set(key,{route:doc.route,detail:evidence?.detail||null,substeps:(evidence?.substeps||[]).map(s=>[s.label,s.detail]),references:(evidence?.references||[]).map(r=>[r.page,r.label])});
   for(const [j,sub] of (evidence?.substeps||[]).entries())subs.set(JSON.stringify([key,j,sub.label,sub.detail]),{parentKey:key,route:doc.route,images:sub.images||[],references:sub.references||[]});
   for(const ref of evidence?.references||[]){
    if(!Number.isSafeInteger(ref.page)||ref.page<1||ref.route!==String(doc.route||"").replace(/\d+$/,String(ref.page)))continue;
    const targets=(docs||[]).filter(d=>d.route===ref.route);
    const target=targets.length===1?targets[0]:null;
    // No saved target evidence means compatibility cannot be established.
    if(!target?.structuredSteps?.length)continue;
    links.set(JSON.stringify([key,ref.route,ref.label]),{parent:parents.get(key),target:{id:target.id,route:target.route,title:target.title,steps:target.steps,structuredSteps:target.structuredSteps}});
   }
  }
  return {parents,subs,links};
 };
 const old=index(oldDocs),fresh=index(newDocs);
 const unchanged=(a,b,k)=>a.has(k)&&b.has(k)&&JSON.stringify(a.get(k))===JSON.stringify(b.get(k));
 if(Object.keys(recorded).some(k=>!unchanged(old.parents,fresh.parents,k)))throw Error("A recorded operation no longer matches the factory outline or its evidence. Manual reconciliation required; history unchanged.");
 if(Object.keys(recordedSubsteps).some(k=>!unchanged(old.subs,fresh.subs,k)))throw Error("A recorded substep no longer matches the factory evidence. Manual reconciliation required; history unchanged.");
 if(Object.keys(recordedLinks).some(k=>!unchanged(old.links,fresh.links,k)))throw Error("A recorded linked procedure has changed or lacks comparable saved target evidence. Manual reconciliation required; history unchanged.");
}

 // A changed outline cannot silently inherit physical completion. Archive the original
 // evidence and reopen confirmation, without touching any resource or service ledger.
 function reconcileFactoryProgress(oldPlan,newPlan,execution,at){
  if(!oldPlan||!newPlan||oldPlan.vehicleId!==newPlan.vehicleId||oldPlan.scope!==newPlan.scope||JSON.stringify(oldPlan.documents.map(d=>[d.id,d.route,d.sourcePath]))!==JSON.stringify(newPlan.documents.map(d=>[d.id,d.route,d.sourcePath])))throw Error("Factory source identities changed; reconciliation unavailable.");
  const prior=execution||{},keys=["factoryStepChecks","factorySubstepChecks","factoryLinkedChecks"];
  if(prior.timerStartedAt)throw Error("Stop the work timer before factory reconciliation.");
  const completed=Object.fromEntries(Object.entries(prior.completed||{}).filter(([k])=>!["scope","readiness"].includes(k)));
  const changed=JSON.stringify(oldPlan.documents)!==JSON.stringify(newPlan.documents);
  const requiresReview=changed&&(Object.keys(completed).length>0||keys.some(k=>Object.keys(prior[k]||{}).length)||Object.keys(prior.factoryDeferredChecks||{}).length>0);
  if(!requiresReview)return {requiresReview:false,execution};
  const next=JSON.parse(JSON.stringify(prior)),record={recordedAt:at,reason:"Factory outline refreshed; physical confirmations require reconciliation",completed:JSON.parse(JSON.stringify(completed)),documents:JSON.parse(JSON.stringify(oldPlan.documents))};
  for(const k of keys){record[k]=JSON.parse(JSON.stringify(prior[k]||{}));next[k]={};}
  record.factoryDeferredChecks=JSON.parse(JSON.stringify(prior.factoryDeferredChecks||{}));
  next.factoryDeferredChecks=Object.fromEntries(Object.entries(record.factoryDeferredChecks).map(([k,v])=>{const {result,completedAt,...rest}=v;return [k,{...rest,status:"pending",reconciliationRequired:true}];}));
  next.completed=Object.fromEntries(Object.entries(prior.completed||{}).filter(([k])=>["scope","readiness"].includes(k)));
  next.factoryReconciliationHistory=[...(next.factoryReconciliationHistory||[]),record];next.status="in-progress";next.updatedAt=at;
  return {requiresReview:true,execution:next,archivedCount:keys.reduce((n,k)=>n+Object.keys(record[k]).length,0),reopenedPhases:Object.keys(completed)};
 }
async function refreshSavedFactorySteps(plan,{fetcher=root.fetch,engine=root.LifeOSRepairEngine,recorded={},recordedSubsteps={},recordedLinks={}}={}){
 const cfg=configs[plan?.vehicleId];if(!cfg||!engine||!plan.documents?.length)throw Error("Saved factory plan unavailable.");
 const documents=[],changes=[];
 if(scionSparkReplacement(plan.vehicleId,plan.scope)){
  if(!sparkCoverage(plan)?.complete)throw Error("Older inspection-only spark plug plan needs a newly reviewed replacement plan; recorded history is retained.");
  const fresh=await generate({vehicleId:plan.vehicleId,scope:plan.scope,fetcher,engine});
  if(!sparkCoverage(fresh)?.complete)throw Error("Fresh spark plug replacement evidence is incomplete.");
  const identity=d=>JSON.stringify([d.id,d.route,d.title,d.originalTitle,d.sparkOperation]);
  if(JSON.stringify(plan.documents.map(identity))!==JSON.stringify(fresh.documents.map(identity)))throw Error("Spark plug source identity changed; review replacement plan manually.");
  for(let i=0;i<plan.documents.length;i++){
   const old=plan.documents[i],next=fresh.documents[i];
   documents.push({...old,steps:next.steps,structuredSteps:next.structuredSteps,pageIllustrations:next.pageIllustrations,alternateSources:next.alternateSources});
   if(JSON.stringify(old.structuredSteps||[])!==JSON.stringify(next.structuredSteps||[]))changes.push({id:old.id,title:old.title,before:old.steps?.length||0,after:next.steps.length,substeps:next.structuredSteps.reduce((n,s)=>n+(s.substeps?.length||0),0)});
  }
  assertFactoryHistoryCompatible(plan.documents,documents,recorded,recordedSubsteps,recordedLinks);
  return {plan:{...plan,documents},changes};
 }
 for(const doc of plan.documents){
  const match=new RegExp("^#/v/"+cfg.vi+"/0/(\\d+)$").exec(doc.route||"");
  if(!match||doc.sourcePath!==doc.route.slice(1))throw Error("Saved source identity requires manual review: "+doc.title);
  const page=Number(match[1]);if(!Number.isSafeInteger(page)||page<1)throw Error("Invalid saved factory page.");
  const url="/m/"+[cfg.manual,cfg.folder,"pages",page+".html"].map(encodeURIComponent).join("/");
  const response=await fetcher(url,{credentials:"same-origin"});if(!response.ok)throw Error("Factory source unavailable: "+doc.title);
  const html=mainHtml(await response.text()),facts=engine.extractProcedure(html);
  if(norm(facts.title)!==norm(doc.title))throw Error("Factory title changed; review source: "+doc.title);
  const steps=engine.extractFactoryListSteps(html);
  if(!steps.length&&(doc.steps?.length||/:\s*(removal|installation|disassembly|reassembly)\s*$/i.test(doc.title)))throw Error("Numbered outline unavailable: "+doc.title);
  const next={...doc,steps:steps.map(s=>({number:s.number,title:s.title})),structuredSteps:structuredFactorySteps(steps,{...doc,page},engine)};
  if(JSON.stringify(doc.steps||[])!==JSON.stringify(next.steps)||JSON.stringify(doc.structuredSteps||[])!==JSON.stringify(next.structuredSteps))changes.push({id:doc.id,title:doc.title,before:doc.steps?.length||0,after:next.steps.length,substeps:next.structuredSteps.reduce((n,s)=>n+(s.substeps?.length||0),0)});
  documents.push(next);
 }
 assertFactoryHistoryCompatible(plan.documents,documents,recorded,recordedSubsteps,recordedLinks);
 const next={...plan,documents};const audit=chargingWorkCoverage(next);
 if(audit?.issues.length)throw Error("Factory sequence still incomplete: "+audit.issues.map(i=>i.message).join(" "));
 return {plan:next,changes};
}

/* User-reviewed supplemental guide: a source map, never executable instructions. */
function guideFactoryRows(plan){
 const spark=sparkCoverage(plan);if(spark&&!spark.complete)return [];
 const rows=[];
 for(const doc of (spark?spark.work:plan?.documents||[])){
  if(typeof doc?.id!=="string"||!new RegExp("^#/v/"+configs[plan.vehicleId]?.vi+"/0/[1-9]\\d*$").test(doc.route||"")||doc.sourcePath!==doc.route.slice(1))continue;
  for(const step of doc.structuredSteps||[]){
   if(step.source?.documentId!==doc.id||step.source?.route!==doc.route||!Number.isSafeInteger(Number(step.number))||!step.title)continue;
   const key=JSON.stringify([doc.route,Number(step.number),String(step.title)]),excerpt=String(step.detail||step.instruction||step.title).slice(0,4000);
   rows.push({key,label:String(doc.sourceLabel||doc.route)+" · "+doc.title+" · "+step.number+". "+step.title,route:doc.route,excerpt});
  }
 }
 const counts=new Map();for(const row of rows)counts.set(row.key,(counts.get(row.key)||0)+1);
 return rows.filter(row=>counts.get(row.key)===1).slice(0,300);
}
function guideDraftFromOutline(title,url,outline){
 title=String(title||"").trim();url=String(url||"").trim();
 let parsed;try{parsed=new URL(url);}catch{}
 if(!title||title.length>180||url.length>2000||parsed?.protocol!=="https:"||parsed.username||parsed.password)throw Error("Enter a guide title and a public HTTPS reference URL without credentials.");
 const lines=String(outline||"").split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 if(!lines.length||lines.length>30||lines.some(s=>s.length>600))throw Error("Paste 1–30 short, technician-summarized steps (one per line, up to 600 characters).");
 return {title,url:parsed.href,rows:lines.map(text=>({text,factoryKey:"",status:"unresolved",note:""}))};
}
function reviewedGuideForPlan(plan,draft,reviewedAt){
 if(!configs[plan?.vehicleId]||!plan.scope)throw Error("Prepare the vehicle-specific factory plan first.");
 if(!Array.isArray(draft?.rows)||!draft.rows.length||draft.rows.length>30)throw Error("Review the supplemental outline first.");
 const base=guideDraftFromOutline(draft.title,draft.url,draft.rows.map(r=>r.text).join("\n"));
 if(base.rows.length!==draft.rows.length)throw Error("Outline has an empty or malformed step.");
 const factory=guideFactoryRows(plan);
 const rows=base.rows.map((row,i)=>{
  const item=draft.rows[i],status=String(item.status||""),note=String(item.note||"").trim(),key=String(item.factoryKey||"");
  const source=factory.find(f=>f.key===key);
  if(!["unresolved","match","conflict"].includes(status)||note.length>1000||(status!=="unresolved"&&(!source||!note))||key&&!source)throw Error("For each match or discrepancy, select the exact factory step and record the review note. Leave unknowns unresolved.");
  return {...row,status,note,factory:source?{...source}:null};
 });
 return {version:1,vehicleId:plan.vehicleId,scope:norm(plan.scope),title:base.title,url:base.url,rows,reviewedAt:String(reviewedAt),review:"reference-only",executionEnabled:false};
}
function guideMatchesPlan(guide,plan){
 if(guide?.version!==1||guide.vehicleId!==plan?.vehicleId||guide.scope!==norm(plan?.scope)||!Array.isArray(guide.rows))return false;
 try{
  const factory=guideFactoryRows(plan);
  const checked=reviewedGuideForPlan(plan,{title:guide.title,url:guide.url,rows:guide.rows.map(row=>({text:row.text,status:row.status,note:row.note,factoryKey:row.factory?.key||""}))},guide.reviewedAt);
  return checked.rows.every((row,i)=>JSON.stringify(row.factory)===JSON.stringify(guide.rows[i].factory));
 }catch{return false;}
}
function guideReadback(plan){
 const saved=plan?.reviewedGuide;if(!saved)return null;
 // Preserve a stale guide as history, but never adopt it for current work.
 return {...JSON.parse(JSON.stringify(saved)),executionEnabled:false,current:guideMatchesPlan(saved,plan)};
}

/* Read-only preparation packet. It preserves evidence identities and never
   converts candidates, external tips or source order into approved work. */
/* A reviewed owner photo is a supplemental local visual, never factory evidence.
   Require exact vehicle, repair scope, canonical page/step, and source text identity. */
function stepPhotoBinding(plan,doc,step){
 if(!plan||!configs[plan.vehicleId]||needsSparkRegeneration(plan)||!doc||!step||doc.role==="support"||!Number.isSafeInteger(Number(step.number))||Number(step.number)<1)return null;
 if(!new RegExp("^#/v/"+configs[plan.vehicleId].vi+"/0/[1-9]\\d*$").test(doc.route||"")||doc.sourcePath!==doc.route.slice(1)||!arrStep(plan.documents).some(d=>d.id===doc.id&&d.route===doc.route&&d.title===doc.title))return null;
 const matches=arrStep(doc.structuredSteps).filter(x=>Number(x.number)===Number(step.number)&&x.title===step.title&&x.source?.documentId===doc.id&&x.source?.route===doc.route);
 if(matches.length!==1)return null;
 const exact=matches[0];
 return JSON.stringify([1,plan.vehicleId,String(plan.scope||""),doc.id,doc.route,doc.title,Number(step.number),step.title,exact.detail||"",arrStep(exact.images),arrStep(exact.substeps).map(sub=>[sub.label,sub.detail,arrStep(sub.images)])]);
}
function arrStep(value){return Array.isArray(value)?value:[];}
function reviewedStepPhoto(binding,rows){
 if(!binding)return null;const matches=arrStep(rows).filter(r=>r&&r.binding===binding&&r.reviewed===true&&r.provenance==="owner-supplied-authorized"&&typeof r.reviewedAt==="string"&&Number.isFinite(Date.parse(r.reviewedAt))&&typeof r.data==="string"&&r.data.length<=180000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(r.data));
 return matches.length===1?matches[0]:null;
}
function buildPreparationPacket(plan,history=null,readiness=null){
 if(!plan||!configs[plan.vehicleId])return null;
 const copy=value=>JSON.parse(JSON.stringify(value));
 const arr=value=>Array.isArray(value)?value:[];
 const staleSpark=needsSparkRegeneration(plan),knownAliases=new Set([3737,4851,9054,9394]);let knownSeen=false;
 const docs=arr(plan.documents).filter(d=>d&&d.id&&d.title&&
  new RegExp("^#/v/"+configs[plan.vehicleId].vi+"/0/[1-9]\\d*$").test(d.route||"")&&
  d.sourcePath===d.route.slice(1)).filter(d=>{
  if(!staleSpark||norm(d.title)!=="spark plugs"||!knownAliases.has(Number(d.route.split("/").at(-1)))||arr(d.steps).length||arr(d.pageIllustrations).length)return true;
  if(knownSeen)return false;knownSeen=true;return true;
 });
 const phases=buildGuidedPhases({...plan,documents:docs});
 const overview=phases.filter(p=>!["scope","readiness"].includes(p.id)).map(p=>({
  id:p.id,title:p.title,detail:p.detail,critical:p.critical,
  documents:guidedPrimaryDocumentSequence(plan,p).filter(r=>docs.includes(r.doc)).map(({doc})=>({
   id:doc.id,title:doc.title,sourcePath:doc.sourcePath,
   steps:arr(doc.steps).map(s=>{
    const matches=arr(doc.structuredSteps).filter(x=>Number(x.number)===Number(s.number)&&x.title===s.title&&x.source?.documentId===doc.id&&x.source?.route===doc.route);
    const detail=matches.length===1?matches[0]:null;
    return {number:s.number,title:s.title,photoBinding:history?null:stepPhotoBinding(plan,doc,s),detail:detail?.detail||"",substeps:arr(detail?.substeps).map(x=>({label:x.label,detail:x.detail})),sourceReview:detail?"candidate":"original-page-review",brief:history?null:stepEvidenceBrief(plan,doc,s),relatedFigure:history?null:relatedFactoryFigureForStep(plan,doc,s)};
   })
  }))
 }));
 const references=docs.map(d=>({id:d.id,title:d.title,sourceLabel:d.sourceLabel,sourcePath:d.sourcePath,
  figures:(()=>{const step=arr(d.structuredSteps).filter(s=>s.source?.documentId===d.id&&s.source?.route===d.route).flatMap(s=>[s,...arr(s.substeps)].flatMap((x,index)=>arr(x.images).filter(f=>typeof f==="string"&&f.trim()).map(f=>({step:s.title,number:s.number,instructionIndex:index?index-1:null,instructionLabel:index?x.label||String(index):null,src:f}))));return [...step,...arr(d.pageIllustrations).filter(f=>typeof f==="string"&&f.trim()&&!step.some(x=>x.src===f)).map(src=>({step:"Original page illustration — verify context",number:null,src}))];})()
 }));
 for(const phase of overview)for(const doc of phase.documents)for(const step of doc.steps){const r=step.relatedFigure;if(!r)continue;let source=references.find(x=>x.id===r.id);if(!source){source={id:r.id,title:r.title,sourceLabel:r.sourceLabel,sourcePath:r.sourcePath,figures:[]};references.push(source);}if(!source.figures.some(f=>f.src===r.src))source.figures.push({step:r.label,number:null,instructionIndex:null,src:r.src});}
 const parts=staleSpark?[]:arr(plan.parts).filter(x=>x&&x.name),materials=parts.filter(x=>x.relationship==="consumable");
 const gaps=[];
 if(!docs.length||docs.length!==arr(plan.documents).length||arr(plan.unavailable).length)gaps.push("Factory source coverage requires review.");if(scionSparkReplacement(plan.vehicleId,plan.scope)){if(!sparkCoverage(plan).complete)gaps.push("Spark plug removal and installation evidence is incomplete; inspection-only references are not executable.");gaps.push("10 mm and drive sizes come from the vehicle-specific professional guide, not factory dimensions. Extension length remains unspecified; verify actual fit.");}
 if(!parts.length)gaps.push("Parts and materials have not been established.");
 if(!arr(plan.tools).length)gaps.push("Tool requirements have not been established.");
 if(!arr(plan.specs).length)gaps.push("No torque evidence extracted; check applicability in the original source.");
 if(!references.some(r=>r.figures.length))gaps.push("Illustration evidence not mapped; review original factory pages.");
 return copy({version:1,staleSpark,vehicleId:plan.vehicleId,title:plan.title||plan.scope||"Repair",scope:plan.scope||"",
  review:"candidate",executionEnabled:false,readiness:readiness&&!staleSpark?{items:arr(readiness.items).filter(i=>i.kind==="part"||i.kind==="tool").map(i=>({kind:i.kind,name:i.name,detail:i.detail,quantity:i.quantity??null,partNumber:i.partNumber||"",unit:i.unit||"",inventoryMatch:!!i.inventoryMatch}))}:null,history:history?{status:history.status||"",date:history.date||"",mileage:history.mileage??null,notes:history.notes||"",parts:arr(history.parts).map(p=>({name:String(p.name||p.description||"Recorded part"),quantity:p.consumedQuantity??p.usedQuantity??null,unit:String(p.unit||"")}))}:null,overview,parts:parts.filter(x=>x.relationship!=="consumable"),materials,
  tools:staleSpark?[]:arr(plan.tools),torques:(staleSpark?[]:arr(plan.specs)).map(x=>({...x,review:"candidate",executionEnabled:false})),
  ownerPreparation:arr(plan.ownerPreparation).filter(x=>x&&typeof x.name==="string"&&typeof x.category==="string"&&typeof x.unit==="string"&&Number.isSafeInteger(x.quantity)&&x.quantity>0).map(x=>({name:x.name,category:x.category,quantity:x.quantity,unit:x.unit,note:String(x.note||"")})),warnings:staleSpark?arr(plan.warnings).filter(w=>!/^Factory manual #(3737|4851|9054|9394)$/.test(w.source||"")||w.source===docs.find(d=>norm(d.title)==="spark plugs")?.sourceLabel):arr(plan.warnings),references,gaps,jobProfile:scionOilMissionProfile(plan),externalReview:supplementalGuideReview(plan),reviewedGuide:guideReadback(plan),printReview:{status:"not-generated"}});
}

/* Curated, vehicle-scoped findings only; review actual configuration and factory
   evidence before applying any finding. No web requests or new work records. */
function scionOilMissionProfile(plan){
 if(plan?.vehicleId!=="scion-xb")return null;
 const scope=norm(plan.scope||plan.title||"");
 if(!/\b(?:engine oil|oil change|oil filter)\b/.test(scope)||/\b(?:transmission|differential|cvt|gear oil|oil pump|oil pressure|oil pan replacement)\b/.test(scope))return null;
 return {vehicle:"2006 Scion xB · 1NZ-FE 1.5L",review:"candidate",executionEnabled:false,
  specs:[{label:"Oil grade",value:"SAE 5W-30"},{label:"Refill with filter",value:"3.9 US qt / 3.7 L (reference)"},{label:"Filter",value:"Spin-on · Toyota 90915-YZZN1 catalog reference"},{label:"Drain plug",value:"28 ft-lb / 37.5 N·m"},{label:"Filter torque",value:"13 ft-lb / 17.2 N·m"}],
  materials:["Engine oil (SAE 5W-30; verify label and quantity)","Spin-on oil filter (confirm fitment)","New drain plug gasket","Used-oil container and absorbent wipes"],
  checkpoints:["Confirm current odometer, service due status and inventory fitment.","Review original factory lift/support guidance before going under the vehicle; never rely on a jack alone.","Review drain plug and oil filter removal, then confirm old filter gasket is not left on the mounting surface.","Review installation and refill procedure; use the dipstick to confirm the actual level, not a fixed quantity counter.","Verify leaks and oil level, reset maintenance reminder using the applicable owner's manual, and arrange used oil/filter recycling."],
  notice:"Reference only. Verify actual 1NZ-FE configuration, factory diagrams, fasteners and fill level; no generated lifting-point geometry or cartridge instructions."};
}

/* Reusable cross-reference resolver. Related pages are evidence only, never
   added to the executable sequence. Identical parsed step text can match
   across the selected vehicle's loaded documents without a handwritten guide.
   A reviewed mapping is used only where different factory wording was checked. */
const reviewedRelatedFigures=Object.freeze([{
 vehicleId:"scion-xb",documentId:"factory-1-3366",route:"#/v/1/0/3366",heading:"remove no 2 cylinder head cover",requiredText:/\b4\s+(?:cap\s+)?nuts\b/i,
 reference:{id:"factory-1-2726",sourcePath:"/v/1/0/2726",title:"Timing Chain: Removal",sourceLabel:"Factory manual #2726",src:"../images/G04226797.gif",label:"Fig. 1 · Removing upper engine cover",annotation:{width:868,height:639,outline:"M134 232 Q132 199 153 182 L227 157 L308 134 Q342 128 381 139 L704 260 L710 275 L687 322 L659 317 Q644 281 619 291 L578 313 L568 347 L553 349 L519 311 Q487 313 494 381 L459 387 L411 429 L399 431 L365 411 L359 381 L339 372 L197 305 L187 282 L164 277 L153 254 L137 250 Z",points:[[337,166],[452,213],[160,268],[359,365]]}}
}]);
function relatedFactoryFigureForStep(plan,doc,step){
 if(!stepPhotoBinding(plan,doc,step))return null;
 const detailFor=(d,s)=>arrStep(d.structuredSteps).filter(x=>Number(x.number)===Number(s.number)&&x.title===s.title&&x.source?.documentId===d.id&&x.source?.route===d.route);
 const textOfStep=x=>[x.detail,...arrStep(x.substeps).map(y=>y.detail)].filter(Boolean).join(" ");
 const orig=detailFor(doc,step);if(orig.length!==1)return null;
 const detail=textOfStep(orig[0]);if(!detail.trim())return null;
 const mapped=reviewedRelatedFigures.find(r=>r.vehicleId===plan.vehicleId&&r.documentId===doc.id&&r.route===doc.route&&r.heading===norm(step.title)&&r.requiredText.test(detail));
 if(mapped)return JSON.parse(JSON.stringify(mapped.reference));
 const canon=norm(detail),matches=[];
 for(const other of arrStep(plan.documents)){
  if(other.id===doc.id||norm(other.title)!==norm(doc.title)||!new RegExp("^#/v/"+configs[plan.vehicleId].vi+"/0/[1-9]\\d*$").test(other.route||"")||other.sourcePath!==other.route.slice(1))continue;
  for(const candidate of arrStep(other.steps)){
   if(norm(candidate.title)!==norm(step.title))continue;
   const source=detailFor(other,candidate);if(source.length!==1||norm(textOfStep(source[0]))!==canon)continue;
   for(const src of [source[0],...arrStep(source[0].substeps)].flatMap(x=>arrStep(x.images))){
    if(typeof src!=="string"||!/^(?:\.\.\/|\.\/|\/)?images\/[A-Za-z0-9_.-]+\.(?:gif|png|jpe?g|webp)$/i.test(src))continue;
    matches.push({id:other.id,sourcePath:other.sourcePath,title:other.title,sourceLabel:other.sourceLabel,src,label:"Related factory figure · same instruction"});
   }
  }
 }
 const unique=[...new Map(matches.map(m=>[m.src.replace(/^(?:\.\.\/|\.\/|\/)/,""),m])).values()];
 return unique.length===1?unique[0]:null;
}
/* Read-only, evidence-bound step explanations. A reviewed answer is selected
   only against exact vehicle, factory page, heading and source-associated text.
   Missing evidence deliberately yields no answer; contextual research stays available. */
function stepEvidenceBrief(plan,doc,step){
 if(!stepPhotoBinding(plan,doc,step))return null;
 const exact=arrStep(doc.structuredSteps).find(x=>Number(x.number)===Number(step.number)&&x.title===step.title&&x.source?.documentId===doc.id&&x.source?.route===doc.route);
 const detail=[exact.detail,...arrStep(exact.substeps).map(s=>s.detail)].join(" ");
 const heading=norm(step.title),sources=[];
 const sparkGuide={label:"1A Auto · 2004–06 Scion xB spark plug video",url:"https://www.1aauto.com/how-to-replace-spark-plugs-2004-2006-scion-xb/video/57659"};
 if(plan.vehicleId==="scion-xb"&&scionSparkReplacement(plan.vehicleId,plan.scope)&&doc.id==="factory-1-3366"&&doc.route==="#/v/1/0/3366"&&doc.sparkOperation==="coil-remove"){
  if(["remove no 2 cylinder head cover","remove cylinder head cover no 2"].includes(heading)&&/\b4\s+(?:cap\s+)?nuts\b/i.test(detail)){
   sources.push({label:"Related factory illustration · timing chain, cover removal only",url:"https://charm.li/Scion/2006/xB%20L4-1.5L%20%281NZ-FE%29/Repair%20and%20Diagnosis/Engine%2C%20Cooling%20and%20Exhaust/Engine/Timing%20Components/Timing%20Chain/Service%20and%20Repair/"},sparkGuide);
   return {title:"Remove the upper plastic engine cover",summary:"Remove the four cap nuts, then lift the upper plastic cover clear of the ignition coils.",tools:"10 mm socket (vehicle-specific video guide; confirm fit).",highlights:[{label:"10 mm socket",detail:"Supplemental · verify fit"},{label:"4 cap nuts",detail:"Factory source"}],caution:"The related factory page illustrates this same cover; do not follow its unrelated timing-chain operations.",sources,searchHeading:"remove upper plastic engine cover four cap nuts",review:"supplemental",executionEnabled:false};
  }
 }
 if(plan.vehicleId==="scion-xb"&&scionSparkReplacement(plan.vehicleId,plan.scope)&&doc.id==="factory-1-3364"&&doc.route==="#/v/1/0/3364"&&doc.sparkOperation==="plug-excerpt"){
  if(heading==="remove four spark plugs"&&/\b16\s*mm\s+plug wrench\b/i.test(detail)&&/\b4\s+spark plugs\b/i.test(detail))return {title:"Reach the plugs down inside the coil wells",summary:"Use a 16 mm spark plug socket (5/8 inch equivalent) and an extension that reaches the plugs. Clear loose debris around each well before removing a plug.",tools:"16 mm plug wrench is factory-specified; extension length must be checked on the vehicle.",caution:"Keep contamination out of the open cylinders. Do not substitute a different plug or socket size.",sources:[sparkGuide],searchHeading:"spark plug wells socket extension",review:"supplemental",executionEnabled:false};
  if(heading==="install four spark plugs"&&/\b18\s*N\s*[·*]?\s*m\b/i.test(detail))return {title:"Start the threads by hand before tightening",summary:"Guide each plug into its well and thread it by hand to avoid cross-threading. Use the original factory torque of 18 N·m (13 ft-lb).",tools:"16 mm spark plug socket and appropriate-range torque wrench.",caution:"Use the specified DENSO K16R-U or NGK BKR5EYA and verify gap 0.7–0.8 mm. Do not copy generic iridium, coating or torque recommendations.",sources:[sparkGuide],searchHeading:"install spark plugs hand thread torque",review:"supplemental",executionEnabled:false};
 }
 return null;
}
function supplementalGuideReview(plan){
 const findings=[];
 const scope=norm([plan.scope,plan.title,...(plan.sections||[])].join(" "));
 const add=(kind,title,url,summary,reviewedAt="2026-12-18")=>findings.push({kind,title,url,summary,review:"candidate",executionEnabled:false,reviewedAt});
 if(scionSparkReplacement(plan?.vehicleId,plan?.scope)){
  add("manufacturer-catalog","Toyota genuine spark plug catalog · 2004–06 xB 1NZ-FE","https://www.toyotapartsandservice.com/wp-content/uploads/2023/09/09_SparkPlugs2023_hi.pdf#page=3","OE DENSO K16R-U / Toyota 90919-01176; confirm production/VIN fitment.");
  add("professional-guide","1A Auto · 2004–06 Scion xB spark plug replacement","https://www.1aauto.com/how-to-replace-spark-plugs-2004-2006-scion-xb/video/57659","Vehicle-specific visual guide lists 10 mm, 5/8 inch plug socket, 1/4 and 3/8 drive ratchets and extensions. Use factory plug gap and torque; verify actual fit, extension length not stated.");
  add("factory-manual-mirror","2006 Scion xB — upper engine cover illustration","https://charm.li/Scion/2006/xB%20L4-1.5L%20%281NZ-FE%29/Repair%20and%20Diagnosis/Engine%2C%20Cooling%20and%20Exhaust/Engine/Timing%20Components/Timing%20Chain/Service%20and%20Repair/","The factory illustration identifies the four mounting nuts of the upper appearance cover. Only cross-reference the cover illustration, not unrelated timing-chain work.","2027-01-01");
  return {status:"supplemental-review-required",findings};
 }
 if(scionOilMissionProfile(plan)){
  add("factory-manual-mirror","2006 Scion xB — oil and filter replacement","https://charm.li/Scion/2006/xB%20L4-1.5L%20%281NZ-FE%29/Repair%20and%20Diagnosis/Maintenance/Filters/Oil%20Filter/Service%20and%20Repair/","Spin-on filter; filter 17.2 N·m (13 ft-lb), drain plug 37.5 N·m (28 ft-lb), and a new drain gasket. Confirm original manual conditions and actual fasteners.");
  add("factory-capacity","2006 Scion xB — engine oil capacities","https://charm.li/Scion/2006/xB%20L4-1.5L%20%281NZ-FE%29/Repair%20and%20Diagnosis/Maintenance/Fluids/Engine%20Oil/Specifications/Capacity%20Specifications/","Reference refill with filter 3.9 US qt (3.7 L); final level verified by dipstick.");
  add("manufacturer-catalog","Toyota oil-filter application catalog","https://www.toyotapartsandservice.com/wp-content/uploads/2024/10/06_OilFilters2024_hi.pdf#page=3","2004–2006 Scion xB 1NZ-FE lists spin-on filter 90915-YZZN1. Confirm actual part fitment and supersession before purchase.");
  add("professional-guide","1A Auto — 2004–2006 Scion xB oil change","https://www.1aauto.com/how-to-change-oil-2004-2006-scion-xb/video/57722","Visual walkthrough; 5W-30, drain pan, 14 mm wrench candidate, filter tool, torque wrench, funnel and PPE. Use the factory source for lifting and torque.");
  add("conflict","Oil-filter tightening — factory versus video","https://www.1aauto.com/how-to-change-oil-2004-2006-scion-xb/video/57722","The video suggests at least a quarter turn after hand tightening. The factory procedure specifies 17.2 N·m or three-quarter turn after gasket contact. Retain factory and applicable filter maker instructions; do not adopt the video value automatically.","2027-01-01");
  return {status:"supplemental-review-required",findings};
 }
 if(plan?.vehicleId==="scion-xb"&&/\b(?:alternator|generator|charging system|drive belt)\b/.test(scope)){
  add("manufacturer-bulletin","Scion EG031-07 — revised generator belt tension","https://workshop-manuals.com/scion/xb/l4-1.5l_%281nz-fe%29/engine_cooling_and_exhaust/engine/drive_belts_mounts_brackets_and_accessories/drive_belt/component_information/technical_service_bulletins/all_technical_service_bulletins/eg031-07/jun/07/engine_engine_compartment_squealing_noise/","Applies to 2004–06 xA/xB. Check bulletin revision and new/used belt conditions against the original factory procedure. Do not infer a spring tensioner, belt tension, or adjustment value from generic videos.","2027-01-01");
  return {status:"supplemental-review-required",findings};
 }
 if(plan?.vehicleId!=="subaru-crosstrek")return {status:"not-reviewed",findings};
 if(/\b(?:rear oxygen|downstream|bank 1 sensor 2|p0141)\b/.test(scope)){
  add("manufacturer-bulletin","Subaru 09-115-24R (revised April 2025)","https://static.nhtsa.gov/odi/tsbs/2025/MC-11017437-0001.pdf","Revised downstream sensor design for specified DTCs including P0141. Review VIN applicability and sensor identification; a code alone does not justify replacement.");
  add("component-manufacturer","NGK/NTK oxygen sensor installation","https://ngksparkplugs.com/en/resources/oxygen-sensor-installation","Review sensor handling, supplied thread coating and harness routing. Confirm the actual sensor manufacturer's instructions and factory torque.");
 }
 if(/\b(?:engine oil|oil change|oil filter)\b/.test(scope)&&!/\b(?:transmission|differential|cvt|gear oil)\b/.test(scope)){
  add("professional-guide","1A Auto — 2018–2023 Crosstrek 2.0L","https://www.1aauto.com/how-to-change-oil-2018-2023-subaru-crosstrek-2l-h4/video/68775","Visual walkthrough and tool/material checklist; confirm specific engine and vehicle configuration.");
  add("independent-guide","The Weekend Mechanic — Crosstrek 2.0L non-hybrid","https://theweekendmechanic.com/2018-subaru-crosstrek-oil-change/","Illustrated access and oil-change workflow. Compare all capacities, intervals, and fastener specifications to factory sources.");
  add("manufacturer-bulletin","Subaru 02-189-22 — engine oil drain plug revision","https://static.nhtsa.gov/odi/tsbs/2022/MC-10207172-0001.pdf#page=2","Covers 2013–22 Crosstrek. Original plug 32195AA020 uses 14 mm hex; revised 32195AA021 uses 17 mm hex. Identify the installed plug and use a new applicable gasket; confirm bulletin applicability and factory torque.","2027-01-01");
  add("conflict","Drain plug tool size varies between guides","https://theweekendmechanic.com/2018-subaru-crosstrek-oil-change/","14 mm and 17 mm are both possible due to the OEM plug revision. Check the actual fastener; never force a socket. Confirm factory fill level with the dipstick.","2027-01-01");
 }
 return {status:findings.length?"supplemental-review-required":"not-reviewed",findings};
}
/* Printable review draft. All user/source text is escaped. Only locally resolved
   raster bytes may be embedded; external illustrations and scripts are excluded. */
function renderRepairPacketHtml(packet,images={},localPhotos=[]){
 if(!packet||packet.version!==1)throw Error("Repair packet unavailable.");
 const e=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const list=(rows,format)=>rows.length?"<ul>"+rows.map(r=>"<li>"+format(r)+"</li>").join("")+"</ul>":"<p>Not established — review applicability.</p>";
 const usedFigures=new Set();
 const fig=(source,f)=>{const key=JSON.stringify([source.id,f.src,f.number,f.step,f.instructionIndex??null]);usedFigures.add(key);const data=images[JSON.stringify([source.id,f.src])];return typeof data==="string"&&/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(data)?
  '<figure><img alt="Original factory illustration" src="'+data+'"><figcaption>'+e(source.sourceLabel+" · "+f.step+(f.instructionLabel?" · Instruction "+f.instructionLabel:""))+'</figcaption></figure>':'<p class="gap">Illustration not embedded: '+e(source.sourceLabel+" · "+f.step)+'</p>';};
 const part=r=>e(r.name+" · "+(r.quantityEvidence||r.quantity==null?"Confirm actual quantity":r.quantity)+(r.partNumber?" · "+r.partNumber:"")+(r.partNumberCandidates?.length?" · Candidate numbers: "+r.partNumberCandidates.join(", "):"")+(r.source?" · "+r.source:""));
 const photo=(step)=>{const row=packet.history||packet.staleSpark?null:reviewedStepPhoto(step.photoBinding,localPhotos);return row?'<figure class="owner-photo"><img alt="Owner-reviewed supplemental step photo" src="'+row.data+'"><figcaption>Owner-reviewed supplemental photo · matched to this step · not factory evidence. Review original source below.</figcaption></figure>':'<p class="visual-gap">No reviewed color photo available for this step. Original factory illustration or source retained below.</p>';};
 const relatedFigure=step=>{const r=step.relatedFigure,source=r&&packet.references.find(x=>x.id===r.id),f=source?.figures.find(x=>x.src===r.src);return f?'<div class="step-evidence"><p class="source">Related factory illustration · evidence only, not another work step</p>'+fig(source,f)+'</div>':"";};
 const overview=packet.overview.map(p=>'<section><h2>'+e(p.title)+'</h2><p>'+e(p.detail)+'</p>'+p.documents.map(d=>{
  const source=packet.references.find(r=>r.id===d.id);
  return '<h3>'+e(d.title)+'</h3><p class="source">'+e(source?.sourceLabel||d.sourcePath)+'</p>'+ (d.steps.length?d.steps.map(s=>'<article class="work-card"><h4>☐ '+e(s.number+". "+s.title)+'</h4>'+photo(s)+relatedFigure(s)+(s.brief?'<div class="prep-tile"><h5>Supplemental step explanation · '+e(s.brief.title)+'</h5><p>'+e(s.brief.summary)+'</p><p>'+e(s.brief.tools)+'</p><p>'+e(s.brief.caution)+'</p>'+list(s.brief.sources,x=>e(x.label+' — '+x.url))+'</div>':'')+'<div class="step-evidence">'+ (s.detail?'<p>'+e(s.detail)+'</p>':'<p class="gap">Read original factory page for full instructions.</p>')+ (source?source.figures.filter(f=>f.step===s.title&&Number(f.number)===Number(s.number)&&f.instructionIndex==null).map(f=>fig(source,f)).join(""):"")+s.substeps.map((x,index)=>{const figures=source?source.figures.filter(f=>f.step===s.title&&Number(f.number)===Number(s.number)&&f.instructionIndex===index):[];return '<div class="instruction-card"><p>☐ '+e(x.label+" "+x.detail)+'</p>'+(figures.length?figures.map(f=>fig(source,f)).join(""):'<p class="visual-gap">No factory illustration mapped to this instruction.</p>')+'</div>';}).join("")+(!s.substeps.length&&!(source?.figures||[]).some(f=>f.step===s.title&&Number(f.number)===Number(s.number))?'<p class="visual-gap">No factory illustration mapped to this step.</p>':"")+'<p class="source step-source">Original factory source · '+e(source?.sourceLabel||d.sourcePath)+' · '+e(d.sourcePath)+'</p></div></article>').join(""):'<p class="gap">No numbered instructions mapped. Review complete source.</p>');}).join("")+'</section>').join("");
 const job=packet.jobProfile?'<h2>Vehicle-specific job review</h2><p>'+e(packet.jobProfile.vehicle)+'</p><p>'+e(packet.jobProfile.notice)+'</p>'+list(packet.jobProfile.specs,r=>e(r.label+" — "+r.value))+'<h3>Materials to verify</h3>'+list(packet.jobProfile.materials,e)+'<h3>Work checkpoints — review only</h3>'+list(packet.jobProfile.checkpoints,e):"";
 const printedFactoryRef=source=>{
  if(!source)return "No exact factory match";
  // The exact title/excerpt remain in the saved review map. A printed cross-reference
  // points to the one factory heading instead of repeating it.
  try{
   const [route,number]=JSON.parse(source.key);
   if(route!==source.route||!/^#\/v\/\d+\/0\/[1-9]\d*$/.test(route)||!Number.isSafeInteger(number)||number<1)return "Saved factory reference unavailable";
   return "Factory reference "+route.slice(1)+" · step "+number;
  }catch{return "Saved factory reference unavailable";}
 };
 const hybrid=packet.reviewedGuide?'<h2>Technician-reviewed supplemental guide — reference only</h2><p>'+e(packet.reviewedGuide.title+" · "+packet.reviewedGuide.url)+'</p><p class="gap">'+e(packet.reviewedGuide.current?"Compared against saved factory evidence; verify applicability.":"Saved factory evidence differs or is missing; review required before reuse.")+'</p>'+list(packet.reviewedGuide.rows||[],r=>e(r.text+" · "+r.status+" · "+printedFactoryRef(r.factory)+" · "+(r.note||"Review unresolved")))+'<p>Factory specifications, safety and fitment remain authoritative. No supplemental line becomes an executable operation.</p>':"";
 const availability=packet.readiness?'<h3>Inventory and access review (current snapshot)</h3><p>Matching records do not prove fitment, tool size or suitability. Missing or unmatched items require review.</p>'+list(packet.readiness.items,r=>e(r.name+' · '+(r.partNumber||'')+' · '+(r.inventoryMatch?'Possible on hand':'Missing / unmatched / verify')+' · '+r.detail)):'';
 const historical=packet.history?'<h2>Recorded service history — read only</h2><p>'+e([packet.history.status,packet.history.date,packet.history.mileage==null?"":packet.history.mileage+" mi"].filter(Boolean).join(" · "))+'</p><p>'+e(packet.history.notes)+'</p>'+list(packet.history.parts,r=>e(r.name+" · Actual use: "+(r.quantity??"Not recorded")+" "+r.unit)):"";
 const appendix=packet.references.flatMap(source=>source.figures.filter(f=>!usedFigures.has(JSON.stringify([source.id,f.src,f.number,f.step,f.instructionIndex??null]))).map(f=>fig(source,f))).join("");
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; img-src data:; style-src &apos;unsafe-inline&apos;"><title>'+e(packet.title)+' — repair review</title><style>@page{size:letter;margin:.55in}*{box-sizing:border-box}body{font:11pt/1.45 system-ui,sans-serif;color:#152139;background:white;max-width:8.5in;margin:auto;padding:20px}header{background:#071e49;color:#fff;border-radius:10px;padding:12px 16px;border:2px solid #071e49;font-weight:800;letter-spacing:.03em}h1{font-size:24pt;line-height:1.12;color:#071e49;margin:.6em 0 .2em}h2{font-size:16pt;background:#e5edf6;color:#071e49;padding:7px 10px;border-left:5px solid #24558d;margin-top:1.2em;break-after:avoid}h3,h4{break-after:avoid;color:#102b52}h4{font-size:14pt;border-left:5px solid #d97706;padding:8px 10px;background:#fff5df;margin:.2em 0 .5em}p{white-space:pre-wrap;overflow-wrap:anywhere}li{margin-bottom:.3em}figure{margin:10px 0;break-inside:avoid;border:1px solid #839ab5;border-radius:10px;padding:6px}img{display:block;max-width:100%;max-height:3in;object-fit:contain;margin:0 auto}figcaption,.source{font-size:10pt;color:#34445f}.gap,.visual-gap{border-left:3px solid #a36b12;padding:6px 8px;background:#fff5df;color:#4d340d}.visual-gap{font-size:10pt}.owner-photo{border:2px solid #24558d;background:#edf4ff}.owner-photo img{width:100%;max-height:3.5in}.work-card{border:1px solid #6583a7;border-radius:10px;padding:10px;margin-bottom:1em;break-inside:auto}.instruction-card{margin:8px 0;padding:6px 8px;border-left:3px solid #6583a7}.step-source{border:1px solid #24558d;border-radius:7px;background:#e5edf6;padding:7px}.prep-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.prep-tile{border:1px solid #819bb9;background:#f2f7ff;border-radius:10px;padding:8px 10px;break-inside:avoid}.prep-tile h3{margin:.2em 0}.prep-tile[data-kind=parts]{border-left:5px solid #24558d}.prep-tile[data-kind=tools]{border-left:5px solid #b56b13}.prep-tile[data-kind=torque]{border-left:5px solid #247a53;background:#f0f8f4}.prep-tile[data-kind=materials]{border-left:5px solid #64748b}.prep-tile ul{padding-left:1.2em}.notice{border:2px solid #803b13;padding:10px;font-weight:bold;background:#fff5df;color:#4d340d}section{break-before:auto}@media(max-width:480px){body{padding:12px}.prep-grid{grid-template-columns:1fr}}@media print{body{padding:0;max-width:none;print-color-adjust:exact;-webkit-print-color-adjust:exact}.screen-only{display:none}.work-card{overflow:visible}.prep-grid{display:block}.prep-tile{margin-bottom:6px}header{color:#fff!important}h4,figcaption,.step-source{break-inside:avoid}}</style></head><body><header>GarageNote | WORKSHOP GUIDE</header><h1>'+e(packet.title)+'</h1><p>'+e(configs[packet.vehicleId]?.name||packet.vehicleId)+'</p>'+historical+(packet.staleSpark?'<p class="notice gap"><strong>OUTDATED SAVED PLAN — do not use for replacement.</strong> Open the existing project in MotorNote and choose Review updated spark plug plan. Original recorded history is retained; do not repeat completed work.</p>':'')+'<p class="notice">REVIEW DRAFT — not an approved executable repair guide. Verify exact vehicle, procedure order, applicability and specifications in the original factory sources. Missing evidence remains unresolved.</p><p class="screen-only">Use your browser Print command to print or save as PDF. Images shown below are embedded; missing illustrations are listed.</p>'+job+'<h2>Preparation</h2><div class="prep-grid"><div class="prep-tile" data-kind="parts"><h3>Parts</h3>'+list(packet.parts,part)+'</div><div class="prep-tile" data-kind="materials"><h3>Materials</h3>'+list(packet.materials,part)+'</div><div class="prep-tile" data-kind="tools"><h3>Tools</h3>'+list(packet.tools,r=>e(r.name+(r.source?' · '+r.source:'')+(r.evidence?' · '+r.evidence:'')+' · Verify exact size / drive / range where not stated'))+'</div><div class="prep-tile" data-kind="torque"><h3>Torque evidence — candidates only</h3>'+list(packet.torques,r=>e(r.text+" · "+r.source))+'</div></div>'+availability+(packet.ownerPreparation?.length?'<h3>Personal job preparation — supplementary, not factory requirements</h3>'+list(packet.ownerPreparation,r=>e(r.category+' · '+r.name+' × '+r.quantity+' '+r.unit+(r.note?' · '+r.note:''))):'')+'<h3>Precautions and evidence gaps</h3>'+list(packet.warnings,r=>e(r.text+" · "+r.source))+list(packet.gaps,e)+'<h3>Supplemental guide review</h3>'+list(packet.externalReview.findings,r=>e(r.title+" — "+r.summary+" ("+r.url+")"))+hybrid+'<h2>Work overview and source instructions</h2>'+overview+(appendix?'<h2>Additional factory illustrations — review source context</h2>'+appendix:'')+'<h2>Completion notes</h2><p>Service date: ____________________    Mileage: ____________________</p><p>Actual parts used / inspection results: __________________________________________</p><p>________________________________________________________________________</p><p>Original factory sources:</p>'+list(packet.references,r=>e(r.title+" · "+r.sourceLabel+" · "+r.sourcePath))+'</body></html>';
}
const api={relatedFactoryFigureForStep,stepEvidenceBrief,stepPhotoBinding,reviewedStepPhoto,needsSparkRegeneration,reviewSparkRegeneration,preciseToolEvidence,guideFactoryRows,guideDraftFromOutline,reviewedGuideForPlan,guideMatchesPlan,buildPreparationPacket,scionOilMissionProfile,supplementalGuideReview,renderRepairPacketHtml,reconcileFactoryProgress,resolveFactoryDependencies,assertFactoryHistoryCompatible,refreshSavedFactorySteps,chargingWorkCoverage,discoverApplicabilityReferences,reviewCrossDocumentTorque,stepResources,stepTorqueAssociations,structuredFactorySteps,reviewToolRecovery,applyToolRecovery,resolveSections,supportingLinks,generate,buildGuidedPhases,chargingReferences,electricalReferences,guidedDocumentGroups,guidedDocumentSequence,guidedPrimaryDocumentSequence};root.MotorNoteRepairPlanner=api;if(typeof module!=="undefined")module.exports=api;
})(typeof globalThis!=="undefined"?globalThis:this);
