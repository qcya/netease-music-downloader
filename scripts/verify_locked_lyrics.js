// 制作：ChatGPT（Codex）｜任务：核验锁定歌词在多屏上的坐标、文字、实际裁剪和锁定状态
'use strict';
const {app,BrowserWindow,screen,ipcMain}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
function fail(error){console.error(error.stack||error);app.exit(1);}
process.on('uncaughtException',fail);process.on('unhandledRejection',fail);
const root=path.join(__dirname,'..'),dir=path.join(process.env.MUSIC_FIX_VERIFICATION_ROOT||path.join(root,'.validation'),'caption-'+Date.now());
fs.mkdirSync(dir,{recursive:true});app.setPath('userData',dir);
app.commandLine.appendSwitch('mute-audio');
app.on('window-all-closed',()=>{});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const k=require('koffi'),user=k.load('user32.dll'),gdi=k.load('gdi32.dll');
const windowRect=user.func('int __stdcall GetWindowRect(uintptr_t,void *)');
const getRegion=user.func('int __stdcall GetWindowRgn(uintptr_t,uintptr_t)');
const region=gdi.func('uintptr_t __stdcall CreateRectRgn(int,int,int,int)');
const inside=gdi.func('int __stdcall PtInRegion(uintptr_t,int,int)');
const free=gdi.func('int __stdcall DeleteObject(uintptr_t)');
let w,ctrl,show=0,clickThrough=false,shapes=[],cursor,saves=[],starts=0,ends=0;
const style=user.func('int32_t __stdcall GetWindowLongW(uintptr_t,int)');
async function until(check,what){
 for(let i=0;i<100;i++){if(await check())return;await sleep(20);}
 throw Error('Timeout: '+what);
}
class HiddenCaption extends BrowserWindow {
 constructor(options){super({...options,alwaysOnTop:false,show:false});w=this;}
 showInactive(){show++;}
 setIgnoreMouseEvents(enabled,...args){clickThrough=enabled;super.setIgnoreMouseEvents(enabled,...args);}
 setShape(rects){shapes=rects;super.setShape(rects);}
}
const prefs=require('../lyric_preferences').normalizeLyrics({mouseThrough:true,width:800,originalColor:'#ffffff',fontSize:30,translationSize:18});
const ui=code=>w.webContents.executeJavaScript(code,true);
async function verify(d,label,text,locked=true){
 const image=await w.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
 await sleep(180);
 const shot=await w.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
 const layout=await ui("(()=>{const l=document.getElementById('lyric'),r=document.createRange();r.selectNodeContents(l);const b=r.getBoundingClientRect();return {text:l.textContent,x:b.x,y:b.y,w:b.width,h:b.height,dpi:devicePixelRatio,hidden:l.hidden||document.getElementById('widget').hidden}})()");
 const hwnd=w.getNativeWindowHandle().readBigUInt64LE(),box=Buffer.alloc(16),rgn=region(0,0,0,0);
 assert.ok(windowRect(hwnd,box));const b=w.getBounds();
 const px={x:box.readInt32LE(),y:box.readInt32LE(4),w:box.readInt32LE(8)-box.readInt32LE(),h:box.readInt32LE(12)-box.readInt32LE(4)};
 const kind=getRegion(hwnd,rgn);
 const covers=[.05,.5,.95].map(t=>kind===0||!!inside(rgn,Math.round((layout.x+layout.w*t)*layout.dpi),Math.round((layout.y+layout.h/2)*layout.dpi)));
 free(rgn);
 const pixels=shot.toBitmap();let ink=0;
 for(let i=3;i<pixels.length;i+=4)if(pixels[i]>128)ink++;
 console.log(JSON.stringify({label,b,px,layout,show,through:clickThrough,shape:shapes,kind,covers,ink}));
 if(process.env.SHOT_PATH){fs.mkdirSync(process.env.SHOT_PATH,{recursive:true});fs.writeFileSync(path.join(process.env.SHOT_PATH,label+'.png'),shot.toPNG());}
 assert.equal(layout.text,text);assert.ok(!layout.hidden&&layout.w>0&&layout.h>0);
 assert.ok(!image.isEmpty()&&ink>80);assert.ok(!w.isVisible()&&!w.isAlwaysOnTop());
 assert.equal(clickThrough,locked);assert.equal(ctrl.status().locked,locked);assert.ok(show>0);
 assert.ok(style(hwnd,-20)&0x08000000,'caption cannot activate or take keyboard focus');
 assert.equal(layout.dpi,d.scaleFactor);
 assert.equal(screen.getDisplayMatching(b).id,d.id);
 assert.ok(b.y+layout.y>=d.workArea.y&&b.y+layout.y+layout.h<=d.workArea.y+d.workArea.height);
 assert.ok(covers.every(Boolean),'window shape cuts through the displayed text');
}
app.whenReady().then(async()=>{
 ipcMain.handle('lyrics:preferences',()=>prefs);
 ipcMain.handle('lyrics:resize',(_e,height)=>ctrl.resizeTo(height));
 ipcMain.on('lyrics:shape',(_e,rects)=>ctrl.setLyricShape(rects));
 ipcMain.on('lyrics:drag-begin',(_e,frame)=>{assert.ok(ctrl.dragBegin(frame));starts++;});
 ipcMain.on('lyrics:drag-move',()=>ctrl.dragMove());
 ipcMain.on('lyrics:drag-end',()=>{ctrl.dragEnd();ends++;});
 const displays={
  getAllDisplays:()=>screen.getAllDisplays(),getPrimaryDisplay:()=>screen.getPrimaryDisplay(),
  getDisplayNearestPoint:p=>screen.getDisplayNearestPoint(p),getDisplayMatching:b=>screen.getDisplayMatching(b),
  getCursorScreenPoint:()=>cursor
 };
 let i=0;
 for(const d of screen.getAllDisplays()){
  const pos={x:Math.round(d.workArea.x+(d.workArea.width-800)/2),y:d.workArea.y-14};
  ctrl=require('../floating_window').createFloatingLyricsController({BrowserWindow:HiddenCaption,Menu:{},screen:displays,pointerDown:()=>true,onBoundsChanged:p=>saves.push(p),
    baseDir:root,getMainWindow:()=>null,getSettings:()=>prefs,getSavedPosition:()=>pos});
  ctrl.open();
  const line='测试字幕正在这里显示';
  ctrl.update({line,translation:'',playing:true,title:'位置测试'});
  for(let n=0;n<80&&!ctrl.status().loaded;n++)await sleep(40);
  assert.ok(ctrl.status().loaded);
  await verify(d,'locked-'+i,line);
  ctrl.setMainFocused(false);ctrl.setMainFocused(true);
  ctrl.update({line:'在',translation:'',playing:true,title:'位置测试'});
  await verify(d,'short-'+i,'在');
  ctrl.update({line,translation:'第二行测试',playing:true,title:'位置测试'});
  await verify(d,'double-'+i,line);
  const base=ctrl.position();
  ctrl.lock(false);
  await until(()=>ui("document.getElementById('widget').dataset.locked==='false'"),'unlocked');
  cursor={x:base.x+400,y:base.y+38};saves=[];starts=0;ends=0;
  const input=(type,dx=0)=>w.webContents.sendInputEvent({
   type,button:'left',clickCount:1,x:400+dx,y:38,modifiers:type==='mouseUp'?[]:['leftButtonDown']
  });
  input('mouseDown');await until(()=>starts===1,'press');
  input('mouseUp');await until(()=>ends===1,'release');
  assert.deepEqual(ctrl.position(),base);assert.equal(saves.length,0);
  await verify(d,'click-'+i,line,false);
  input('mouseDown');await until(()=>starts===2,'drag press');
  cursor={x:cursor.x+85,y:cursor.y+154};input('mouseMove',12);
  await until(()=>Math.abs(ctrl.position().y-base.y-154)<=1,'move');
  const moved=ctrl.position();assert.ok(Math.abs(moved.x-base.x-85)<=1);
  ctrl.setLyricShape([]);ctrl.update({line:'移动中换行',playing:true});
  await verify(d,'move-'+i,'移动中换行',false);
  input('mouseUp');await until(()=>ends===2,'drag release');
  assert.deepEqual(saves,[ctrl.position()]);
  ctrl.lock(true);ctrl.update({line,playing:true});
  await verify(d,'relocked-'+i,line);
  ctrl.close();i++;
 }
 console.log(JSON.stringify({ok:true,screens:i}));app.quit();
}).catch(fail);
