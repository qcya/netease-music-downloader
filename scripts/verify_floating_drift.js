// 制作：ChatGPT（Codex）｜任务：核对实际桌面歌词在换歌、缩放、隐藏译文和重开时的锚点
'use strict';
const {app,BrowserWindow,screen,ipcMain}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..');
const {createFloatingLyricsController}=require('../floating_window');
const {normalizeLyrics}=require('../lyric_preferences');
function fail(error){console.error(error.stack||error);app.exit(1);}
process.on('unhandledRejection',fail);process.on('uncaughtException',fail);
app.on('window-all-closed',()=>{});
const tmp=path.join(process.env.MUSIC_FIX_VERIFICATION_ROOT||path.join(root,'.validation'),'drift-'+Date.now());
fs.mkdirSync(tmp,{recursive:true});app.setPath('userData',tmp);app.commandLine.appendSwitch('mute-audio');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const getRect=require('koffi').load('user32.dll').func('int __stdcall GetWindowRect(uintptr_t,void *)');
let win,controller,prefs,cursor;
class HiddenCaption extends BrowserWindow{
 constructor(opts){super({...opts,alwaysOnTop:false,show:false});win=this;}
 showInactive(){}
 setAlwaysOnTop(){}
}
function physical(){
 const b=Buffer.alloc(16);assert.ok(getRect(win.getNativeWindowHandle().readBigUInt64LE(),b));
 return [0,4,8,12].map(i=>b.readInt32LE(i));
}
const ui=s=>win.webContents.executeJavaScript(s,true);
const capture=()=>win.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
async function open(){
 controller.open();
 for(let i=0;i<120&&!controller.status().loaded;i++)await sleep(25);
 assert.ok(controller.status().loaded);await ui('document.fonts.ready.then(()=>true)');
}
const labels=['long','short','loading','one','wide','restored'];
const long={title:'A',line:'ひらがなの位置'.repeat(5),translation:'第一行与第二行的位置测试'.repeat(2)};
const short={title:'B',line:'Testing text alignment',translation:'检查文字位置'};
const lines=[long,short,{title:'C',line:'正在获取歌词…'}, {title:'C',line:'单行'},
 {title:'D',line:'A long line of English text. '.repeat(5),translation:'翻译位置测试'.repeat(15)},long];
// Measure the rendered strokes independently of the DOM boxes. A constant
// line box alone does not guarantee equal visual centres across scripts.
function strokeCenters(image,rect,slots,dpi){
 const bitmap=image.toBitmap({scaleFactor:dpi}),width=rect[2]-rect[0],height=rect[3]-rect[1];
 assert.equal(bitmap.length,width*height*4);
 const first=[height,height],last=[-1,-1];
 const split=slots[1]==null?Infinity:(slots[0]+slots[1])/2;
 for(let y=0;y<height;y++){
  let count=0;
  for(let x=0;x<width;x++){
   const j=(y*width+x)*4;
   if(bitmap[j+3]>=140&&bitmap[j]*255>115*bitmap[j+3])count++;
  }
  if(count<3)continue;
  const row=rect[1]+y<split?0:1;
  first[row]=Math.min(first[row],y);last[row]=y;
 }
 return slots.map((s,k)=>{
  if(s==null)return null;
  assert.ok(last[k]>=first[k],'no rendered caption strokes');
  return rect[1]+(first[k]+last[k])/2;
 });
}
async function sample(d,i){
 const data=lines[i];
 const words=i<2?Array.from(data.line,(text,j)=>({text,time:j*.2,duration:.2})):[];
 controller.update({...data,words,time:.4,playing:false});
 await capture();await sleep(85);
 const image=await capture();
 const rows=await ui("['lyric','translate'].map(id=>{const el=document.getElementById(id);if(el.hidden||!el.textContent)return null;const box=el.getBoundingClientRect(),r=document.createRange();r.selectNodeContents(el);const text=r.getBoundingClientRect();return {size:+parseFloat(getComputedStyle(el).fontSize).toFixed(2),width:text.width,room:el.clientWidth,slot:box.top+box.height/2,center:text.top+text.height/2,top:text.top,bottom:text.bottom,dpi:devicePixelRatio};})");
 assert.ok(rows[0]&&!image.isEmpty());assert.ok(!win.isVisible()&&!win.isAlwaysOnTop());
 const rect=physical();
 for(const r of rows.filter(Boolean)){
  assert.equal(r.dpi,d.scaleFactor);
  assert.ok(r.width<=r.room+1,'text must fit without wrapping');
  assert.ok(rect[1]+r.top*r.dpi>=screen.dipToScreenPoint({x:d.workArea.x+80,y:d.workArea.y}).y-1);
  assert.ok(rect[1]+r.bottom*r.dpi<=rect[3]+1);
 }
 const absolute=key=>rows.map(r=>r?+(rect[1]+r[key]*r.dpi).toFixed(2):null);
 const result={case:labels[i],dpi:d.scaleFactor,rect,dips:win.getBounds(),slot:absolute('slot'),center:absolute('center'),sizes:rows.map(r=>r?.size)};
 result.ink=strokeCenters(image,rect,result.slot,d.scaleFactor);
 console.log(JSON.stringify(result));
 if(process.env.SHOT_PATH){
  fs.mkdirSync(process.env.SHOT_PATH,{recursive:true});
  fs.writeFileSync(path.join(process.env.SHOT_PATH,d.scaleFactor+'-'+labels[i]+'.png'),image.toPNG());
 }
 return result;
}
async function verify(d){
 const a=d.workArea;
 prefs=normalizeLyrics({width:800,fontSize:30,translationSize:18,lineHeight:1.36,mouseThrough:false});
 const x=Math.round(a.x+(a.width-800)/2)+24,initial={x,y:a.y+146};
 const saves=[];
 const displays={getAllDisplays:()=>screen.getAllDisplays(),getPrimaryDisplay:()=>screen.getPrimaryDisplay(),
  getDisplayMatching:b=>screen.getDisplayMatching(b),getDisplayNearestPoint:p=>screen.getDisplayNearestPoint(p),
  getCursorScreenPoint:()=>({...cursor})};
 controller=createFloatingLyricsController({BrowserWindow:HiddenCaption,screen:displays,baseDir:root,getMainWindow:()=>null,
  getSettings:()=>prefs,getSavedPosition:()=>saves.at(-1)||initial,onBoundsChanged:p=>saves.push(p)});
 await open();
 controller.update(long);await capture();await sleep(220);
 cursor={x:x+400,y:a.y+196};
 assert.ok(controller.dragBegin({x:122,y:26,width:556,height:70}));
 cursor.y=a.y+36;controller.dragMove();controller.dragEnd();
 const anchor=physical(),point=controller.position();
 assert.equal(saves.length,1);assert.equal(point.y,a.y-14);
 console.log(JSON.stringify({start:true,anchor,point}));
 const observations=[];
 for(let i=0;i<lines.length;i++){
  if(i===2)controller.lock(true);
  observations.push(await sample(d,i));
 }
 controller.close();await open();
 const reopened=await sample(d,1);
 assert.equal(saves.length,1);
 const first=observations[0];
 for(const r of observations.concat(reopened)){
  assert.deepEqual(r.rect,anchor,'the physical caption frame changed');
  for(let k=0;k<2;k++)if(r.slot[k]!=null){
   assert.ok(Math.abs(r.slot[k]-first.slot[k])<.1,'caption row moved '+JSON.stringify(r));
  }
 }
 for(let k=0;k<2;k++){
  const centers=observations.concat(reopened).map(r=>r.ink[k]).filter(v=>v!==null);
  const delta=Math.max(...centers)-Math.min(...centers);
  assert.ok(delta<=2,'rendered row '+k+' moved '+delta+' physical pixels');
 }
 assert.ok(first.sizes[0]<prefs.fontSize&&observations[1].sizes[0]===prefs.fontSize);
 assert.equal(observations[2].slot[1],null);assert.ok(observations[4].sizes[1]<18);
 controller.lock(false);cursor={x:x+400,y:a.y+40};
 prefs=normalizeLyrics({...prefs,fontSize:64,translationSize:42});
 controller.applySettings(prefs);controller.update(short);await capture();await sleep(140);
 const start=physical();assert.ok(controller.dragBegin());
 for(let i=0;i<120;i++){
  if(i%20===0){
   controller.update(i%40?short:{line:'测试文字'.repeat(80),translation:'双语测试'.repeat(50)});
   await capture(); // Pump the deliberately hidden compositor's animation frame.
  }
  controller.dragMove();await sleep(50);assert.deepEqual(physical(),start);
  if(i%20===12){
   await capture();
   const fits=await ui("['lyric','translate'].map(id=>{const e=document.getElementById(id),r=document.createRange();r.selectNodeContents(e);return {width:r.getBoundingClientRect().width,max:e.clientWidth,space:getComputedStyle(e).whiteSpace,size:getComputedStyle(e).fontSize};})");
   assert.ok(fits.every(r=>r.width<=r.max+1&&r.space==='pre'),'stress lines must fit '+JSON.stringify(fits));
  }
 }
 controller.dragEnd();assert.deepEqual(physical(),start);assert.equal(saves.length,1);controller.close();
}
app.whenReady().then(async()=>{
 ipcMain.handle('lyrics:preferences',()=>prefs);
 ipcMain.handle('lyrics:resize',(_e,h)=>controller.resizeTo(h));
 ipcMain.on('lyrics:shape',(_e,r)=>controller.setLyricShape(r));
 const displays=screen.getAllDisplays().filter(d=>d.workArea.width>=880&&d.workArea.height>=480);
 assert.ok(displays.length);
 for(const d of displays)await verify(d);
 console.log(JSON.stringify({ok:true,scales:displays.map(d=>d.scaleFactor),perDisplay:{transitions:6,stationary:120}}));
 app.quit();
}).catch(fail);
