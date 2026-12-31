// 制作：ChatGPT（Codex）｜任务：真实双窗口、隔离指针和跨屏缩放回归
'use strict';
const {app,BrowserWindow,screen,ipcMain}=require('electron');
function fail(error){console.error(error.stack||error);app.exit(1);}
process.on('uncaughtException',fail);process.on('unhandledRejection',fail);
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const dir=path.join(__dirname,'../.validation','resize-'+Date.now());
fs.mkdirSync(dir,{recursive:true});
app.setPath('userData',dir);
process.env.MUSIC_DOWNLOADER_TEST_USER_DATA=dir;
process.env.MUSIC_DOWNLOADER_TEST_HIDE_WINDOWS='1';
process.env.MUSIC_DOWNLOADER_TEST_DISABLE_ORIGINAL='1';
app.commandLine.appendSwitch('mute-audio');
process.argv.push('--show');
fs.writeFileSync(path.join(dir,'settings.json'),JSON.stringify({desktopLyricsEnabled:false,disclaimerAcceptedVersion:1}));
fs.writeFileSync(path.join(dir,'overlay-layout.json'),JSON.stringify({layoutVersion:3,x:20,y:30,width:760,height:520}));
// No network, no real account or mouse input. Only the physical pointer source
// is replaced. The renderer pointer capture, IPC, HWND and COM brush are real.
const playlists=Array.from({length:60},(_,i)=>({id:i+1,name:'窗口缩放与标题显示测试 '+i,trackCount:i+2}));
require('../netease_service').createNeteaseService=()=>({request:async()=>({result:playlists,playlists})});
const stack=require('../window_stack'),startNative=stack.beginNativeResize;
let pointer=null,batches=0;
stack.beginNativeResize=(w,b,grip)=>{
 const session=startNative(w,b,grip,()=>pointer);
 assert.ok(session,'the native resize path must be active');
 return {sample:session.sample,resize(dx,dy){assert.ok(session.resize(dx,dy));batches++;return true;}};
};
const k=require('koffi'),user=k.load('user32.dll'),getRect=user.func('int __stdcall GetWindowRect(uintptr_t,void *)');
const getStyle=user.func('int32_t __stdcall GetWindowLongW(uintptr_t,int)');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label){
 for(let trial=0;trial<160;trial++){if(await fn())return;await sleep(30);}
 throw Error('Timed out: '+label);
}
function hwnd(w){return w.getNativeWindowHandle().readBigUInt64LE();}
function frame(w){
 const b=Buffer.alloc(16);assert.ok(getRect(hwnd(w),b));
 return {left:b.readInt32LE(),top:b.readInt32LE(4),right:b.readInt32LE(8),bottom:b.readInt32LE(12)};
}
let overlay;
const factory=require('../desktop_overlay'),create=factory.createDesktopOverlay;
factory.createDesktopOverlay=opts=>overlay=create(opts);
require('../main');
app.whenReady().then(async()=>{
 let w;
 await until(()=>{w=BrowserWindow.getAllWindows().find(win=>win.webContents.getURL().endsWith('/panel.html'));return w&&overlay?.isVisible();},'panel');
 const ui=code=>w.webContents.executeJavaScript(code,true);
 await until(()=>ui("!!document.querySelector('.netease-card')"),'card');
 let gesture=false,events=0,layoutMessages=0;
 ipcMain.on('panel:action',(e,m)=>{if(e.sender===w.webContents){
  if(m.type==='begin'&&m.kind==='resize'){gesture=true;events++;}
  if(['cancel','end'].includes(m.type))gesture=false;
 }});
 const send=w.webContents.send.bind(w.webContents);
 w.webContents.send=(...a)=>{if(a[0]==='panel:state')layoutMessages++;return send(...a);};
 const results=[];
 const input=(type,x,y,clickCount=1)=>w.webContents.sendInputEvent({type,x,y,button:'left',clickCount});
 const readLayout=()=>JSON.parse(fs.readFileSync(path.join(dir,'overlay-layout.json'),'utf8'));
 const displays=screen.getAllDisplays();
 const cases=displays.map(d=>({d,mode:'normal'}));
 // Exercise a majority-monitor change in both directions when a high-DPI
 // display directly abuts the left of a normal-DPI display.
 for(const d of displays){
  if(d.bounds.x+d.bounds.width===0&&d.scaleFactor===1.5&&d.bounds.y===0&&
    displays.some(m=>m.bounds.x===0&&m.bounds.y===0&&m.scaleFactor===1&&m.workArea.width>=1720&&m.workArea.height>=1000)){
   cases.push({d,mode:'cross-return'},{d,mode:'cross-release'});
  }
 }
 for(const {d,mode} of cases){
  overlay.collapse();
  const initial={x:d.bounds.x+Math.max(12,d.workArea.width-1050),y:d.bounds.y+76,width:760,height:520,layoutVersion:3};
  if(mode!=='normal')initial.x=-478;
  fs.writeFileSync(path.join(dir,'overlay-layout.json'),JSON.stringify(initial));overlay.unfold();
  const glass=BrowserWindow.getAllWindows().find(win=>win!==w);
  await until(()=>ui('Math.abs(innerWidth-760)<=1&&Math.abs(innerHeight-520)<=1'),'restore dimensions');
  await sleep(150);
  assert.ok(glass&&!glass.isVisible()&&!w.isVisible());
  assert.ok(!w.isAlwaysOnTop()&&!glass.isAlwaysOnTop());
  for(const win of [w,glass])assert.equal(getStyle(hwnd(win),-16)&0x00c40000,0,'no native caption or thick frame');
  const start=frame(w),scale=await ui('devicePixelRatio');
  assert.ok(Math.abs((start.right-start.left)/scale-initial.width)<1.1,'initial OS width');
  assert.ok(Math.abs((start.bottom-start.top)/scale-initial.height)<1.1,'initial OS height');
  assert.equal(scale,d.scaleFactor,'must test actual DPI');
  assert.deepEqual(start,frame(glass),'surfaces must start aligned');
  const [width,height,hit]=await ui('[innerWidth,innerHeight,document.elementFromPoint(innerWidth-22,innerHeight-22)?.closest("#resize-grip")?.id]');
  assert.equal(hit,'resize-grip');
  const down={x:start.right-Math.round(22*scale),y:start.bottom-Math.round(22*scale),down:true};
  pointer={...down};
  const before=batches,layoutBefore=layoutMessages;
  input('mouseMove',width-22,height-22);input('mouseDown',width-22,height-22);
  await until(()=>gesture,'corner press');
  assert.deepEqual(frame(w),start,'press cannot change size or position');
  let previous=start,peak=0,wrongWay=0,steps=0;
  const t=performance.now();
  // First grow past the edge, then reverse on the other display. Keep Y
  // constant on alternate steps. The pointer-to-corner offset must not jump.
  const samples=[];
  for(let i=1;i<=96;i++)samples.push([i*4,Math.floor(i/2)*3]);
  if(mode!=='cross-release')for(let i=95;i>=-26;i--)samples.push([i*4,Math.floor(i/2)*3]);
  for(const [x,y] of samples){
   pointer={x:down.x+Math.round(x*scale),y:down.y+Math.round(y*scale),down:true};
   overlay.action(w.webContents,{type:'move'});
   const real=frame(w);
   assert.deepEqual(real,frame(glass),'real blur host separated');
   assert.equal(real.left,start.left);assert.equal(real.top,start.top);
   if((steps<96&&real.right<previous.right)||(steps>=96&&real.right>previous.right))wrongWay++;
   peak=Math.max(peak,Math.abs(real.right-start.right-(pointer.x-down.x)),Math.abs(real.bottom-start.bottom-(pointer.y-down.y)));
   previous=real;steps++;
   if(steps%12===0){
    await sleep(8);
    assert.deepEqual(frame(w),previous,'drift while held');
   }
  }
  // A one-pixel wiggle must track even on a high-DPI display.
  const atEnd={...pointer},endFrame=previous;
  for(const offset of [1,2,3,2,1,0]){
   pointer={...atEnd,x:atEnd.x+offset,y:atEnd.y-offset};
   overlay.action(w.webContents,{type:'move'});
   previous=frame(w);steps++;
   assert.deepEqual(previous,frame(glass));
   assert.equal(previous.right-endFrame.right,offset);
   assert.equal(endFrame.bottom-previous.bottom,offset);
  }
  assert.ok(peak<=1,'corner separated from cursor by '+peak+' physical px');
  assert.equal(wrongWay,0);
  assert.equal(layoutMessages,layoutBefore,'per-sample layout messages');
  assert.equal(batches-before,steps,'unexpected fallback or extra resize');
  for(let i=0;i<15;i++)overlay.action(w.webContents,{type:'move'});
  assert.equal(batches-before,steps,'stationary pointer caused extra native work');
  pointer.down=false;await sleep(50);
  pointer={...down,x:down.x+50};await sleep(50);
  assert.deepEqual(frame(w),previous,'continuing motion after release');
  input('mouseUp',width-22,height-22);await until(()=>!gesture,'release');
  const saved=readLayout();
  const finalWidth=mode==='cross-release'?1716:656,finalHeight=mode==='cross-release'?996:481;
  assert.equal(saved.width,finalWidth);assert.equal(saved.height,finalHeight);
  assert.equal(layoutMessages-layoutBefore,1,'commit one final layout');
  await w.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
  await until(()=>ui('Math.abs(innerWidth-'+finalWidth+')<=1&&Math.abs(innerHeight-'+finalHeight+')<=1'),'renderer follows user resize');
  const measured=await ui('[innerWidth,innerHeight,document.querySelector("#size-readout").textContent]');
  assert.equal(measured[2],finalWidth+' × '+finalHeight);
  overlay.collapse();overlay.unfold();await sleep(120);
  const restored=frame(w);
  for(const edge in restored)assert.ok(Math.abs(restored[edge]-previous[edge])<=1,'reopen drift on '+edge);
  assert.deepEqual(restored,frame(BrowserWindow.getAllWindows().find(win=>win!==w)),'reopened surfaces must align');
  results.push({mode,scale,steps,peak,wrongWay,batches:batches-before,measured,elapsed:Math.round(performance.now()-t)});
 }
 assert.equal(events,results.length);
 await ui("document.querySelector('#account-entry').click()");
 await until(()=>ui("!document.querySelector('#settings-view').hidden"),'settings');
 await ui("(()=>{const s=document.querySelector('#length-preset');s.value='760';s.dispatchEvent(new Event('change'));})()");
 await until(()=>ui("Math.abs(innerWidth-760)<=1&&Math.abs(innerHeight-520)<=1"),'compact preset');
 const [gx,gy]=await ui('[innerWidth-21,innerHeight-21]');
 const v=frame(w),dpi=await ui('devicePixelRatio');
 pointer={x:v.right-Math.round(21*dpi),y:v.bottom-Math.round(21*dpi),down:true};
 input('mouseMove',gx,gy);input('mouseDown',gx,gy);input('mouseUp',gx,gy);
 input('mouseDown',gx,gy,2);input('mouseUp',gx,gy,2);
 await until(()=>ui('Math.abs(innerWidth-1020)<=1&&Math.abs(innerHeight-668)<=1'),'double-click reset');
 assert.equal(readLayout().width,1020);
 await ui("document.querySelector('.settings-back').click()");
 w.webContents.sendInputEvent({type:'keyDown',keyCode:'K',modifiers:['control']});
 w.webContents.sendInputEvent({type:'keyUp',keyCode:'K',modifiers:['control']});
 await until(()=>ui("document.activeElement.id==='query'"),'quick search');
 assert.ok(!w.isVisible(),'tests must keep real desktop undisturbed');
 overlay.close();console.log(JSON.stringify({ok:true,actualWindows:true,controlledPointer:true,results}));
 app.quit();
}).catch(fail);
