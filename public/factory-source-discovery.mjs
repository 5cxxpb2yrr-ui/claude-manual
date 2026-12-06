// Pure candidate ranking over the manifest-verified scope index; no document fetches.
import {CORPUS_REVISION,createFactoryCorpusAdapter} from "./factory-corpus-adapter.mjs";
const vehicles=new Set(["scion-xb","subaru-crosstrek"]);
const words=s=>s.normalize("NFKC").toLowerCase().match(/[a-z0-9]+/g)||[];
const stop=new Set(["replace","replacement","replacing","remove","removal","install","installation","repair","service","check","inspect","inspection","the","a","an","my","new","old","and","with","for","of","on","in","to","combined","job"]);
const phrase=(a,b)=>b.length>0&&a.some((_,i)=>b.every((w,j)=>a[i+j]===w));
const validId=(v,id)=>typeof id==="string"&&id.startsWith(v+":page:")&&/^[1-9]\d*$/.test(id.slice((v+":page:").length))&&Number.isSafeInteger(Number(id.slice((v+":page:").length)));
function requireThat(value,message){if(!value)throw Error(message);}
export function discoveryFacets(objective){
 requireThat(typeof objective==="string"&&objective.trim()&&objective.length<=500,"Invalid repair objective");
 const facets=[];
 for(const piece of objective.split(/\band\b|\bplus\b|[+,;&]/i)){
  const tokens=words(piece).filter(w=>!stop.has(w));
  if(!tokens.length)continue;
  // Explicit conservative vocabulary expansions, not vehicle fitment assertions.
  const alternator=tokens.includes("alternator")||tokens.includes("generator");
  const driveBelt=phrase(tokens,["drive","belt"])||phrase(tokens,["serpentine","belt"]);
  if(alternator)facets.push({label:"Alternator",terms:["alternator","generator"]});
  if(driveBelt)facets.push({label:"Drive belt",terms:["drive belt","serpentine belt"]});
  const remainder=tokens.filter(w=>!(alternator&&["alternator","generator"].includes(w))&&!(driveBelt&&["drive","serpentine","belt"].includes(w)));
  if(remainder.length)facets.push({label:remainder.join(" "),terms:[remainder.join(" ")]});
 }
 const unique=[...new Map(facets.map(f=>[f.label.toLowerCase(),f])).values()];
 requireThat(unique.length>0&&unique.length<=8,"Objective requires one to eight component facets");
 return unique;
}
// Supporting scope matches are deliberately narrower than broad keyword expansion.
// These normalized scope shapes were checked against the pinned Scion revision.
// They are navigation candidates only, never inferred operations or specifications.
function supportingScope(vehicleId,facet,scope){
 if(vehicleId!=="scion-xb")return null;
 const key=scope.map(s=>words(s).join(" ")).join("|");
 if(facet==="Alternator"){
  if(key==="electrical|charging systems|charging 1nz fe|charging system")return "charging-system";
  if(key==="electrical|charging systems|charging system 1nz fe service specifications|charging system 1nz fe"||key==="general information|oem general information|service specifications|charging system 1nz fe")return "service-specifications";
  if(key==="general information|electrical|preparation|charging 1nz fe")return "preparation-tools";
 }
 if(facet==="Drive belt"&&key==="quick lookups|technical bulletins|technical service bulletins|other variant|accessory drive belts")return "bulletin-applicability-review";
 return null;
}
export function rankScopeCandidates(vehicleId,objective,rows,{limit=12}={}){
 requireThat(vehicles.has(vehicleId),"Unknown vehicle");
 requireThat(Array.isArray(rows)&&Number.isInteger(limit)&&limit>=1&&limit<=24,"Invalid discovery bounds");
 const facets=discoveryFacets(objective),groups=facets.map(f=>({...f,candidates:[],matchedScopeCount:0}));
 const seenScopes=new Set();
 for(const row of rows){
  requireThat(Array.isArray(row?.scope)&&row.scope.length>0&&row.scope.every(x=>typeof x==="string"&&x.trim())&&Array.isArray(row.sourceIds)&&row.sourceIds.every(id=>validId(vehicleId,id)),"Invalid or foreign discovery index row");
  const key=JSON.stringify(row.scope);
  requireThat(!seenScopes.has(key),"Duplicate discovery scope");seenScopes.add(key);
  const tokens=row.scope.map(words);
  for(const group of groups){
   let best=0,matchedTerm=null,matchedSegment=null;
   for(const term of group.terms){
    const q=words(term);
    for(let i=0;i<tokens.length;i++){
     if(!phrase(tokens[i],q))continue;
     const score=100+(i===tokens.length-1?40:0)+(tokens[i].length===q.length?20:0)+(term===group.terms[0]?5:0);
     if(score>best){best=score;matchedTerm=term;matchedSegment=i;}
    }
   }
   const support=supportingScope(vehicleId,group.label,row.scope);
   if(!best&&support){best=80;matchedTerm=support;matchedSegment=row.scope.length-1;}
   if(!best||!row.sourceIds.length)continue;
   group.matchedScopeCount++;
   const unique=[...new Set(row.sourceIds)];
   group.candidates.push({scope:[...row.scope],matchedTerm,matchedSegment,score:best,matchKind:support?"supporting-scope":"component-match",supportingRole:support,variantReviewRequired:row.scope.some(s=>/^(other variant|different variant trim)$/.test(words(s).join(" "))),sourceIds:unique.slice(0,limit),sourceCount:unique.length,sourceIdsTruncated:unique.length>limit,status:"review-required",executionEnabled:false});
   // Bounded retained output per facet, even when the index has many hits.
   group.candidates.sort((a,b)=>b.score-a.score||a.sourceCount-b.sourceCount||JSON.stringify(a.scope).localeCompare(JSON.stringify(b.scope),"en"));
   if(group.candidates.length>limit)group.candidates.pop();
  }
 }
 return {vehicleId,objective:objective.trim(),status:"review-required",executionEnabled:false,groups:groups.map(g=>({...g,truncated:g.matchedScopeCount>g.candidates.length||g.candidates.some(c=>c.sourceIdsTruncated)})),unmatchedFacets:groups.filter(g=>!g.matchedScopeCount).map(g=>g.label),blockers:["Scope matches are candidate navigation evidence, not proof of applicability or complete repair coverage. Follow source relationships and review original documents, including applicable bulletins."]};
}

export async function discoverPacketSources({vehicleId,objective,limit=12},{adapter=createFactoryCorpusAdapter()}={}){
 requireThat(vehicles.has(vehicleId),"Unknown vehicle");
 discoveryFacets(objective);
 requireThat(Number.isInteger(limit)&&limit>=1&&limit<=24,"Invalid discovery bounds");
 const rows=await adapter.loadScopeIndex(vehicleId);
 return {...rankScopeCandidates(vehicleId,objective,rows,{limit}),corpusRevision:CORPUS_REVISION};
}

// Vehicle knowledge map: exact factory taxonomy, not a second curated manual.
// Every node contains unique source counts; leaves retain exact selectable IDs.
// Explicit alternate-variant scopes are counted separately, never presumed applicable.
export function buildVehicleKnowledgeMap(vehicleId,rows){
 requireThat(vehicles.has(vehicleId)&&Array.isArray(rows),"Invalid vehicle knowledge scope");
 const root={children:new Map(),all:new Set(),variant:new Set(),direct:new Set()};
 const scopes=new Set();
 for(const row of rows){
  requireThat(Array.isArray(row?.scope)&&row.scope.length>0&&row.scope.length<=32&&row.scope.every(x=>typeof x==="string"&&x.trim()&&x.length<=1000)&&Array.isArray(row.sourceIds)&&row.sourceIds.every(id=>validId(vehicleId,id)),"Invalid or foreign knowledge index row");
  const key=JSON.stringify(row.scope);
  requireThat(!scopes.has(key),"Duplicate knowledge scope");scopes.add(key);
  const ids=[...new Set(row.sourceIds)];
  if(!ids.length)continue;
  const alternate=row.scope.some(s=>/^(other variant|different variant trim)$/.test(words(s).join(" ")));
  let node=root;
  const add=n=>{for(const id of ids){n.all.add(id);if(alternate)n.variant.add(id);}};
  add(node);
  for(const label of row.scope){
   if(!node.children.has(label))node.children.set(label,{children:new Map(),all:new Set(),variant:new Set(),direct:new Set()});
   node=node.children.get(label);add(node);
  }
  for(const id of ids)node.direct.add(id);
 }
 const order=(a,b)=>a.localeCompare(b,"en")||(a<b?-1:a>b?1:0);
 const sortIds=ids=>[...ids].sort((a,b)=>Number(a.split(":").at(-1))-Number(b.split(":").at(-1)));
 const emit=(node,scope)=>({
  scope,sourceCount:node.all.size,variantReviewSourceCount:node.variant.size,
  directSourceIds:sortIds(node.direct),
  children:[...node.children.keys()].sort(order).map(label=>emit(node.children.get(label),[...scope,label])),
  status:"review-required",executionEnabled:false
 });
 return {vehicleId,corpusRevision:CORPUS_REVISION,...emit(root,[]),scopeCount:scopes.size,blockers:["Factory taxonomy is navigation evidence only. Unmarked sources still require vehicle applicability review; source counts do not establish repair completeness."]};
}
export async function loadVehicleKnowledgeMap(vehicleId,{adapter=createFactoryCorpusAdapter()}={}){
 requireThat(vehicles.has(vehicleId),"Unknown vehicle");
 return buildVehicleKnowledgeMap(vehicleId,await adapter.loadScopeIndex(vehicleId));
}
