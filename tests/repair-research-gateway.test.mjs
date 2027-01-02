import test from "node:test";
import assert from "node:assert/strict";
import {serveRepairResearch,RESEARCH_MODEL} from "../repair-research-gateway.mjs";
import {classifyResearchStep,publicResearchQuery,compareLocalNumbers,cleanResearchResult} from "../public/step-research-context.mjs";
import {dedicatedPreviewConfig} from "../scripts/prepare-reviewed-preview-reconciliation.mjs";
const origin="https://motornote-guided-preview-claude-manual.phillipstg.workers.dev";
const context={vehicleId:"scion-xb",operation:"spark",concept:"cover",action:"remove"};
const req=(ctx=context,site=origin)=>new Request(site+"/api/repair-research/step",{method:"POST",headers:{origin:site,"x-motornote-step-research":"1","content-type":"application/json"},body:JSON.stringify(ctx)});
const source={title:"Public guide",url:"https://fixture.example/guide",content:"Synthetic public reference"};
const response={answer:[{text:"Fixture explanation",refs:[1]}],tools:[{text:"Fixture socket",refs:[1]}],specs:[{label:"Fixture",value:10,unit:"mm",refs:[1]}],cautions:[]};
test("automatic context emits only standard public enums, no private notes or manual text",()=>{
 const doc={id:"fixture",route:"#/v/1/0/1",title:"Ignition Coil: Removal",steps:[{number:2,title:"REMOVE NO. 2 CYLINDER HEAD COVER"}]};
 const plan={vehicleId:"scion-xb",scope:"Spark plug replacement",documents:[doc],privateNotes:"PRIVATE_NOT_TRANSMITTED"};
 assert.deepEqual(classifyResearchStep(plan,doc,doc.steps[0]),context);
 assert.doesNotMatch(publicResearchQuery(context),/PRIVATE_NOT_TRANSMITTED/);
 assert.equal(publicResearchQuery({...context,notes:"private"}),null);
 assert.equal(classifyResearchStep({...plan,vehicleId:"custom"},doc,doc.steps[0]),null);
});
test("keyless request and AI only see public context and bounded cited snippets",async()=>{
 let n=0,m=0;
 const env={GARAGE_STEP_RESEARCH_PILOT:"enabled",AI:{run:async(model,payload)=>{m++;assert.equal(model,RESEARCH_MODEL);assert.equal(payload.store,false);assert.match(payload.messages[1].content,/Synthetic public reference/);return {response:JSON.stringify(response)};}}};
 const fetcher=async(url,opts)=>{n++;assert.equal(url,"https://api.tavily.com/search");assert.equal(opts.headers["X-Tavily-Access-Mode"],"keyless");assert.equal(opts.headers.Authorization,undefined);assert.equal(opts.redirect,"manual");assert.deepEqual(JSON.parse(opts.body),{query:publicResearchQuery(context),search_depth:"basic",auto_parameters:false,max_results:5,include_answer:false,include_raw_content:false});return Response.json({results:[source]});};
 const r=await serveRepairResearch(req(),env,{authorize:async()=>true,fetcher});
 assert.equal(r.status,200);const data=await r.json();assert.equal(data.sources[0].url,source.url);assert.deepEqual(data.answer,response.answer);assert.ok(cleanResearchResult(data));assert.equal(n,1);assert.equal(m,1);
});
test("unauthorized, production, disabled, excess fields, quota, and missing citations fail closed",async()=>{
 let calls=0;const env={GARAGE_STEP_RESEARCH_PILOT:"enabled",AI:{run:async()=>{calls++;return {response:JSON.stringify({answer:[{text:"No support",refs:[9]}]})};}}};
 const fetcher=async()=>{calls++;return Response.json({results:[source]});};
 assert.equal((await serveRepairResearch(req(),env,{authorize:async()=>false,fetcher})).status,403);
 assert.equal((await serveRepairResearch(req(context,"https://claude-manual.phillipstg.workers.dev"),env,{authorize:async()=>true,fetcher})).status,503);
 assert.equal((await serveRepairResearch(req(),{}, {authorize:async()=>true,fetcher})).status,503);
 assert.equal((await serveRepairResearch(req({...context,private:"never"}),env,{authorize:async()=>true,fetcher})).status,400);
 assert.equal(calls,0);
 assert.equal((await serveRepairResearch(req(),env,{authorize:async()=>true,fetcher:async()=>new Response("",{status:429})})).status,429);assert.equal(calls,0);
 assert.equal((await serveRepairResearch(req(),env,{authorize:async()=>true,fetcher})).status,422);
 assert.equal(calls,2);
 assert.match(compareLocalNumbers("Torque 18 N*m",{value:18,unit:"N·m"}),/Same numeric/);
 assert.match(compareLocalNumbers("Torque 18 N*m",{value:20,unit:"N·m"}),/Different number/);
 assert.match(compareLocalNumbers("Remove four nuts",{value:10,unit:"mm"}),/No comparable/);
});
test("research flag is explicit and dedicated only; no inherited bindings or secrets",()=>{
 const config={name:"claude-manual",main:"worker.js",compatibility_date:"2026-11-01",assets:{binding:"ASSETS",directory:"./public"},r2_buckets:[{binding:"MANUALS",bucket_name:"motornote-manual-site"}]};
 const opts={build:"a".repeat(40),issuer:"https://fixture.cloudflareaccess.com",audience:"b".repeat(64)};
 assert.equal(dedicatedPreviewConfig(config,opts).ai,undefined);
 const approved=dedicatedPreviewConfig(config,{...opts,researchPilot:true});
 assert.deepEqual(approved.ai,{binding:"AI"});assert.equal(approved.vars.GARAGE_STEP_RESEARCH_PILOT,"enabled");assert.equal(approved.r2_buckets.length,1);assert.equal(approved.name,"motornote-guided-preview-claude-manual");
});

test("separate free-tier Worker key uses one basic search, never exposes key or retries on refusal",async()=>{
 const syntheticKey="tvly-fixture-only-not-a-real-key";let calls=0,models=0;
 const env={GARAGE_STEP_RESEARCH_PILOT:"enabled",GARAGE_RESEARCH_TAVILY_KEY:syntheticKey,AI:{run:async(_model,payload)=>{models++;assert.doesNotMatch(JSON.stringify(payload),/fixture-only-not-a-real-key/);return {response:JSON.stringify(response)};}}};
 const call=async(status)=>serveRepairResearch(req(),env,{authorize:async()=>true,fetcher:async(url,opts)=>{calls++;assert.equal(url,"https://api.tavily.com/search");assert.equal(opts.headers.Authorization,"Bearer "+syntheticKey);assert.equal(opts.headers["X-Tavily-Access-Mode"],undefined);assert.equal(opts.redirect,"manual");assert.deepEqual(JSON.parse(opts.body),{query:publicResearchQuery(context),search_depth:"basic",auto_parameters:false,max_results:5,include_answer:false,include_raw_content:false});return status===200?Response.json({results:[source]}):new Response("synthetic refusal",{status});}});
 const good=await call(200);assert.equal(good.status,200);assert.ok(cleanResearchResult(await good.json()));assert.equal(calls,1);assert.equal(models,1);
 for(const status of [429,432,401,403]){const refused=await call(status);assert.equal(refused.status,[429,432].includes(status)?429:502);assert.equal((await refused.json()).status,"unavailable");}
 assert.equal(calls,5);assert.equal(models,1);
 const blocked=await serveRepairResearch(req(),{...env,GARAGE_RESEARCH_TAVILY_KEY:"invalid"},{authorize:async()=>true,fetcher:async()=>{throw Error("must not send malformed credential");}});assert.equal(blocked.status,503);
});
