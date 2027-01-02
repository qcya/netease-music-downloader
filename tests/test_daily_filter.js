// 制作：ChatGPT（Codex）｜任务：每日好歌推荐完整音源筛选
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createSourceAvailability}=require('../source_availability');
const url='https://m7.music.126.net/fixture';
function service(lookup,auth=()=>({enabled:true,revision:1})){
 return createSourceAvailability({getBases:()=>[],trusted:u=>u===url,getAuthState:auth,authLookup:lookup,
  json:async()=>assert.fail('no anonymous lookup for personal recommendations')});
}
const response=(id,fields={})=>({code:200,data:[{id,code:200,time:159000,url,...fields}]});
test('recommend only confirmed complete rows, including genuine short tracks',async()=>{
 const rows=[{}, {freeTrialInfo:{start:0,end:27}}, {trialInfo:{}}, {time:27000},
  {freeTrialPrivilege:{resConsumable:true,userConsumable:false}}, {url:null},{code:-110},
  {time:0},{id:'999'},{url:'https://invalid.example/a'},{time:27000},{time:NaN}];
 const s=service(async id=>response(id,rows[Number(id)-1]));
 const found=await s.recommendations(rows.map((_,i)=>({id:String(i+1),seconds:i===10?27:159})),'standard');
 assert.deepEqual(found,['1','11']);
});
test('no result on failure or logout, no mixing account generations',async()=>{
 const song=[{id:'1',seconds:159}];let revision=1;
 assert.deepEqual(await service(async()=>{throw Error('network')}).recommendations(song),[]);
 assert.deepEqual(await service(async()=>response('1'),()=>({enabled:false})).recommendations(song),[]);
 const s=service(async id=>{revision++;return response(id)},()=>({enabled:true,revision}));
 assert.deepEqual(await s.recommendations(song),[]);
});
test('filter keeps order, caps concurrency and never hands URLs to the page',async()=>{
 let active=0,peak=0;
 const s=service(async(id,level)=>{active++;peak=Math.max(peak,active);await new Promise(r=>setImmediate(r));active--;
  return level==='exhigh'?response(id):{code:403};});
 const tracks=Array.from({length:12},(_,i)=>({id:String(12-i),seconds:159}));
 assert.deepEqual(await s.recommendations(tracks,'exhigh'),tracks.map(t=>t.id));
 assert.ok(peak<=3);
});
