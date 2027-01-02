// 制作：ChatGPT（Codex）｜任务：完整播放与片段回归验证
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createSourceAvailability}=require('../source_availability');
const {createPlayer}=require('../app/panel_player');
const {createOriginalAccountApi}=require('../original_account_api');
const url='https://m7.music.126.net/fixture',id='17',song={key:'online:17',id,duration_seconds:159,name:'测试'};
const data=row=>({code:200,data:[{id,url,code:200,...row}]});
function sources(first,second){
 return createSourceAvailability({getBases:()=>[],getAuthState:()=>({enabled:true,revision:1}),trusted:u=>u===url,
  authLookup:async()=>data(first),confirmLookup:second,json:async()=>{throw Error('offline');}});
}
for(const row of [{freeTrialInfo:{start:0,end:27}},{time:27000},{trialInfo:{start:0,end:27000}}]){
 test('same-account full response replaces partial '+JSON.stringify(row),async()=>{
  const calls=[];
  const s=sources(row,async(i,l)=>{calls.push([i,l]);return data({time:159000,br:128000})});
  const r=await s.resolve(id,undefined,{expectedSeconds:159});
  assert.equal(r.state,'available');assert.deepEqual(calls,[[id,'standard']]);
 });
}
test('a real short song remains playable, a truncated response does not',async()=>{
 const s=sources({time:27000},async()=>data({time:27000}));
 assert.equal((await s.resolve(id,undefined,{expectedSeconds:27})).state,'available');
 assert.equal((await s.resolve(id,undefined,{expectedSeconds:159})).state,'unavailable');
});
test('account confirmation uses the existing fallback adapter only',async()=>{
 const calls=[];const api=createOriginalAccountApi({getOriginal:()=>({invoke:()=>assert.fail()}),fallback:(cmd,args)=>calls.push([cmd,args.id])});
 await api.confirm_song_url({id});assert.deepEqual(calls,[['song_url_v1',id]]);
});
function fixture(resolver){
 const played=[],requests=[];
 const audio=Object.assign(new EventTarget(),{paused:true,currentTime:0,duration:NaN,removeAttribute(){this.src=''},load(){
  if(!this.src)return;this.duration=Number(this.src);queueMicrotask(()=>this.dispatchEvent(new Event('loadedmetadata')));
 },pause(){this.paused=true;},async play(){played.push(this.src);this.paused=false;}});
 const player=createPlayer({audio,bridge:{stopOnlinePlayback:async()=>{},streamAudio:async(i,o)=>{requests.push(o);return resolver(i,o)}}});
 return {player,requests,played,audio};
}
test('27s instead of 159s: retry once before emitting audio, never start the clip',async()=>{
 const f=fixture((i,o)=>({streaming:true,url:o.confirmOnly?'159':'27'}));
 assert.equal(await f.player.play(song),true);assert.deepEqual(f.played,['159']);assert.equal(f.requests.length,2);
});
test('two short results are not played, a retry cannot enable a preview',async()=>{
 const f=fixture(()=>({streaming:true,url:'27'}));assert.equal(await f.player.play(song),false);
 assert.match(f.player.state().error,/片段|不完整/);assert.equal(f.requests.length,2);assert.deepEqual(f.played,[]);
 await f.player.toggle();assert.ok(f.requests.every(r=>!r.allowTrial));
});
test('automatic advance skips explicit previews, retries do not enable them',async()=>{
 const f=fixture(i=>({streaming:true,previewOnly:i==='18',url:i==='18'?'27':'159'}));
 await f.player.play(song,[song,{...song,id:'18',key:'online:18'},{...song,id:'19',key:'online:19'}]);
 await f.player.step(1,'ended');assert.equal(f.player.state().track.id,'19');assert.deepEqual(f.played,['159','159']);assert.ok(f.requests.every(r=>!r.allowTrial));
});
test('a pending duration check cannot take control after changing songs',async()=>{
 const f=fixture(i=>({streaming:true,url:i===id?'27':'159'}));
 f.audio.load=function(){if(this.src==='159'){this.duration=159;this.dispatchEvent(new Event('loadedmetadata'));}};
 const old=f.player.play(song);await new Promise(r=>setImmediate(r));
 assert.equal(await f.player.play({...song,key:'online:19',id:'19'}),true);
 assert.equal(await old,false);assert.deepEqual(f.played,['159']);
});
test('a changed account invalidates the confirmation before playback',async()=>{
 let revision=0;
 const s=createSourceAvailability({getBases:()=>[],getAuthState:()=>({enabled:true,revision}),trusted:u=>u===url,
  authLookup:async()=>data({time:27000}),confirmLookup:async()=>{revision++;return data({time:159000});},json:async()=>data({})});
 await assert.rejects(s.resolve(id,undefined,{expectedSeconds:159}),/账号状态/);
});
