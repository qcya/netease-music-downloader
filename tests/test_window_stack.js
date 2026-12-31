// 制作：ChatGPT（Codex）｜任务：验证切回全屏窗口时的层级与焦点边界
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {raiseOverFullscreen}=require('../window_stack');
function fixture(activeRect,foreground=2,visibleMonitor=1){
 const calls=[],w={getNativeWindowHandle:()=>Buffer.from([1,0,0,0])};
 const write=(buf,values,offset=0)=>values.forEach((n,i)=>buf.writeInt32LE(n,i*4+offset));
 const api={
  foreground:()=>foreground,
  bounds:(id,r)=>{write(r,id===1?[-2165,253,-1163,1475]:activeRect);return true;},
  monitor:()=>visibleMonitor,
  monitorInfo:(_,m)=>{assert.equal(m.readUInt32LE(0),40);write(m,[-2560,0,0,1600],4);return true;},
  position:(...args)=>{calls.push(args);return true;}
 };
 return {calls,run:()=>raiseOverFullscreen(w,api)};
}
test('fullscreen on the same monitor promotes only our player and never takes focus or moves it',()=>{
 const f=fixture([-2560,0,0,1600]);
 assert.ok(f.run());
 assert.deepEqual(f.calls,[[1,-1,0,0,0,0,0x0213]]);
});
test('a foreground window elsewhere, normal work area, self and missing foreground do not trigger promotion',()=>{
 for(const f of [fixture([0,0,1920,1080]),fixture([-2560,0,0,1529]),fixture([-1500,8,-10,1200]),
                 fixture([],0),fixture([],1),fixture([],2,0)]){
  assert.equal(f.run(),false);assert.deepEqual(f.calls,[]);
 }
});

test('native pin reads actual flags and never changes hidden/minimized windows or focus',()=>{
 const {nativePin,writeNativePin,desktopActive,restoreInactive}=require('../window_stack');
 let style=0x80020,visible=true,minimized=false,cls='Progman';const calls=[];
 const w={getNativeWindowHandle:()=>Buffer.from([1,0,0,0]),isVisible:()=>visible,isMinimized:()=>minimized};
 const api={foreground:()=>5,className:(h,b)=>{assert.equal(h,5);b.write(cls,'utf16le');return cls.length;},
  style:(h,i)=>{assert.deepEqual([h,i],[1,-20]);return style;},
  show:(h,action)=>{assert.deepEqual([h,action],[1,4]);minimized=false;return 1;},
  position:(...args)=>{calls.push(args);return 1;}};
 assert.equal(nativePin(w,api),false);style|=8;assert.equal(nativePin(w,api),true);
 for(const v of [true,false])assert.ok(writeNativePin(w,v,api));
 visible=false;assert.equal(writeNativePin(w,true,api),false);visible=true;
 minimized=true;assert.equal(writeNativePin(w,true,api),false);assert.ok(restoreInactive(w,api));
 assert.equal(restoreInactive(w,api),false);
 assert.deepEqual(calls,[[1,-1,0,0,0,0,0x0213],[1,-2,0,0,0,0,0x0213]]);
 assert.ok(desktopActive(api));cls='WorkerW';assert.ok(desktopActive(api));
 cls='Shell_TrayWnd';assert.equal(desktopActive(api),false);cls='Other';assert.equal(desktopActive(api),false);
});
