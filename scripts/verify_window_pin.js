// 制作：ChatGPT（Codex）｜任务：验证置顶偏好、切回窗口、真实 HWND 拖动及松手回中
'use strict';
const {app,BrowserWindow,screen,ipcMain,net}=require('electron');
function fail(error){console.error(error.stack||error);app.exit(1);}
process.on('uncaughtException',fail);process.on('unhandledRejection',fail);
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const dir=path.join(process.env.MUSIC_FIX_VERIFICATION_ROOT||path.resolve('.validation'),'pin-'+Date.now());
fs.mkdirSync(dir,{recursive:true});
app.setPath('userData',dir);
process.env.MUSIC_DOWNLOADER_TEST_USER_DATA=dir;
process.env.MUSIC_DOWNLOADER_TEST_HIDE_WINDOWS='1';
process.env.MUSIC_DOWNLOADER_TEST_DISABLE_ORIGINAL='1';
app.commandLine.appendSwitch('mute-audio');
process.argv.push('--show');
fs.writeFileSync(path.join(dir,'settings.json'),JSON.stringify({desktopLyricsEnabled:false,disclaimerAcceptedVersion:1}));
const saveFile=path.join(dir,'overlay-layout.json');
const song={id:90000001,name:'窗口测试',ar:[{name:'本地验证'}],al:{},dt:120000};
const list={id:99,name:'听起来很爽的歌（窗口操作按钮与长标题排版验证）',trackCount:1,trackIds:[{id:song.id}],tracks:[song],creator:{userId:99,nickname:'本地测试'}};
net.fetch=async()=>{throw Error('Test is offline');};
require('../right_shift').startRightShift=()=>()=>{};
require('../netease_service').createNeteaseService=()=>({request:async op=>op==='playlist'?{playlist:list}:{result:[list],playlists:[list]}});
const stack=require('../window_stack'),startMove=stack.beginNativeMove;
let pointer=null,presses=0,saves=0,overlay;
stack.beginNativeMove=(front,back,grip)=>{
 const session=startMove(front,back,grip,()=>pointer);
 assert.ok(session);assert.ok(grip.left>0&&grip.top>0);
 presses++;
 return {sample:session.sample,move(p){assert.ok(session.move(p),'native batch');return true;}};
};
const user=require('koffi').load('user32.dll'),getRect=user.func('int __stdcall GetWindowRect(uintptr_t,void *)');
function frame(w){
 const b=Buffer.alloc(16);assert.ok(getRect(w.getNativeWindowHandle().readBigUInt64LE(),b));
 return {x:b.readInt32LE(0),y:b.readInt32LE(4),width:b.readInt32LE(8)-b.readInt32LE(0),height:b.readInt32LE(12)-b.readInt32LE(4)};
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label){
 for(let trial=0;trial<180;trial++){if(await fn())return;await sleep(25);}
 throw Error('Timeout '+label);
}
const factory=require('../desktop_overlay'),create=factory.createDesktopOverlay;
factory.createDesktopOverlay=opts=>overlay=create({...opts,save:rect=>{saves++;opts.save(rect);}});
require('../main');
app.whenReady().then(async()=>{
 let w;
 await until(()=>{w=BrowserWindow.getAllWindows().find(win=>win.webContents.getURL().endsWith('/panel.html'));return w&&overlay?.isVisible();},'panel');
 const ui=code=>w.webContents.executeJavaScript(code,true);
 const other=()=>BrowserWindow.getAllWindows().find(win=>win!==w);
 const hidden=()=>assert.ok(BrowserWindow.getAllWindows().every(win=>!win.isVisible()&&!win.isAlwaysOnTop()));
 const input=(type,x,y)=>w.webContents.sendInputEvent({type,x,y,button:'left',clickCount:1});
 const action=type=>overlay.action(w.webContents,{type});
 const capture=async(name)=>{
  if(!process.env.SHOT_PATH)return;
  fs.mkdirSync(process.env.SHOT_PATH,{recursive:true});
  await ui('document.fonts.ready.then(()=>true)');
  await w.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});await sleep(125);
  const area=name.startsWith('pin-')?{x:0,y:0,width:668,height:222}:undefined;
  const shot=await w.webContents.capturePage(area,{stayHidden:true,stayAwake:true});
  assert.ok(!shot.isEmpty());fs.writeFileSync(path.join(process.env.SHOT_PATH,name+'.png'),shot.toPNG());
 };
 const results=[],displays=screen.getAllDisplays();
 const left=displays.find(d=>d.bounds.x+d.bounds.width===0&&d.bounds.y===0&&d.scaleFactor===1.5);
 const right=displays.find(d=>d.bounds.x===0&&d.bounds.y===0&&d.scaleFactor===1);
 const set=async rect=>{
  overlay.collapse();fs.writeFileSync(saveFile,JSON.stringify({...rect,layoutVersion:3}));overlay.unfold();
  await until(()=>ui('Math.abs(innerWidth-'+rect.width+')<=1&&Math.abs(innerHeight-'+rect.height+')<=1'),'window layout');
  await sleep(120);hidden();
 };
 await until(()=>ui("!!document.querySelector('.netease-card')&&!document.getElementById('window-pin').disabled"),'home');
 const check=async enabled=>{
  await until(()=>ui('musicBridge.getSettings().then(s=>s.playerAlwaysOnTop==='+enabled+')'),'stored pin');
  assert.deepEqual(await ui("[document.querySelector('#window-pin').ariaPressed,document.querySelector('#window-on-top').checked]"),[String(enabled),enabled]);
 };
 await check(true);
 await assert.rejects(ui("musicBridge.setPlayerAlwaysOnTop('false')"));await check(true);
 const topLayout=async back=>{
  const hits=await ui("['#window-pin','.mu-window-close','"+back+"'].map(sel=>{const n=[...document.querySelectorAll(sel)].find(b=>b.offsetWidth);if(!n)return false;const r=n.getBoundingClientRect();return n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))&&r.y>=0&&r.right<=innerWidth&&r.width>=30})");
  assert.deepEqual(hits,[true,true,true],'separate title bar targets for '+back);
 };
 await ui("document.querySelector('.netease-card').click()");
 await until(()=>ui("!!document.querySelector('.mu-playlist-heading')"),'playlist');
 for(const width of [600,668,760,1020,1670]){
  const d=right||screen.getPrimaryDisplay();if(width>d.workArea.width)continue;
  await set({x:d.workArea.x+30,y:d.workArea.y+50,width,height:width===600?380:Math.min(814,d.workArea.height)});
  await topLayout('.mu-page-back');
  const gap=await ui("(()=>{const n=document.querySelector('.mu-playlist-heading h2');return document.querySelector('.mu-playlist-page .mu-page-back').getBoundingClientRect().left-n.getBoundingClientRect().right+parseFloat(getComputedStyle(n).paddingRight)})()");
  assert.ok(gap>=0,'title meets back button at '+width+' margin '+gap);
  if(width===668||width===600)await capture('playlist-'+width);
  await ui("document.querySelector('#account-entry').click()");
  await until(()=>ui("!document.getElementById('settings-view').hidden"),'settings');
  await topLayout('.settings-back');
  if(width===668){
   await capture('pin-on');const state=await ui('musicBridge.getSettings()');
   const mid=await ui("(()=>{const r=document.querySelector('#window-pin').getBoundingClientRect();return [r.x+16,r.y+16]})()");
   input('mouseDown',...mid);input('mouseUp',...mid);await check(false);
   await ui("musicBridge.saveSettings("+JSON.stringify(state)+").then(()=>true)");await check(false);
   await capture('pin-off');
   await ui("document.getElementById('window-on-top').click()");await check(true);
   assert.equal(presses,0,'pin must not start a drag');
  }
  await ui("document.querySelector('.settings-back').click()");
  await until(()=>ui("!!document.querySelector('.mu-playlist-heading')"),'back to playlist');
 }
 let ending=false;
 ipcMain.on('panel:action',(evt,msg)=>{if(evt.sender===w.webContents&&['end','cancel'].includes(msg.type))ending=true;});
 const cases=displays.map(d=>({d,mode:'restore'}));
 if(left&&right)cases.push({d:left,mode:'cross'},{d:right,mode:'cross'},{d:left,mode:'return'});
 for(const {d,mode} of cases){
  const cross=mode!=='restore',scale=d.scaleFactor;
  const x=cross?(d===left?-508:92):d.bounds.x+Math.min(435,d.workArea.width-700);
  const initial={x,y:d.bounds.y+169,width:668,height:Math.min(814,d.workArea.height-175)};
  await set(initial);
  // Simulate a Windows restore to a different position on the same monitor.
  // Exercise real Electron events without showing or activating any HWND.
  w.emit('blur');w.emit('minimize');assert.ok(!overlay.isVisible());assert.equal(other(),undefined);
  w.setBounds({...initial,x:initial.x+(cross?0:32)});
  w.emit('restore');w.emit('focus');await sleep(120);hidden();
  if(!cross){
   const stationary=frame(w);
   for(let i=0;i<6;i++){
    const f=frame(w),ox=Math.round(84*scale),oy=Math.round(22*scale);
    pointer={x:f.x+ox,y:f.y+oy,down:true};
    overlay.action(w.webContents,{type:'begin',kind:'move',mouse:true,native:true,grip:{left:84,top:22}});
    action('end');
    assert.deepEqual(frame(w),f,'click without motion');
    overlay.collapse();overlay.unfold();await sleep(40);
    for(const key of Object.keys(f))assert.ok(Math.abs(frame(w)[key]-stationary[key])<=2,'repeated reopen drift '+key+' '+JSON.stringify([stationary,frame(w)]));
   }
  }
  const glass=other(),start=frame(w),before=saves,oldPresses=presses;
  assert.deepEqual(start,frame(glass));
  assert.equal(await ui('devicePixelRatio'),scale);
  const [gx,gy]=[84,22],sx=Math.round(gx*scale),sy=Math.round(gy*scale);
  const down={x:start.x+sx,y:start.y+sy,down:true};pointer={...down};ending=false;
  input('mouseMove',gx,gy);input('mouseDown',gx,gy);
  await until(()=>presses>oldPresses,'real title press');
  assert.deepEqual(frame(w),start,'stationary press');
  let samples=[],peak=0;
  if(cross){
   const dist=d===left?1080:-1230;
   for(let i=1;i<=120;i++)samples.push([Math.round(dist*i/120),0]);
   if(mode==='return')for(let i=119;i>=-4;i--)samples.push([Math.round(dist*i/120),0]);
  }else{
   for(let i=1;i<=86;i++)samples.push([-i,Math.round(i/4)]);
   for(let i=-85;i<=93;i++)samples.push([i,Math.round(-i/4)]);
  }
  for(const [dx,dy] of samples){
   pointer={x:down.x+dx,y:down.y+dy,down:true};action('move');
   const r=frame(w);assert.deepEqual(r,frame(glass),'glass drift');
   const k=r.width/start.width;
   peak=Math.max(peak,Math.abs(r.x+Math.round(sx*k)-pointer.x),Math.abs(r.y+Math.round(sy*k)-pointer.y));
   if(!cross)assert.deepEqual(r,{...start,x:start.x+dx,y:start.y+dy});
   if(dx===-48&&!cross)screen.emit('display-metrics-changed',{},d,['workArea']);
   if(dx%23===0){await sleep(9);assert.deepEqual(frame(w),r,'no rebound while held');}
  }
  const final=frame(w);assert.ok(peak<=1,'anchor error '+peak);
  pointer={x:0,y:0,down:false};action('move');await sleep(35);
  pointer={...down};action('move');await sleep(35);
  assert.deepEqual(frame(w),final,'release recentering must not change position');
  input('mouseUp',gx,gy);await until(()=>ending,'renderer release');
  assert.equal(saves-before,1);assert.deepEqual(frame(glass),final);
  const saved=JSON.parse(fs.readFileSync(saveFile,'utf8'));
  assert.ok(Math.abs(saved.width-initial.width)<=2&&Math.abs(saved.height-initial.height)<=2,'logical dimensions '+JSON.stringify(saved));
  overlay.collapse();overlay.unfold();await sleep(100);
  for(const key of Object.keys(final))assert.ok(Math.abs(frame(w)[key]-final[key])<=2,'reopen drift '+key);
  assert.deepEqual(frame(w),frame(other()));hidden();
  results.push({mode,scale,samples:samples.length,peak,start,final});
 }
 overlay.close();console.log(JSON.stringify({ok:true,hidden:true,presses,results}));app.quit();
}).catch(fail);
