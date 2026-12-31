'use strict';
const path=require('node:path');
const stack=require('./window_stack');
const {normalizePosition,resolvePosition,snapLyricPosition,fitCaptionY,TOP_BLEED,BOTTOM_BLEED}=require('./lyric_position.js');
function sanitizeLyricShape(rects,width,height){
 const out=[];if(Array.isArray(rects))for(const r of rects.slice(0,64)){
  if(!r||![r.x,r.y,r.width,r.height].every(Number.isFinite)||r.width<=0||r.height<=0)continue;
  const x=Math.max(0,Math.floor(r.x)),y=Math.max(0,Math.floor(r.y));
  const right=Math.min(width,Math.ceil(r.x+r.width)),bottom=Math.min(height,Math.ceil(r.y+r.height));
  if(right>x&&bottom>y)out.push({x,y,width:right-x,height:bottom-y});
 }
 return out.length?out:[{x:0,y:0,width:1,height:1}];
}
/** Floating BrowserWindow stays isolated; only height measurement crosses IPC. */
function createFloatingLyricsController({BrowserWindow,Menu,baseDir,getMainWindow,getSettings,getSavedPosition,onBoundsChanged,onCloseRequest,onOpenSettings,screen,
 fullscreenOwner=stack.fullscreenOwner,desktopActive=stack.desktopActive,nativePin=stack.nativePin,
 pointerDown=stack.primaryDown,promoteCaption=w=>stack.writeNativePin(w,true)}){
 let floating=null,locked=false,currentHeight=88,currentWidth=800,dragStart=null,loaded=false,lastText=null;
 let pinned=false,guard=null,lastFront=null,screenChanged=false;
 const displayEvents=['display-added','display-removed','display-metrics-changed'];
 let lyricShape=null,pendingShape=null,dragShape=null;
 const exists=()=>!!floating&&!floating.isDestroyed();
 const safeSettings=()=>getSettings?.()||{};
 function stopGuard(){clearInterval(guard);guard=null;lastFront=null;}
 function hasText(){return loaded&&!!lastText?.line?.trim();}
 function checkLayer(){
  if(!exists()||!pinned||!hasText()){stopGuard();return;}
  if(!floating.isVisible?.()||floating.isMinimized?.())reconcileVisibility();
  if(!floating.isVisible?.()||floating.isMinimized?.())return;
  const front=desktopActive()?'desktop':fullscreenOwner(floating);
  if(nativePin(floating)===false||(front&&lastFront!==front))promoteCaption(floating);
  lastFront=front;
 }
 function reconcileVisibility(){
  if(!exists())return;
  if(!hasText()){stopGuard();floating.hide?.();return;}
  if(!pinned)stopGuard();
  else if(!guard){
   guard=setInterval(checkLayer,350);guard.unref?.();
  }
  if(floating.isMinimized?.())stack.restoreInactive(floating);
  if(floating.isVisible?.())return;
  if(typeof floating.showInactive==='function')floating.showInactive();else floating.show();
 }
 function setMainFocused(_value){reconcileVisibility();if(guard)checkLayer();}
 function onDisplayChange(){
  if(!exists())return;
  if(dragStart){screenChanged=true;return;}
  screenChanged=false;
  const b=floating.getBounds(),pos=resolvePosition(getSavedPosition?.(),screen,b.width,b.height);
  if(pos&&(b.x!==pos.x||b.y!==pos.y))floating.setPosition(pos.x,pos.y,false);
  if(guard)checkLayer();
 }
 function status(){return {open:exists(),visible:exists()&&!!floating.isVisible?.(),loaded,locked,position:position()};}
 // A cancelled load can reject after the next window has already opened.
 // Retire the owner before starting the native close, never the replacement.
 function retire(owner,error){
  if(!owner||owner!==floating)return false;
  stopGuard();screenChanged=false;
  for(const event of displayEvents)screen?.removeListener?.(event,onDisplayChange);
  floating=null;loaded=false;dragStart=null;lastText=null;
  lyricShape=pendingShape=dragShape=null;
  const main=getMainWindow();
  if(main&&!main.isDestroyed())main.webContents.send('lyrics:status',error?{open:false,error}:{open:false});
  return true;
 }
 function open(){
  if(exists()){reconcileVisibility();return {open:true};}
  const s=safeSettings();
  const width=Math.round(Number(s.width)||800);
  pinned=s.alwaysOnTop!==false;currentWidth=width;
  const saved=getSavedPosition?.();
  const location=resolvePosition(saved,screen,width,currentHeight);
  const owner=floating=new BrowserWindow({...(location||{}),width,height:currentHeight,minWidth:420,maxWidth:1400,minHeight:56,maxHeight:560,
    frame:false,title:'',titleBarStyle:'hidden',autoHideMenuBar:true,transparent:true,hasShadow:false,thickFrame:false,roundedCorners:false,alwaysOnTop:pinned,focusable:false,skipTaskbar:true,resizable:false,maximizable:false,minimizable:false,fullscreenable:false, // Prevent Windows DWM from creating phantom chrome on transparent frameless overlays.
    
    backgroundColor:'#00000000',show:false,webPreferences:{preload:path.join(baseDir,'floating-preload.js'),nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false}});
  // Windows can round the constructor's left and right edges separately
  // at 150% on a negative monitor. Size once from the requested DIPs.
  if(location&&typeof owner.setBounds==='function'&&owner.getBounds?.().width!==width)
   owner.setBounds({...location,width,height:currentHeight},false);
  for(const event of displayEvents)screen?.on?.(event,onDisplayChange);
  // Chromium's ready-to-show is inconsistent for fully transparent windows.
  // Wait for the actual page to load and for real lyric text before showing.
  // The player may have already resolved lyrics before the overlay opens.
  // Retain the most recent payload so the first visible frame is current.
  loaded=false;
  const current=()=>floating===owner&&!owner.isDestroyed();
  const failed=reason=>{
   if(!current())return;
   try{onCloseRequest?.();}catch{}
   if(retire(owner,reason))owner.close();
  };
  owner.on('closed',()=>retire(owner));
  owner.webContents.once('did-finish-load',()=>{
    if(!current())return;
    loaded=true;
    owner.webContents.send('lyrics:settings',safeSettings());
    lock(!!safeSettings().mouseThrough);
    if(lastText)owner.webContents.send('lyrics:text',lastText);
    reconcileVisibility();
  });
  owner.setMenuBarVisibility?.(false);
  const failure='桌面歌词加载失败，请重新打开歌词。';
  owner.webContents.on('did-fail-load',(_event,code,_description,_url,mainFrame)=>{
   if(mainFrame!==false&&code!==-3)failed(failure);
  });
  owner.webContents.on('render-process-gone',()=>failed('桌面歌词已意外关闭，请重新打开歌词。'));
  owner.setBackgroundColor?.('#00000000');
  owner.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  owner.webContents.on('will-navigate',e=>e.preventDefault());
  try{
   const loading=owner.loadFile(path.join(baseDir,'app','floating-lyrics.html'));
   loading?.catch?.(()=>failed(failure));
  }catch{failed(failure);throw Error(failure);}
  return {open:true};
 }
 function position(){
   if(!exists()||typeof floating.getBounds!=='function')return null;
   const {x,y}=floating.getBounds();
   return normalizePosition({x,y});
 }
 function rememberPosition(){
   const point=position();
   if(point)onBoundsChanged?.(point);
   return point;
 }
 function close(){
   if(exists()){
    const owner=floating;
    dragEnd();
    if(retire(owner))owner.close();
   }
   return {open:false};
 }
 function resetPosition(){
   // This is the only operation that deliberately discards saved coordinates.
   dragEnd();
   const old=getSavedPosition?.();
   if(!exists()){
     onBoundsChanged?.(null);
     return {reset:true,previous:normalizePosition(old)};
   }
   const b=floating.getBounds();
   const target=resolvePosition(null,screen,b.width,b.height);
   if(target)floating.setPosition(target.x,target.y,false);
   onBoundsChanged?.(null);
   return {reset:true,position:target};
 }
 function lock(value){if(dragStart)dragEnd();locked=!!value;if(!exists())return {open:false};
  // A true lock must pass BOTH mouse buttons to the underlying desktop window.
  floating.setIgnoreMouseEvents(locked,{forward:true});
  dragStart=null;
  if(guard)checkLayer();
  floating.webContents.send('lyrics:locked',locked);return {open:true,locked}}

 function update(info){
  if(!info||typeof info!=='object')return false;
  lastText={title:String(info.title||'').slice(0,160),line:String(info.line||'').slice(0,500),translation:String(info.translation||'').slice(0,500)};
  lastText.words=Array.isArray(info.words)?info.words.slice(0,500).filter(w=>w&&typeof w.text==='string'&&Number.isFinite(w.time)&&Number.isFinite(w.duration)).map(w=>({text:w.text.slice(0,80),time:Math.max(0,w.time),duration:Math.max(0,Math.min(1200,w.duration))})):[];
  lastText.time=Math.max(0,Number(info.time)||0);lastText.playing=!!info.playing;
  if(!exists())return true;
  if(!loaded)return true;
  floating.webContents.send('lyrics:text',lastText);
  reconcileVisibility();
  return true;
 }
 function applySettings(s){if(!exists())return;
  pinned=s.alwaysOnTop!==false;
  floating.setAlwaysOnTop(pinned);
  const b=floating.getBounds(),work=screen?.getDisplayMatching?.(b)?.workArea;
  const width=Math.round(work?Math.min(s.width,work.width-24):s.width);
  if(currentWidth!==width){
    currentWidth=width;
    floating.setBounds({...b,width:currentWidth,height:currentHeight});
    const location=resolvePosition(position(),screen,width,b.height);
    const actual=floating.getBounds();
    if(location&&(actual.x!==location.x||actual.y!==location.y))floating.setBounds({x:location.x,y:location.y,width:currentWidth,height:currentHeight},false);
  }
  floating.webContents.send('lyrics:settings',s);
  lock(!!s.mouseThrough);
  reconcileVisibility();
 }
 function resizeTo(height){if(!exists())return false;
  if(dragStart)dragStart.resizeHeight=height;
  const h=Math.max(dragStart?.bounds.height||56,Math.min(560,Math.ceil(Number(height)||150)));
  const b=floating.getBounds();if(Math.abs(h-b.height)<2)return true;
  const work=screen?.getDisplayMatching?.(b)?.workArea;
  const maxH=work?Math.max(56,work.height-24):560;
  const next=Math.min(h,maxH);
  const y=work&&!dragStart?fitCaptionY(b.y,work,next):b.y;
  currentHeight=next;
  if(y===b.y&&typeof floating.setSize==='function')floating.setSize(currentWidth,currentHeight,false);
  else floating.setBounds({...b,y,width:currentWidth,height:currentHeight});
  floating.setBackgroundColor?.('#00000000');return true;
 }
 function setLyricShape(rects){
  if(!exists()||process.platform!=='win32'||typeof floating.setShape!=='function')return false;
  const b=floating.getBounds(),next=sanitizeLyricShape(rects,b.width,b.height);
  // A transient empty DOM measurement during capture must not clip a live
  // line down to a single pixel. Empty captions are hidden by visibility.
  if(hasText()&&next.length===1&&next[0].width===1&&next[0].height===1)return false;
  if(dragStart){if(!dragShape)dragShape=lyricShape||next;pendingShape=next;floating.setShape([...dragShape,...next,...(dragStart.outlineRegion||[])]);}
  else{lyricShape=next;pendingShape=dragShape=null;floating.setShape(next);}
  return true;
 }
 function applyPendingShape(){if(exists()&&(pendingShape||dragShape)&&typeof floating.setShape==='function'){lyricShape=pendingShape||lyricShape||dragShape;floating.setShape(lyricShape);}pendingShape=dragShape=null;}
 function dragBegin(frame){
   if(!exists()||locked||dragStart)return false;
   const mouse=frame?.mouse===true;
   if(mouse&&!pointerDown(floating))return false;
   if(guard)checkLayer();
   const cursor=screen.getCursorScreenPoint(),bounds=floating.getBounds();
   const [outline]=sanitizeLyricShape([frame],bounds.width,bounds.height);
   dragStart={mouse,cursor,bounds,lastCursor:cursor,frame:outline.width>1?outline:{x:0,y:0,width:bounds.width,height:bounds.height},snap:{}};
   if(outline.width>1&&lyricShape&&typeof floating.setShape==='function'){
     dragShape=lyricShape;
     const halo={x:outline.x-4,y:outline.y-4,width:outline.width+8,height:outline.height+8};
     dragStart.outlineRegion=sanitizeLyricShape([halo],bounds.width,bounds.height);
     floating.setShape([...lyricShape,...dragStart.outlineRegion]);
   }
   return true;
 }
 function dragMove(){if(!exists()||locked||!dragStart)return false;
   if(dragStart.mouse&&!pointerDown(floating))return false;
   const cursor=screen.getCursorScreenPoint(),b=dragStart.bounds;
   if(cursor.x===dragStart.lastCursor.x&&cursor.y===dragStart.lastCursor.y)return true;
   dragStart.lastCursor=cursor;
   const point={x:Math.round(b.x+cursor.x-dragStart.cursor.x),y:Math.round(b.y+cursor.y-dragStart.cursor.y)};
   const display=screen.getDisplayNearestPoint?.(cursor);
   const snap=snapLyricPosition(point,dragStart.frame,display,dragStart.snap);
   dragStart.snap=snap;dragStart.area=display?.workArea;
   const actual=floating.getBounds();
   if(actual.x!==snap.point.x||actual.y!==snap.point.y){
    dragStart.moved=true;
    floating.setBounds({...snap.point,width:currentWidth,height:currentHeight},false);
   }
   return true;
 }
 function dragEnd(){
   const drag=dragStart;
   if(!drag)return true;
   dragStart=null;
   if(drag.resizeHeight!==undefined)resizeTo(drag.resizeHeight);
   applyPendingShape();
   if(drag.moved){
    // Only constrain the visible words at release. The transparent padding
    // can extend off-screen and the caption can cross monitors freely.
    const a=drag.area,r=drag.frame,b=floating.getBounds();
    if(a){
     const x=Math.round(Math.max(a.x-r.x,Math.min(b.x,a.x+a.width-r.x-r.width)));
     // Reserve space for the translated row even during a one-line interlude.
     const top=a.y-Math.min(TOP_BLEED,r.y);
     const bottom=a.y+a.height-Math.max(r.y+r.height,currentHeight-BOTTOM_BLEED);
     const y=Math.round(Math.max(top,Math.min(b.y,bottom)));
     if(x!==b.x||y!==b.y)floating.setPosition(x,y,false);
    }
    rememberPosition();
   }
   if(screenChanged)onDisplayChange();
   if(guard)checkLayer();
   return true;
 }
 function showMenu(){if(!exists()||locked)return false;
   const menu=Menu.buildFromTemplate([
     {label:'锁定位置（解锁请返回软件设置）',click:()=>lockAndSave(true)},
     {label:'打开歌词设置',click:()=>{if(onOpenSettings){onOpenSettings();return;}const main=getMainWindow();if(main&&!main.isDestroyed()){main.show();main.focus();main.webContents.send('lyrics:open-settings');}}},
     {type:'separator'},
     {label:'关闭桌面歌词',click:()=>{
       try{onCloseRequest?.();}catch(error){const main=getMainWindow();if(main&&!main.isDestroyed())main.webContents.send('lyrics:status',{open:true,error:'保存桌面歌词开关失败：'+String(error.message||error)});return;}
       close();
     }}
   ]);
   menu.popup({window:floating});return true;
 }
 let onLockChange=null;
 function setLockChange(callback){onLockChange=callback;}
 function lockAndSave(value){const result=lock(value);if(onLockChange)onLockChange(locked);return result;}
 function owns(webContents){return exists()&&webContents?.id===floating.webContents.id;}
 return {open,close,status,lock,lockAndSave,setLockChange,update,applySettings,resizeTo,setLyricShape,dragBegin,dragMove,dragEnd,resetPosition,position,showMenu,exists,owns,setMainFocused};
}
module.exports={createFloatingLyricsController,sanitizeLyricShape};
