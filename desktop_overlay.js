'use strict';
// One logical rectangle for persistence. Never accumulate rounding from the
// system's DIP readback, especially on screens to the left of the primary one.
const stack=require('./window_stack');
const MIN_WIDTH=600,MIN_HEIGHT=380;
const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
function fit(bounds,area){
 const available=(value,limit,minimum,fallback)=>Math.round(clamp(Number.isFinite(value)?value:fallback,minimum,limit));
 const width=available(bounds.width,area.width,MIN_WIDTH,Math.min(1020,area.width*.82));
 const height=available(bounds.height,area.height,MIN_HEIGHT,Math.min(668,area.height*.82));
 return {x:Math.round(Number.isFinite(bounds.x)?bounds.x:area.x+(area.width-width)/2),
  y:Math.round(Number.isFinite(bounds.y)?bounds.y:area.y+(area.height-height)/2),width,height};
}
function matching(rect,displays){
 if(!Number.isFinite(rect.x)||!Number.isFinite(rect.y))return null;
 let best=null,max=0;
 for(const display of displays){
  const b=display.bounds||display.workArea;
  const w=Math.min(b.x+b.width,rect.x+rect.width)-Math.max(b.x,rect.x);
  const h=Math.min(b.y+b.height,rect.y+rect.height)-Math.max(b.y,rect.y);
  if(w>0&&h>0&&w*h>max){best=display;max=w*h;}
 }
 return best;
}
function recover(bounds,displays,area){
 const screen=matching(bounds,displays);
 if(screen)return fit(bounds,screen.workArea||screen.bounds);
 return fit({width:bounds.width,height:bounds.height},area);
}
function createDesktopOverlay({
 BrowserWindow,screen,getWindow,ensureWindow,getSaved=()=>({}),getTheme=()=> 'dark',
 save=()=>{},onVisibility=()=>{},applyGlass=require('./native_glass').applyGlass,
 attachBlur=require('./native_blur').attachNeutralBlur,placeBehind=stack.placeBehind,
 moveWindows=stack.moveTogether,beginResize=stack.beginNativeResize,
 beginMove=stack.beginNativeMove,getPinned=()=>true,
 raiseOverFullscreen=stack.raiseOverFullscreen,fullscreenOwner=stack.fullscreenOwner,
 nativePin=stack.nativePin,writeNativePin=stack.writeNativePin,
 desktopActive=stack.desktopActive,restoreInactive=stack.restoreInactive
}){
 let ready=false,requested=false,opened=false,closed=false,listening=false;
 let guard=null,recovery=null,lastFront=null;
 const shown=new WeakSet();
 let minimized=false,pinned,refreshPending=false,settle=null;
 let gesture=null,poll=null,display=null,rect=null,glassHost=null,loadedGlass=null,releaseBlur=null;
 const alive=w=>w&&!w.isDestroyed();
 const nearest=()=>screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
 function bounds(){
  const saved=getSaved()||{};
  return recover(saved.layoutVersion===3?saved:{},screen.getAllDisplays(),nearest().workArea);
 }
 function stopGuard(){
  clearInterval(guard);guard=null;lastFront=null;
 }
 function stopRecovery(){clearInterval(recovery);recovery=null;}
 function checkLayer(){
  const w=getWindow();
  if(!opened||closed||!alive(w)){stopGuard();destroyGlass();return;}
  if(gesture||w.isMinimized?.())return;
  const desktop=pinned&&desktopActive();
  let recovered=false;
  if(desktop){
   // Never expose a host still loading or a deliberately hidden test window.
   for(const target of [w,glassHost]){
    if(!alive(target)||!shown.has(target)||target.isVisible?.())continue;
    target.showInactive?.();recovered=true;
   }
  }
  if(!w.isVisible?.()){if(alive(glassHost)&&glassHost.isVisible?.())destroyGlass();return;}
  if(alive(glassHost)&&glassHost.isVisible?.()&&stack.pairOutOfSync(glassHost,w)){
   if(!placeBehind(glassHost,w))destroyGlass();
   w.webContents.invalidate?.();
  }
  if(!pinned)return;
  const lost=[w,glassHost].some(win=>alive(win)&&win.isVisible?.()&&nativePin(win)===false);
  // The player may have lost focus long before the game or desktop was raised.
  const front=desktop?'desktop':fullscreenOwner(w);
  const changed=front&&front!==lastFront;
  lastFront=front;
  if(!lost&&!changed&&!recovered)return;
  if(changed&&nativePin(w)!==false)writeNativePin(w,true);
  syncStack();
 }
 function syncStack(){
  const w=getWindow();
  if(!opened||!alive(w)||w.isMinimized?.())return;
  pinned??=getPinned()!==false;
  for(const target of [glassHost,w]){
   if(!alive(target)||target.isVisible?.()===false)continue;
   if(target.isVisible?.())shown.add(target);
   if(target.isAlwaysOnTop?.()!==pinned)target.setAlwaysOnTop?.(pinned);
   const actual=nativePin(target);
   if(actual!==null&&actual!==pinned)writeNativePin(target,pinned);
  }
  if(alive(glassHost)&&glassHost.isVisible?.()){
   if(!w.isVisible?.()||(placeBehind(glassHost,w)===false&&w.getNativeWindowHandle))destroyGlass();
  }
  if(!guard){
   guard=setInterval(checkLayer,350);guard.unref?.();
  }
 }
 function cancelSettle(){clearTimeout(settle);settle=null;}
 function blur(){
  finishGesture();cancelSettle();
  const w=getWindow();
  if(!opened||!pinned||!alive(w)||!w.isVisible?.())return;
  settle=setTimeout(()=>{
   settle=null;
   if(!opened||!pinned||w!==getWindow()||!alive(w)||!w.isVisible()||
      w.isFocused?.()||w.isMinimized?.()||gesture)return;
   if(raiseOverFullscreen(w)){lastFront=fullscreenOwner(w);syncStack();}
   else checkLayer();
  },140);
  settle.unref?.();
 }
 function setPinned(value){
  cancelSettle();pinned=value;
  if(!pinned){stopGuard();stopRecovery();}
  syncStack();
 }
 function readFrame(w,exact=false){
  if(!alive(w)||w.isMinimized?.())return;
  const actual=w.getBounds();
  if(actual.width<=0||actual.height<=0||actual.x===-32000||actual.y===-32000)return;
  // Don't feed fractional scaling's rounding error back into the saved size.
  const changedSize=Math.abs(actual.width-rect.width)>2||Math.abs(actual.height-rect.height)>2;
  if(exact||changedSize||Math.abs(actual.x-rect.x)>1||Math.abs(actual.y-rect.y)>1){
   rect={...rect,x:actual.x,y:actual.y};
   if(changedSize){rect.width=actual.width;rect.height=actual.height;}
   display=matching(rect,screen.getAllDisplays())||display;
  }
  if(alive(glassHost)){
   const rear=glassHost.getBounds();
   if(['x','y','width','height'].some(k=>Math.abs(rear[k]-actual[k])>1))glassHost.setBounds(actual);
  }
 }
 function setFrame(w){
  w.setBounds(rect);
  // On a DPI transition Windows may apply WM_DPICHANGED's suggested size on
  // top of Electron's already scaled dimensions. Retry only that transition.
  const actual=w.getBounds();
  if(Math.abs(actual.width-rect.width)>1||Math.abs(actual.height-rect.height)>1)w.setBounds(rect);
 }
 function place(w){
  if(alive(glassHost))setFrame(glassHost);
  setFrame(w);
 }
 function publish(){
  const w=getWindow();
  if(alive(w)&&rect&&display)w.webContents.send('panel:state',{expanded:opened,height:rect.height,
   maxHeight:display.workArea.height,rect:{x:0,y:0,width:rect.width,height:rect.height}});
 }
 function material(enabled){const w=getWindow();if(alive(w))applyGlass(w,{enabled,blur:false});}
 function destroyGlass(){
  const host=glassHost;glassHost=loadedGlass=null;releaseBlur?.();releaseBlur=null;
  if(alive(host))host.destroy();
 }
 function visibilityChanged(visible){
  if(!visible){destroyGlass();return;}
  const w=getWindow();
  if(closed||!opened||!alive(w)||!w.isVisible?.()||w.isMinimized?.())return;
  w.webContents.invalidate?.();
  createGlass();revealGlass();syncStack();
 }
 function revealGlass(){
  const front=getWindow(),host=glassHost;
  if(closed||!opened||!alive(host)||loadedGlass!==host||host.isVisible?.())return;
  if(!alive(front)||!front.isVisible?.()||front.isMinimized?.()||front.webContents.isCrashed?.())return;
  host.showInactive();syncStack();front.webContents.invalidate?.();
 }
 function createGlass(){
  if(alive(glassHost))return;
  // A fixed-size HWND rejects a native batch resize. Both windows have no
  // system frame. Only the explicit corner grip begins a resize.
  const host=new BrowserWindow({...rect,show:false,frame:false,transparent:true,roundedCorners:false,
   thickFrame:false,backgroundColor:'#00000000',resizable:true,maximizable:false,minimizable:false,
   fullscreenable:false,focusable:false,skipTaskbar:true,alwaysOnTop:false,hasShadow:false,
   webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,javascript:false,backgroundThrottling:true}});
  glassHost=host;host.setIgnoreMouseEvents(true);applyGlass(host,{enabled:true});setFrame(host);
  try{releaseBlur=attachBlur(host,{theme:getTheme()});}catch{console.warn('Native blur unavailable; retaining the dark translucent surface.');}
  Promise.resolve(host.loadURL('data:text/html,<html style="background:transparent"></html>')).then(()=>{
   if(closed||!opened||glassHost!==host||!alive(host))return;
   loadedGlass=host;revealGlass();
  }).catch(()=>{if(glassHost===host)destroyGlass();});
 }
 function unfold(){
  if(closed)return;
  ensureListeners();requested=true;
  if(!alive(getWindow())){ready=false;ensureWindow();return;}
  if(!ready)return;
  const w=getWindow();
  w.setSkipTaskbar?.(false);
  if(w.isMinimized?.())w.restore();
  if(minimized)restore();
  if(!opened){
   rect=bounds();display=matching(rect,screen.getAllDisplays())||nearest();
   place(w);opened=true;
  }
  createGlass();publish();material(true);w.show();w.focus();syncStack();onVisibility(true);w.webContents.invalidate?.();
 }
 // Minimising via the taskbar is distinct from closing to the tray. Leave the
 // foreground HWND to Windows so the same button can restore it in place.
 function minimize(){
  if(!opened||closed)return;
  cancelSettle();stopGuard();stopRecovery();minimized=true;opened=false;requested=false;
  finishGesture();destroyGlass();onVisibility(false);publish();
  const w=getWindow();
  if(!pinned||!alive(w)||!w.isMinimized?.())return;
  // Show Desktop can minimize us before Explorer has taken the foreground.
  // A taskbar minimize or deliberate hide must never be undone later.
  let tries=0;
  recovery=setInterval(()=>{
   if(!pinned||!minimized||closed||w!==getWindow()||!alive(w)){stopRecovery();return;}
   if(++tries>=10)stopRecovery();
   if(!desktopActive())return;
   if(w.isMinimized())restoreInactive(w);
   if(!w.isMinimized())restore();
  },90);
  recovery.unref?.();
 }
 function restore(){
  const w=getWindow();
  if(!minimized||closed||!alive(w)||w.isMinimized?.())return;
  stopRecovery();minimized=false;opened=true;requested=true;
  const previous=rect;readFrame(w);
  if(rect!==previous)save({...rect,layoutVersion:3});
  createGlass();material(true);syncStack();publish();onVisibility(true);w.webContents.invalidate?.();
 }
 function finishGesture(){
  if(!gesture)return;
  const {kind,initial,native}=gesture;
  clearInterval(poll);poll=null;gesture=null;
  if(!rect)return;
  if(native)readFrame(getWindow(),kind==='move');
  if(refreshPending){
   refreshPending=false;
   if(opened)refresh();
  }
  const resized=rect.width!==initial.width||rect.height!==initial.height;
  if(resized||rect.x!==initial.x||rect.y!==initial.y)save({...rect,layoutVersion:3});
  if(opened){
   if(kind==='resize'||resized)publish();
   syncStack();
  }
 }
 function suspend(){
  cancelSettle();stopGuard();stopRecovery();requested=false;opened=false;minimized=false;finishGesture();destroyGlass();const w=getWindow();
  if(alive(w)){w.hide();w.setSkipTaskbar?.(true);}
  material(false);onVisibility(false);publish();
 }
 function init(){ready=true;if(requested)unfold();}
 function resize(w,g){
  const {initial,area}=g;
  let dx,dy;
  if(g.native){
   const point=g.native.sample();
   if(!point?.down){finishGesture();return;}
   ({dx,dy}=point);
  }else{
   const cursor=screen.getCursorScreenPoint();
   dx=cursor.x-g.start.x;dy=cursor.y-g.start.y;
  }
  // Size limits belong to the anchored window, not the display currently
  // underneath the pointer. A clamped or stationary drag costs no window work.
  // Keep fractional DIPs until the HWND update. At 150% scaling a single
  // physical pixel is only 2/3 DIP. Rounding here used to skip small steps.
  const width=clamp(initial.width+dx,Math.min(initial.width,MIN_WIDTH),Math.max(initial.width,area.width));
  const height=clamp(initial.height+dy,Math.min(initial.height,MIN_HEIGHT),Math.max(initial.height,area.height));
  if(width!==g.width||height!==g.height){
   g.width=width;g.height=height;
   const next={...initial,width:Math.round(width),height:Math.round(height)};
   const changed=rect.width!==next.width||rect.height!==next.height;
   rect=next;
   const applied=g.native&&alive(glassHost)&&g.native.resize(width-initial.width,height-initial.height);
   if(!applied&&changed)place(w);
  }
 }
 function tick(){
  const g=gesture,w=getWindow();
  if(!g||!rect||!display)return;
  if(!alive(w)){finishGesture();return;}
  if(g.kind==='resize'){resize(w,g);return;}
  if(g.native){
   const p=g.native.sample();
   // On release a game can immediately recenter its cursor, before the
   // renderer's pointerup IPC reaches us. Never use that position to move.
   if(!p?.down||!alive(glassHost)||!g.native.move(p))finishGesture();
   return;
  }
  const cursor=screen.getCursorScreenPoint();
  if(cursor.x===g.last.x&&cursor.y===g.last.y)return;
  g.last=cursor;
  const dx=cursor.x-g.start.x,dy=cursor.y-g.start.y,nextDisplay=screen.getDisplayNearestPoint(cursor);
  const crossed=nextDisplay.id!==display.id||nextDisplay.scaleFactor!==display.scaleFactor;
  display=nextDisplay;
  const before=rect;
  rect=fit({...g.initial,x:g.initial.x+dx,y:g.initial.y+dy},display.workArea);
  const resized=rect.width!==before.width||rect.height!==before.height;
  if(!crossed&&!resized){
   if(!alive(glassHost)||!moveWindows(w,glassHost,{x:rect.x,y:rect.y},screen)){
    for(const target of [w,glassHost])if(alive(target)){
     if(target.setPosition)target.setPosition(rect.x,rect.y);else target.setBounds(rect);
    }
   }
  }else place(w);
 }
 function action(sender,message){
  const w=getWindow();if(!alive(w)||sender!==w.webContents||!message)return false;
  if(message.type==='expand'){unfold();return true;}
  if(message.type==='collapse'){suspend();return true;}
  if(!opened||!rect)return false;
  if(message.type==='begin'&&['move','resize'].includes(message.kind)){
   finishGesture();
   if(message.native&&message.mouse)readFrame(w);
   syncStack();
   const start=!message.native&&Number.isFinite(message.x)&&Number.isFinite(message.y)
    ?{x:message.x,y:message.y}:screen.getCursorScreenPoint();
   const sizing=message.kind==='resize';
   if(sizing)display=matching(rect,screen.getAllDisplays())||display;
   const native=message.native&&message.mouse&&alive(glassHost)?
    (sizing?beginResize:beginMove)(w,glassHost,message.grip):null;
   if(native?.released)return true;
   gesture={kind:message.kind,start,last:start,initial:{...rect},area:{...display.workArea},native,
    width:rect.width,height:rect.height};
   poll=setInterval(tick,sizing?12:8);poll.unref?.();tick();return true;
  }
  if(message.type==='move'){tick();return true;}
  if(message.type==='end'||message.type==='cancel'){
   if(message.type==='end'&&!(gesture?.kind==='move'&&gesture.native))tick();
   finishGesture();return true;
  }
  const preset=message.type==='height'&&Number.isFinite(message.value)?{height:message.value}:
   message.type==='size'&&Number.isFinite(message.width)&&Number.isFinite(message.height)?
    {width:message.width,height:message.height}:null;
  if(!preset)return false;
  finishGesture();display=matching(rect,screen.getAllDisplays())||display;
  rect=fit({...rect,...preset},display.workArea);place(w);syncStack();
  save({...rect,layoutVersion:3});publish();return true;
 }
 function refresh(){
  if(!opened)return;
  if(gesture){refreshPending=true;return;}
  const w=getWindow();if(!alive(w)||w.isMinimized?.())return;
  readFrame(w);
  display=matching(rect,screen.getAllDisplays())||nearest();
  const next=recover(rect,screen.getAllDisplays(),display.workArea);
  if(Object.keys(next).some(key=>rect[key]!==next[key])){rect=next;place(w);}
  syncStack();publish();
 }
 const events=['display-added','display-removed','display-metrics-changed'];
 function ensureListeners(){if(listening)return;listening=true;for(const event of events)screen.on(event,refresh);}
 function setTheme(theme){
  if(!opened||!alive(glassHost))return;
  releaseBlur?.();releaseBlur=null;
  try{releaseBlur=attachBlur(glassHost,{theme});}catch{console.warn('Native blur unavailable; retaining the dark translucent surface.');}
 }
 return {init,unfold,suspend,minimize,restore,visibilityChanged,blur,collapse:suspend,syncStack,setTheme,setPinned,finishGesture,
  toggle(){if(opened||requested)suspend();else unfold();},action,bounds,refresh,
  owns:s=>alive(getWindow())&&getWindow().webContents===s,isVisible:()=>opened,
  close(){closed=true;suspend();if(listening)for(const event of events)screen.removeListener?.(event,refresh);}
 };
}
module.exports={createDesktopOverlay,fit,recover};
