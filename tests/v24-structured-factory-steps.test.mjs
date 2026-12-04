import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const engine=require("../public/repair-workspace.js"),planner=require("../public/repair-planner.js");
const doc={id:"factory-1-8341",page:8341,route:"#/v/1/0/8341",sourceLabel:"Factory manual #8341"};
test("structured step evidence preserves instruction, source and scoped torque candidates without executable assignments",()=>{
 const html='<ol class="ARABICNUM"><li><span class="clsEmphBOLD">INSTALL GENERATOR</span><p>Tighten bolt A.</p><p>Torque: 18.5 N*m (14 ft.*lbf)</p></li><li><span class="clsEmphBOLD">CONNECT GENERATOR CONNECTOR</span><p>Connect the connector.</p></li></ol>';
 const outline=engine.extractFactoryListSteps(html);
 assert.equal(outline.length,2);
 const rows=planner.structuredFactorySteps(outline,doc,engine);
 assert.equal(rows.length,2);
 assert.equal(rows[0].source.page,8341);
 assert.equal(rows[0].source.route,doc.route);
 assert.equal(rows[0].source.quote,"INSTALL GENERATOR");
 assert.match(rows[0].instruction,/Tighten bolt A/);
 assert.ok(rows[0].torqueCandidates.some(t=>t.value===18.5));
 assert.equal(rows[1].torqueCandidates.length,0);
 assert.notEqual(rows[0].id,rows[1].id);
 assert.ok(rows.every(r=>!r.executionEnabled&&r.review==="candidate"));
 assert.ok(rows[0].torqueCandidates.every(t=>!t.executionEnabled));
});
test("ambiguous repeated factory headings fall back to the full page rather than guessed highlight",()=>{
 const rows=planner.structuredFactorySteps([{id:"a",title:"INSTALL BOLT",number:1},{id:"b",title:"INSTALL BOLT",number:2}],doc,engine);
 assert.ok(rows.every(r=>r.source.matchMode==="full-page"));
 assert.deepEqual(planner.structuredFactorySteps([],doc,engine),[]);
});
