'use strict';
// Keep the non-activating blur host in the player's Z band, directly behind it.
// Pointer sessions only change geometry. They never change focus or Z order.
let api;
function windowsApi(){
 if(api)return api;
 const u=require('koffi').load('user32.dll');
 api={
  next:u.func('uintptr_t __stdcall GetWindow(uintptr_t,uint32_t)'),
  position:u.func('int __stdcall SetWindowPos(uintptr_t,intptr_t,int,int,int,int,uint32_t)'),
  begin:u.func('uintptr_t __stdcall BeginDeferWindowPos(int)'),
  defer:u.func('uintptr_t __stdcall DeferWindowPos(uintptr_t,uintptr_t,uintptr_t,int,int,int,int,uint32_t)'),
  end:u.func('int __stdcall EndDeferWindowPos(uintptr_t)'),
  bounds:u.func('int __stdcall GetWindowRect(uintptr_t,void *)'),
  dpi:u.func('uint32_t __stdcall GetDpiForWindow(uintptr_t)'),
  cursor:u.func('int __stdcall GetCursorPos(void *)'),
  getKey:u.func('int16_t __stdcall GetAsyncKeyState(int)'),
  style:u.func('int32_t __stdcall GetWindowLongW(uintptr_t,int)'),
  className:u.func('int __stdcall GetClassNameW(uintptr_t,void *,int)'),
  show:u.func('int __stdcall ShowWindow(uintptr_t,int)'),
  foreground:u.func('uintptr_t __stdcall GetForegroundWindow()'),
  monitorInfo:u.func('int __stdcall GetMonitorInfoW(uintptr_t,void *)'),
  monitor:u.func('uintptr_t __stdcall MonitorFromRect(void *,uint32_t)'),
  monitorDpi:require('koffi').load('shcore.dll').func('int __stdcall GetDpiForMonitor(uintptr_t,int,void *,void *)'),
  metric:u.func('int __stdcall GetSystemMetrics(int)')
 };
 return api;
}
function handle(w){
 const b=w.getNativeWindowHandle();
 return b.length===8?b.readBigUInt64LE():b.readUInt32LE();
}
// Windows can demote an existing HWND while Chromium still reports the
// requested z-order. Check the actual WS_EX_TOPMOST bit before any repair.
const systemApi=()=>process.platform==='win32'?windowsApi():null;
function primaryDown(w,a=systemApi()){
 if(!a||!w?.getNativeWindowHandle)return true;
 // Sample only the primary mouse button, and only for a caption mouse gesture.
 return !!(a.getKey(a.metric(23)?2:1)&0x8000);
}
function nativePin(w,a=systemApi()){
 if(!a||!w?.getNativeWindowHandle||w.isDestroyed?.())return null;
 return !!(a.style(handle(w),-20)&8);
}
function writeNativePin(w,on,a=systemApi()){
 if(!a||!w?.getNativeWindowHandle||w.isDestroyed?.()||!w.isVisible()||w.isMinimized?.())return false;
 return !!a.position(handle(w),on?-1:-2,0,0,0,0,0x0213); // no activate, move, size or owner change
}
function desktopActive(a=systemApi()){
 const active=a?.foreground();
 if(!active)return false;
 const name=Buffer.alloc(128),n=a.className(active,name,64);
 return ['Progman','WorkerW','SHELLDLL_DefView'].includes(name.toString('utf16le',0,n*2));
}
function restoreInactive(w,a=systemApi()){
 if(!a||!w?.getNativeWindowHandle||w.isDestroyed?.()||!w.isMinimized?.())return false;
 a.show(handle(w),4); // SW_SHOWNOACTIVATE restores the last normal placement, leaving focus alone.
 return !w.isMinimized();
}
// Check native geometry and order without reordering healthy windows on a timer.
function pairOutOfSync(back,front,a=systemApi()){
 if(!a||!back?.getNativeWindowHandle||!front?.getNativeWindowHandle)return false;
 const player=handle(front),glass=handle(back);
 if(BigInt(a.next(player,2))!==BigInt(glass))return true; // GW_HWNDNEXT
 const f=Buffer.alloc(16),b=Buffer.alloc(16);
 return !!(a.bounds(player,f)&&a.bounds(glass,b)&&!f.equals(b));
}
function placeBehind(window,front){
 if(process.platform!=='win32'||!window?.getNativeWindowHandle||!front?.getNativeWindowHandle)return false;
 const a=windowsApi(),back=handle(window),player=handle(front);
 const actual=Buffer.alloc(16),rear=Buffer.alloc(16);
 // A freshly created host can differ by one pixel at 150% after restoration.
 // Align to the live player in native coordinates, without moving the player.
 if(a.bounds(player,actual)&&a.bounds(back,rear)&&!actual.equals(rear)){
  const x=actual.readInt32LE(0),y=actual.readInt32LE(4);
  return a.position(back,player,x,y,actual.readInt32LE(8)-x,actual.readInt32LE(12)-y,0x0610);
 }
 return a.position(back,player,0,0,0,0,0x0613);
}
// Some borderless games promote themselves after activation. On that single
// transition, check only the foreground rectangle. Never focus either surface
// or override an intentional minimize, tray hide or disabled pin.
function fullscreenOwner(front,a=systemApi()){
 if(!a||!front?.getNativeWindowHandle)return false;
 const player=handle(front),active=a.foreground();
 if(!active||active===player)return false;
 const bounds=Buffer.alloc(16),monitor=Buffer.alloc(40);
 if(!a.bounds(player,bounds))return false;
 const display=a.monitor(bounds,0); // only the monitor actually containing the player
 monitor.writeUInt32LE(monitor.length);
 if(!display||!a.monitorInfo(display,monitor)||!a.bounds(active,bounds))return false;
 if(bounds.readInt32LE(0)>monitor.readInt32LE(4)||bounds.readInt32LE(4)>monitor.readInt32LE(8)||
    bounds.readInt32LE(8)<monitor.readInt32LE(12)||bounds.readInt32LE(12)<monitor.readInt32LE(16))return false;
 return active;
}
function raiseOverFullscreen(front,a=systemApi()){
 return !!fullscreenOwner(front,a)&&!!a.position(handle(front),-1,0,0,0,0,0x0213);
}
function updatePair(a,handles,x,y,width,height,flags){
 let transaction=a.begin(handles.length);
 if(!transaction)return false;
 // NOZORDER | NOACTIVATE | NOOWNERZORDER. No focus changes or per-frame restacking.
 for(const h of handles){
  transaction=a.defer(transaction,h,0,x,y,width,height,0x214|flags);
  if(!transaction)return false;
 }
 return !!a.end(transaction);
}
function moveTogether(front,back,point,screen){
 if(process.platform!=='win32'||!front?.getNativeWindowHandle||!back?.getNativeWindowHandle||!screen.dipToScreenPoint)return false;
 try{
  const p=screen.dipToScreenPoint(point);
  return updatePair(windowsApi(),[handle(front),handle(back)],p.x,p.y,0,0,1); // NOSIZE
 }catch{return false;}
}

// Always start from the OS frame, including after a taskbar restore. Chromium
// screen coordinates and rounded DIPs can jump at a monitor boundary.
function nativePointer(front,back,readPointer){
 if(process.platform!=='win32'||!front?.getNativeWindowHandle||!back?.getNativeWindowHandle)return null;
 try{
  const a=windowsApi(),handles=[handle(front),handle(back)];
  const frame=Buffer.alloc(16),point=Buffer.alloc(8);
  if(!a.bounds(handles[0],frame))return null;
  const right=frame.readInt32LE(8),bottom=frame.readInt32LE(12);
  const left=frame.readInt32LE(0),top=frame.readInt32LE(4);
  const width=right-left,height=bottom-top;
  // In a straddling window GetDpiForWindow may already report the adjacent
  // screen. Derive the starting scale from the window's real px/DIP geometry.
  const logical=front.getBounds();
  const measured=Math.round(96*width/logical.width)/96;
  const scale=measured>=.75&&measured<=8&&Math.abs(measured*logical.height-height)<=3
   ?measured:a.dpi(handles[0])/96;
  if(!scale)return null;
  const primary=a.metric(23)?2:1; // SM_SWAPBUTTON; check only during this gesture
  const sample=readPointer||(()=>{
   if(!a.cursor(point))return null;
   return {x:point.readInt32LE(),y:point.readInt32LE(4),down:!!(a.getKey(primary)&0x8000)};
  });
  const atPress=sample();
  if(!atPress?.down)return {released:true}; // No held pointer left when IPC arrived.
  function apply(x,y,w,h,flags){
   if(!updatePair(a,handles,x,y,w,h,flags))return false;
   // WM_DPICHANGED may have replaced one of our positions or sizes. Correct
   // only a real mismatch. Ordinary moves remain one NOSIZE transaction.
   for(const hwnd of handles){
    if(!a.bounds(hwnd,frame))return false;
    if(frame.readInt32LE(0)!==x||frame.readInt32LE(4)!==y||
       frame.readInt32LE(8)!==x+w||frame.readInt32LE(12)!==y+h)
     return updatePair(a,handles,x,y,w,h,0);
   }
   return true;
  }
  return {a,frame,apply,scale,sample,atPress,left,top,right,bottom,width,height};
 }catch{return null;}
}

// Use a translated copy of the press-time frame for monitor selection. Using
// the *rescaled* window for that decision can alternate between two DPIs when
// the cursor is still near a seam. Keep the grabbed point under the pointer.
function beginNativeMove(front,back,grip,readPointer){
 const state=nativePointer(front,back,readPointer);
 if(!state||state.released)return state;
 const {a,frame,apply,scale,sample,atPress,left,top,width,height}=state;
 function offset(dip,actual,extent){
  if(!Number.isFinite(dip)||dip<0||dip*scale>extent+1)return actual;
  const px=Math.round(dip*scale);
  return Math.abs(px-actual)<=2?actual:px;
 }
 const dx=offset(grip?.left,atPress.x-left,width),dy=offset(grip?.top,atPress.y-top,height);
 const xDpi=Buffer.alloc(4),yDpi=Buffer.alloc(4);
 const initialMonitor=a.monitor(frame,2); // MONITOR_DEFAULTTONEAREST
 let monitor=initialMonitor,ratio=1,lastX=left+dx,lastY=top+dy;
 return {sample,move(p){
  if(lastX===p.x&&lastY===p.y)return true;
  lastX=p.x;lastY=p.y;
  frame.writeInt32LE(p.x-dx,0);frame.writeInt32LE(p.y-dy,4);
  frame.writeInt32LE(p.x-dx+width,8);frame.writeInt32LE(p.y-dy+height,12);
  const next=a.monitor(frame,2),previous=ratio;
  if(next!==monitor){
   monitor=next;
   if(next===initialMonitor)ratio=1;
   else if(next&&a.monitorDpi(next,0,xDpi,yDpi)===0&&xDpi.readUInt32LE())
    ratio=xDpi.readUInt32LE()/(96*scale);
  }
  return apply(p.x-Math.round(dx*ratio),p.y-Math.round(dy*ratio),
   Math.round(width*ratio),Math.round(height*ratio),previous===ratio?1:0);
 }};
}

// Resizing holds the press-time DPI and the physical top-left fixed.
function beginNativeResize(front,back,grip,readPointer){
 const state=nativePointer(front,back,readPointer);
 if(!state||state.released)return state;
 const {apply,scale,sample,atPress,left,top,right,bottom,width,height}=state;
 const start=(end,offset,current)=>{
  if(!Number.isFinite(offset)||offset<0||offset>48)return current;
  const pressed=end-Math.round(offset*scale);
  // Ignore sub-DIP rounding at rest, but keep motion during IPC delivery.
  return Math.abs(pressed-current)<=2?current:pressed;
 };
 const x=start(right,grip?.right,atPress.x),y=start(bottom,grip?.bottom,atPress.y);
 return {
  sample(){
   const p=sample();
   if(!p)return null;
   return {dx:(p.x-x)/scale,dy:(p.y-y)/scale,down:p.down};
  },
  resize(dx,dy){
   // SWP_NOMOVE keeps the *physical* top-left still, including at 125/150%.
   const w=width+Math.round(dx*scale),h=height+Math.round(dy*scale);
   return apply(left,top,w,h,2);
  }
 };
}
module.exports={pairOutOfSync,placeBehind,moveTogether,beginNativeResize,beginNativeMove,raiseOverFullscreen,fullscreenOwner,
 nativePin,writeNativePin,desktopActive,restoreInactive,primaryDown};
