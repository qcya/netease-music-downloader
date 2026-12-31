'use strict';
// Keep the non-activating blur host directly behind the player. Neither window
// receives HWND_TOPMOST. Both use the same native coordinate space.
let api;
function windowsApi(){
 if(api)return api;
 const u=require('koffi').load('user32.dll');
 api={
  position:u.func('int __stdcall SetWindowPos(uintptr_t,uintptr_t,int,int,int,int,uint32_t)'),
  begin:u.func('uintptr_t __stdcall BeginDeferWindowPos(int)'),
  defer:u.func('uintptr_t __stdcall DeferWindowPos(uintptr_t,uintptr_t,uintptr_t,int,int,int,int,uint32_t)'),
  end:u.func('int __stdcall EndDeferWindowPos(uintptr_t)'),
  bounds:u.func('int __stdcall GetWindowRect(uintptr_t,void *)'),
  dpi:u.func('uint32_t __stdcall GetDpiForWindow(uintptr_t)'),
  cursor:u.func('int __stdcall GetCursorPos(void *)'),
  getKey:u.func('int16_t __stdcall GetAsyncKeyState(int)'),
  metric:u.func('int __stdcall GetSystemMetrics(int)')
 };
 return api;
}
function handle(w){
 const b=w.getNativeWindowHandle();
 return b.length===8?b.readBigUInt64LE():b.readUInt32LE();
}
function placeBehind(window,front){
 if(process.platform!=='win32'||!window?.getNativeWindowHandle||!front?.getNativeWindowHandle)return false;
 return windowsApi().position(handle(window),handle(front),0,0,0,0,0x0013|0x0200|0x0400);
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

// Preserve the pointer-to-corner distance even when the pointer crosses onto
// a screen with another scale. Chromium screenX/Y and rounded DIP bounds can
// both jump at a monitor boundary. Sample the desktop cursor in physical px
// and keep the starting HWND DPI for the duration of this drag.
function beginNativeResize(front,back,grip,readPointer){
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
  if(!atPress?.down)return null; // Touch, released pointer, or simulated DOM input.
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
    if(!updatePair(a,handles,0,0,w,h,2))return false;
    // Windows can apply a second, suggested WM_DPICHANGED rect while the
    // handle passes a DPI boundary. Correct it in the same input sample.
    for(const hwnd of handles){
     if(!a.bounds(hwnd,frame))return false;
     if(frame.readInt32LE(0)!==left||frame.readInt32LE(4)!==top||
        frame.readInt32LE(8)!==left+w||frame.readInt32LE(12)!==top+h)
      return updatePair(a,handles,left,top,w,h,0);
    }
    return true;
   }
  };
 }catch{return null;}
}
module.exports={placeBehind,moveTogether,beginNativeResize};
