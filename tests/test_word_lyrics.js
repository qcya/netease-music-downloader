const {test}=require('node:test'),assert=require('node:assert/strict'),lrc=require('../app/lrc');
test('YRC keeps real Unicode word timestamps, rests and translated line alignment',()=>{
 const rows=lrc.parseLyrics('[00:01.00]你好 world\n[00:05.00]次の行','[00:01.00]Hello 世界','[1000,3000](1000,500,0)你(1600,800,0)好 (2500,1000,0)world\n[5000,1200](5000,600,0)次の(5600,600,0)行');
 assert.equal(rows[0].text,'你好 world');assert.equal(rows[0].translation,'Hello 世界');assert.equal(rows[0].words[1].time,1.6);assert.equal(rows[0].words[2].duration,1);assert.equal(rows[1].text,'次の行');
});
test('missing or malformed YRC retains ordinary LRC without fabricating word timings',()=>{
 const rows=lrc.parseLyrics('[00:01]普通歌词','','not YRC');assert.equal(rows[0].text,'普通歌词');assert.equal(rows[0].words,undefined);
});
test('word animation interpolates its audio clock, freezes on pause/seek and releases hidden work',()=>{
 const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');let now=0,id=0;const frames=new Map(),window={},document={hidden:false};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../app/word-lyrics.js'),'utf8'),{window,document,WeakMap,performance:{now:()=>now},requestAnimationFrame:f=>{frames.set(++id,f);return id;},cancelAnimationFrame:n=>frames.delete(n)});
 const seen=[],clock=window.MusicWords.clock(t=>seen.push(t));clock.sample(3,true);assert.equal(seen.at(-1),3);now=100;const [key,callback]=frames.entries().next().value;frames.delete(key);callback();assert.equal(seen.at(-1),3.1);
 clock.sample(8,false);assert.equal(frames.size,0);now=2000;assert.equal(seen.at(-1),8);document.hidden=true;clock.sample(9,true);assert.equal(frames.size,0);clock.stop();
});
test('multi-script word focus uses supplied intervals and preserves genuine rests, graphemes and whole words',()=>{
 const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),window={};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../app/word-lyrics.js'),'utf8'),{window});
 const {activeUnit,captionUnits}=window.MusicWords;
 const units=captionUnits(['你','好 ','Hel','lo ','cafe\u0301 ','👨‍👩‍👧‍👦','日','本'].map((text,i)=>({time:i,duration:.8,text})));
 assert.deepEqual(Array.from(units,x=>x.text),['你','好 ','Hello ','cafe\u0301 ','👨‍👩‍👧‍👦','日','本']);
 for(const [time,value] of [[-.1,-1],[0,0],[1,1],[2.1,2],[2.9,-1],[3.2,2],[4.2,3],[7.3,6],[8,-1],[.8,-1]])assert.equal(activeUnit(units,time),value);
 assert.equal(activeUnit([],50),-1);
});

test('split apostrophes, Arabic, Indic and Korean words and joined emoji keep their full visual unit',()=>{
 const vm=require('node:vm'),fs=require('node:fs'),window={};
 vm.runInNewContext(fs.readFileSync(require.resolve('../app/word-lyrics'),'utf8'),{window});
 const {activeUnit,captionUnits}=window.MusicWords;
 const units=captionUnits(['don','’','t ','مر','حبا ','नम','स्ते ','안','녕 ','👩','\u200d','💻','与','你'].map((text,i)=>({time:i,duration:.7,text})));
 assert.deepEqual(Array.from(units,x=>x.text),['don’t ','مرحبا ','नमस्ते ','안녕 ','👩‍💻','与','你']);
 for(const [time,value] of [[1.1,-1],[2.3,0],[4.3,1],[6.3,2],[7.3,3],[9.8,-1],[11.3,4],[13,6]])assert.equal(activeUnit(units,time),value);
});
