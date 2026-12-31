'use strict';
const {app,BrowserWindow,ipcMain}=require('electron');
process.on('uncaughtException',e=>{console.error(e.stack);app.exit(1);});process.on('unhandledRejection',e=>{console.error(e.stack||e);app.exit(1);});
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..'),dir=path.join(root,'.validation','translation-303-'+Date.now());fs.mkdirSync(dir,{recursive:true});app.setPath('userData',dir);
ipcMain.handle('lyrics:preferences',()=>require('../lyric_preferences').normalizeLyrics({mouseThrough:false}));ipcMain.handle('lyrics:resize',()=>true);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 const w=new BrowserWindow({show:false,x:-12000,y:-12000,width:900,height:160,frame:false,transparent:true,skipTaskbar:true,webPreferences:{preload:path.join(root,'floating-preload.js'),contextIsolation:true,sandbox:true,backgroundThrottling:false,offscreen:true}});
 await w.loadFile(path.join(root,'app/floating-lyrics.html'));const ui=s=>w.webContents.executeJavaScript(s,true);await ui('document.fonts.ready.then(()=>true)');
 const info={title:'字幕测试',line:'晴天 / Tower / 朝',translation:'整句翻译先显示',words:[
  {text:'晴',time:1,duration:.35},{text:'天',time:1.35,duration:.45},
  {text:' / ',time:1.8,duration:0},{text:'Tow',time:2,duration:.24},{text:'er',time:2.24,duration:.36},
  {text:' / ',time:2.6,duration:0},{text:'朝',time:3,duration:.45}
 ],time:.5,playing:false};
 async function sample(time){info.time=time;w.webContents.send('lyrics:text',info);await sleep(85);}
 const state=()=>ui("(()=>{const el=document.getElementById('lyric');return {line:el.textContent,translation:document.getElementById('translate').textContent,words:[...el.querySelectorAll('.timed-word')].map(s=>({text:s.textContent,active:s.classList.contains('is-singing'),opacity:Number(getComputedStyle(s).opacity),x:s.getBoundingClientRect().left,w:s.getBoundingClientRect().width})),hiddenTranslation:[...document.querySelectorAll('#translate span')].some(s=>Number(getComputedStyle(s).opacity)===0)}})()");
 let geometryBefore;
 for(const [t,expected] of [[.5,''],[1.15,'晴'],[1.36,'天'],[1.93,''],[2.1,'Tower'],[2.44,'Tower'],[2.8,''],[3.2,'朝'],[3.8,''],[1.05,'晴']]){
  await sample(t);const s=await state();assert.equal(s.line,info.line);assert.equal(s.translation,info.translation);
  assert.ok(!s.hiddenTranslation&&s.words.length>=4&&s.words.every(word=>word.opacity>=.55),'the entire line and translation must stay visible even before the first word');
  const active=s.words.filter(word=>word.active);assert.equal(active.map(x=>x.text).join('').trim(),expected);
  if(expected)assert.ok(active.every(word=>word.opacity===1)&&s.words.filter(word=>!word.active).every(word=>word.opacity<.9));
  if(process.env.SHOT_PATH&&(t===1.15||t===2.1)){
   fs.mkdirSync(process.env.SHOT_PATH,{recursive:true});
   const shot=await w.webContents.capturePage();
   assert.ok(!shot.isEmpty());
   for(const [name,color] of [['dark','#242632'],['light','#f9fafc']]){
    await ui("document.body.style.setProperty('background-color','"+color+"','important')");
    await sleep(100);
    const preview=await w.webContents.capturePage();
    await ui("document.body.style.removeProperty('background-color')");
    fs.writeFileSync(path.join(process.env.SHOT_PATH,name+'-'+t+'.png'),preview.toPNG());
    if(name==='light'){
     const {width,height}=preview.getSize(),pixels=preview.toBitmap();
     const darkPixels=[0,0];
     for(let i=0;i<pixels.length;i+=4){
      const y=Math.floor(i/4/width);
      if(pixels[i+1]<158)darkPixels[Number(y>height*.43)]++;
     }
     console.log('Light background edge pixels',darkPixels);
     assert.ok(darkPixels[0]>140&&darkPixels[1]>55,'both lines need a readable edge on a white desktop');
    }
   }
   fs.writeFileSync(path.join(process.env.SHOT_PATH,'focus-'+t+'.png'),shot.toPNG());
  }
  const pos=s.words.map(({x,w})=>[x,w]);if(!geometryBefore)geometryBefore=pos;else assert.deepEqual(pos,geometryBefore);
 }
 await sleep(120);assert.equal((await state()).words.find(x=>x.active)?.text,'晴','pause must freeze the active word');
 info.line='日本語の文章';info.translation='这是一段较长翻译'.repeat(30);delete info.words;await sample(4.5);
 const geometry=await ui("['lyric','translate'].map(id=>{const n=document.getElementById(id),r=document.createRange();r.selectNodeContents(n);return {text:r.getBoundingClientRect().width,width:n.clientWidth,space:getComputedStyle(n).whiteSpace}})");assert.ok(geometry.every(n=>n.text<=n.width+1&&n.space==='pre'),JSON.stringify(geometry));
 delete info.words;info.translation='没有逐字时间时保持完整翻译';await sample(4.5);assert.equal(await ui("document.getElementById('translate').textContent"),info.translation);assert.equal(await ui("document.querySelectorAll('.translation-unit').length"),0);
 assert.equal(w.isVisible(),false);w.destroy();console.log(JSON.stringify({ok:true,checks:['full line and translation remain visible','one current CJK or Latin word','stable layout across rests, pause and backward seek','long translated captions remain one line','ordinary LRC fallback','no visible window']}));app.quit();
}).catch(e=>{console.error(e.stack);app.exit(1);});
