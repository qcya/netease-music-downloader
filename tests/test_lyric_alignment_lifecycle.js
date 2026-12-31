'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../app/panel.js'),'utf8');
test('desktop captions request real timings while enabled',async()=>{
 const calls=[],context={settings:{desktopLyricsEnabled:true},lyricsKey:'online:123',lyricRequest:1,lyrics:[{time:0,text:'开头歌词'}],lyricIndex:0,Date,player:{state:()=>({track:{key:'online:123',id:'123'}})},pushDesktopLyrics(){},bridge:{onLyricAlignment(){},alignLyrics:async r=>{calls.push(r);return {lines:[{time:0,text:'开头歌词',words:[{time:0,duration:2,text:'开头歌词'}]}]};}}};
 vm.runInNewContext(source.slice(source.indexOf(" let alignmentRequest="),source.indexOf(' function lyricsState()'))+';this.request=requestWordTimings;',context);await context.request();assert.equal(calls.length,1);assert.equal(context.lyrics[0].words[0].time,0);
 context.settings.desktopLyricsEnabled=false;context.lyrics=[{time:0,text:'新词'}];await context.request();assert.equal(calls.length,1,'no caption views means no new model worker');
});
test('desktop timing is cancelled when disabled and never responds to a second player',()=>{
 let stops=0,starts=0;
 const context={settings:{desktopLyricsEnabled:true},alignmentRequest:'running',
  $:()=>({classList:{toggle(){}},setAttribute(){}}),document:{dispatchEvent(){}},CustomEvent:class{},
  lyricsState:()=>({}),stopAlignment:()=>stops++,requestWordTimings:()=>starts++};
 const line=source.split('\n').find(s=>s.includes('function updateLyricsButton()'));
 vm.runInNewContext(line,context);
 context.updateLyricsButton();assert.equal(starts,1);assert.equal(stops,0);
 context.settings.desktopLyricsEnabled=false;context.updateLyricsButton();assert.equal(stops,1);
 assert.doesNotMatch(source,/onFullscreenActive|openFullscreen|open-fullscreen/);
});
