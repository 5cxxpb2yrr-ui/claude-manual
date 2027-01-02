/* Shared pure public taxonomy: never serialize private manual text, identifiers,
   asset names, notes, URLs, or free-form query content into the live request. */
const vehicles=Object.freeze({"scion-xb":"2006 Scion xB 1NZ-FE 1.5L","subaru-crosstrek":"2019 Subaru Crosstrek 2.0L FB20"});
const operations=Object.freeze({spark:"spark plug replacement",charging:"alternator charging system",oil:"engine oil service",brake:"brake service",oxygen:"oxygen sensor repair",coolant:"engine cooling system",battery:"battery service",air:"engine air filter service",general:"vehicle service"});
const concepts=Object.freeze({cover:"upper engine appearance cover",undercover:"front engine under cover splash shield",coil:"ignition coil",plug:"spark plug",oilfilter:"engine oil filter",drainplug:"engine oil drain plug",belt:"generator accessory drive belt",alternator:"alternator generator",battery:"battery negative terminal",sensor:"oxygen air fuel ratio sensor",brakepad:"brake pad",caliper:"brake caliper",rotor:"brake rotor",wheel:"wheel tire assembly",coolant:"coolant drain and refill",airfilter:"engine air filter",connector:"electrical connector",fastener:"mounting fasteners"});
const actions=Object.freeze({remove:"remove",install:"install",inspect:"inspect",adjust:"adjust",fill:"fill",drain:"drain",disconnect:"disconnect",connect:"connect",review:"identify and explain"});
const has=(obj,key)=>typeof key==="string"&&Object.hasOwn(obj,key);
export function validatePublicResearchContext(value){
 if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).sort().join(",")!=="action,concept,operation,vehicleId")return null;
 if(!has(vehicles,value.vehicleId)||!has(operations,value.operation)||!has(concepts,value.concept)||!has(actions,value.action))return null;
 return {vehicleId:value.vehicleId,operation:value.operation,concept:value.concept,action:value.action};
}
export function publicResearchQuery(value){
 const v=validatePublicResearchContext(value);return v?[vehicles[v.vehicleId],operations[v.operation],actions[v.action],v.concept==="cover"?"No. 2 cylinder head cover upper engine cover":concepts[v.concept],"repair guide"].join(" "):null;
}
const normalized=s=>String(s??"").toLowerCase().replace(/[^a-z0-9 ]+/g," ").replace(/\s+/g," ").trim();
export function classifyResearchStep(plan,doc,step){
 if(!has(vehicles,plan?.vehicleId)||!doc||!step||!Array.isArray(plan.documents)||!plan.documents.some(d=>d.id===doc.id&&d.route===doc.route&&d.title===doc.title)||!Array.isArray(doc.steps)||!doc.steps.some(s=>Number(s.number)===Number(step.number)&&s.title===step.title))return null;
 const title=normalized(step.title),scope=normalized(plan.scope),source=normalized(doc.title);
 const operation=/spark plug/.test(scope)?"spark":/alternator|generator|charging/.test(scope)?"charging":/engine oil|oil change|oil filter/.test(scope)&&!/cvt|transmission|differential/.test(scope)?"oil":/brake/.test(scope)?"brake":/oxygen sensor|o2 sensor|air fuel ratio/.test(scope)?"oxygen":/coolant|radiator|water pump/.test(scope)?"coolant":/battery/.test(scope)?"battery":/air filter|air cleaner/.test(scope)?"air":"general";
 const conceptsFor=s=>/no 2 cylinder head cover|cylinder head cover no 2|upper (?:plastic )?engine cover/.test(s)&&plan.vehicleId==="scion-xb"?"cover":/under cover|undercover|splash shield/.test(s)?"undercover":/ignition coil/.test(s)?"coil":/spark plug/.test(s)?"plug":/oil filter/.test(s)?"oilfilter":/drain plug/.test(s)&&operation==="oil"?"drainplug":/drive belt|generator belt|v belt|accessory belt/.test(s)?"belt":/alternator|generator/.test(s)?"alternator":/battery|negative terminal/.test(s)?"battery":/oxygen sensor|o2 sensor|air fuel ratio/.test(s)?"sensor":/brake pad/.test(s)?"brakepad":/caliper/.test(s)?"caliper":/rotor|brake disc/.test(s)?"rotor":/wheel|tire/.test(s)?"wheel":/coolant/.test(s)?"coolant":/air cleaner|air filter/.test(s)?"airfilter":/connector|harness/.test(s)?"connector":null;
 const concept=conceptsFor(title)||(/^(?:remove|install|inspect|replace|check|adjust|disconnect|connect)\b/.test(title)?conceptsFor(source):null);
 if(!concept)return null;
 const action=/^(?:remove|replace)\b/.test(title)?"remove":/^(?:install|reinstall|attach|tighten)\b/.test(title)?"install":/^(?:inspect|check|verify|test)\b/.test(title)?"inspect":/^adjust\b/.test(title)?"adjust":/^(?:fill|refill|add)\b/.test(title)?"fill":/^drain\b/.test(title)?"drain":/^disconnect\b/.test(title)?"disconnect":/^(?:connect|reconnect)\b/.test(title)?"connect":"review";
 return validatePublicResearchContext({vehicleId:plan.vehicleId,operation,concept,action});
}
export function exactLocalStepText(doc,step){
 const matches=(doc?.structuredSteps||[]).filter(s=>s.title===step?.title&&Number(s.number)===Number(step?.number)&&s.source?.documentId===doc.id&&s.source?.route===doc.route);
 if(matches.length!==1)return "";
 const s=matches[0];return [s.detail,...(s.substeps||[]).map(x=>x.detail)].filter(Boolean).join("\n").slice(0,4000);
}
function unit(value){let s=String(value||"").toLowerCase().replace(/[·*.\s-]/g,"");return ({nm:"N·m",ftlb:"ft-lb",ftlbf:"ft-lb",inlb:"in-lb",inlbf:"in-lb",mm:"mm",in:"in",qt:"qt",l:"L"})[s]||null;}
const unitPattern=/(?:\b(\d+(?:\.\d+)?)\s*(N\s*[*·.\-]?\s*m|(?:ft|in)\s*[-.*]?\s*lb(?:f)?|mm|in|qt|L)\b)/gi;
export function compareLocalNumbers(text,claim){
 const u=unit(claim?.unit),v=Number(claim?.value);
 if(!u||!Number.isFinite(v)||v<=0||!String(text||"").trim())return "No exact local comparison; verify factory source.";
 const matches=[...String(text).matchAll(unitPattern)].filter(m=>unit(m[2])===u).map(m=>Number(m[1]));
 if(matches.some(n=>n===v))return "Same numeric value appears in this factory step; verify fastener and applicability.";
 if(matches.length)return "Different number appears in this factory step; follow the original source, not this suggestion.";
 return "No comparable unit in the selected factory step; verify the original source.";
}
export function researchFingerprint(plan,doc,step){const text=exactLocalStepText(doc,step);return text?JSON.stringify([1,plan.vehicleId,plan.scope,doc.id,doc.route,step.number,step.title,text]):null;}
export async function localResearchKey(plan,doc,step){const key=researchFingerprint(plan,doc,step);if(!key||!globalThis.crypto?.subtle)return null;const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key));return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");}
const safeURL=value=>{try{const u=new URL(value);if(u.protocol!=="https:"||u.username||u.password||u.port||!u.hostname.includes(".")||/^(?:\d|\[)/.test(u.hostname)||/\.(?:local|internal|localhost)$/.test(u.hostname))return null;u.hash="";return u.href.length<=800?u.href:null;}catch{return null;}};
const clean=(s,max)=>typeof s==="string"?s.replace(/[\u0000-\u001f\u007f]/g," ").replace(/\s+/g," ").trim().slice(0,max):"";
export function cleanResearchSources(rows){
 const result=[];for(const row of Array.isArray(rows)?rows.slice(0,12):[]){const url=safeURL(row?.url),title=clean(row?.title,160),snippet=clean(row?.snippet??row?.content,700);if(!url||!title||!snippet||result.some(r=>r.url===url))continue;result.push({id:result.length+1,url,title,snippet});if(result.length===5)break;}return result;
}
export function cleanResearchAnswer(raw,sources){
 if(!raw||typeof raw!=="object"||Array.isArray(raw))return null;
 const refs=row=>Array.isArray(row?.refs)&&row.refs.length>0&&row.refs.length<=5&&row.refs.every(n=>Number.isSafeInteger(n)&&sources.some(s=>s.id===n))?[...new Set(row.refs)].slice(0,3):[];
 const entries=(rows,max)=> (Array.isArray(rows)?rows.slice(0,max):[]).map(r=>({text:clean(r?.text,300),refs:refs(r)})).filter(r=>r.text&&r.refs.length);
 const answer=entries(raw.answer,4),tools=entries(raw.tools,4),cautions=entries(raw.cautions,3);
 const specs=(Array.isArray(raw.specs)?raw.specs.slice(0,4):[]).map(r=>({label:clean(r?.label,80),value:Number(r?.value),unit:unit(r?.unit),refs:refs(r)})).filter(r=>r.label&&r.unit&&Number.isFinite(r.value)&&r.value>0&&r.value<100000&&r.refs.length);
 return answer.length?{answer,tools,cautions,specs}:null;
}
export function cleanResearchResult(raw){
 if(!raw||raw.status!=="candidate"||!Array.isArray(raw.sources))return null;
 const sources=cleanResearchSources(raw.sources);if(sources.length!==raw.sources.length||sources.some((s,i)=>s.id!==raw.sources[i].id))return null;
 const answer=cleanResearchAnswer(raw,sources);return answer?{status:"candidate",sources,...answer}:null;
}
// A sources-only response is never a verified answer or an offline saved explanation.
export function cleanResearchSourceFallback(raw){
 if(!raw||raw.status!=="unavailable"||!["insufficient_citations","inference_unavailable"].includes(raw.reason)||!Array.isArray(raw.sources)||!raw.sources.length||raw.sources.length>5)return [];
 const sources=cleanResearchSources(raw.sources);
 return sources.length===raw.sources.length&&sources.every((s,i)=>s.id===raw.sources[i].id)?sources:[];
}
export function researchFailureMessage(status,raw){
 if(status===429)return "Free research limit reached. Local evidence and search links still work.";
 if(status===422&&raw?.reason==="insufficient_citations")return "Public sources found, but no cited explanation passed verification. Review the links below.";
 if(status===503&&raw?.reason==="inference_unavailable")return "Public sources found, but the AI explanation could not finish. Review the links below.";
 if(status===502)return "The public search provider is unavailable. Local evidence and search links still work.";
 return "Live research is unavailable. Local evidence and search links still work.";
}
if(typeof window!=="undefined")window.MotorNoteStepResearch={classifyResearchStep,publicResearchQuery,exactLocalStepText,compareLocalNumbers,localResearchKey,cleanResearchResult,cleanResearchSourceFallback,researchFailureMessage};
