import test from "node:test";
import assert from "node:assert/strict";
import {createAutoSyncScheduler} from "../public/garage-sync-auto.mjs";
test("automatic sync is idle-gated, single-flight, and pauses on conflicts",async()=>{
 let now=0,eligible=false,calls=0,result={status:"synchronized"},release;
 const s=createAutoSyncScheduler({eligible:()=>eligible,now:()=>now,run:async()=>{calls++;if(release)await new Promise(r=>release=r);return result;}});
 assert.equal((await s.tick()).status,"deferred");eligible=true;
 assert.equal((await s.tick()).status,"synchronized");assert.equal(calls,1);
 assert.equal((await s.tick()).status,"deferred");now=30000;
 result={status:"review-required"};assert.equal((await s.tick()).status,"review-required");now=90000;
 assert.equal((await s.tick({wake:true})).status,"deferred");s.resume();
 result={status:"synchronized"};release=()=>{};const running=s.tick();assert.equal((await s.tick()).status,"deferred");release();await running;
});
test("automatic retry is bounded and reconnect bypasses delay but not eligibility",async()=>{
 let now=0,eligible=true,calls=0;
 const s=createAutoSyncScheduler({now:()=>now,eligible:()=>eligible,run:async()=>{calls++;throw Error("offline");}});
 assert.equal((await s.tick()).nextAt,30000);assert.equal((await s.tick()).status,"deferred");
 now=30000;assert.equal((await s.tick()).nextAt,90000);
 eligible=false;assert.equal((await s.tick({wake:true})).status,"deferred");
 eligible=true;assert.equal((await s.tick({wake:true})).nextAt,150000);assert.equal(calls,3);
});

 test("authorization failures pause automatic requests until explicit resume",async()=>{
 let now=0,calls=0,result={status:"authorization-required"};
 const scheduler=createAutoSyncScheduler({now:()=>now,eligible:()=>true,run:async()=>{calls++;return result;}});
 assert.equal((await scheduler.tick()).status,"authorization-required");
 now=600000;assert.equal((await scheduler.tick({wake:true})).status,"deferred");assert.equal(calls,1);
 scheduler.resume();result={status:"synchronized"};assert.equal((await scheduler.tick()).status,"synchronized");assert.equal(calls,2);
 });
