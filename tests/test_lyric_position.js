'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {normalizePosition,resolvePosition,snapLyricPosition}=require('../lyric_position.js');
const {createFloatingLyricsController}=require('../floating_window.js');
const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const screens=[
 {workArea:{x:0,y:0,width:1920,height:1080}},
 {workArea:{x:-1440,y:0,width:1440,height:900}}
];
const screen={
 getAllDisplays:()=>screens,
 getPrimaryDisplay:()=>screens[0],
 cursor:{x:0,y:0},
 getCursorScreenPoint(){return {...this.cursor}},
 getDisplayMatching:()=>screens[0]
};
test('lyric snap axes lock independently and release beyond the wider threshold',()=>{
 const display={bounds:{x:-1440,y:0,width:1440,height:900},workArea:{x:-1440,y:0,width:1440,height:860}};
 const frame={x:100,y:20,width:600,height:90};
 const center=snapLyricPosition({x:-1125,y:390},frame,display);
 assert.deepEqual(center.point,{x:-1120,y:385});
 const slide=snapLyricPosition({x:-1105,y:530},frame,display,center);
 assert.deepEqual(slide.point,{x:-1120,y:530});
 const released=snapLyricPosition({x:-1099,y:530},frame,display,slide);
 assert.deepEqual(released.point,{x:-1099,y:530});
 assert.deepEqual(snapLyricPosition({x:-705,y:742},frame,display).point,{x:-712,y:738});
});
test('validates saved coordinates; restores negative monitor coords; rescues off-screen settings',()=>{
 assert.deepEqual(normalizePosition({x:-800,y:58}),{x:-800,y:58});
 for(const v of [{x:'42',y:2},{x:NaN,y:1},{x:1.1,y:2},{x:100001,y:3},{x:0},null])assert.equal(normalizePosition(v),null);
 assert.deepEqual(resolvePosition({x:-800,y:58},screen,800,88),{x:-800,y:58});
 assert.deepEqual(resolvePosition({x:1810,y:1050},screen,800,88),{x:1120,y:992});
 assert.deepEqual(resolvePosition({x:7000,y:3000},screen,800,88),{x:560,y:80});
 assert.deepEqual(resolvePosition(null,screen,800,88),{x:560,y:80});
});
function mockController(initial,{dpiRounding=false,...options}={}){
 let saved=initial,latest,menuItems,closeRequests=0,settingsRequests=0;
 const events=[];
 class Window {
   constructor(opts){
     this.options=opts;this.bounds={x:opts.x??0,y:opts.y??0,width:opts.width,height:opts.height};this.closed=false;this.visible=false;
     this.webContents={
       id:99,
       once:(_event,fn)=>{this.onLoad=fn},
       send:(...args)=>events.push(args),
       setWindowOpenHandler(){},on(){}};
     latest=this;
   }
   isDestroyed(){return this.closed}
   loadFile(){this.onLoad?.()}
   setMenuBarVisibility(){}
   setBackgroundColor(){}
   on(name,fn){if(name==='closed')this.onClosed=fn}
   getBounds(){return {...this.bounds}}
   setPosition(x,y){this.bounds.x=x;this.bounds.y=y;if(dpiRounding)this.bounds.width++}
   setBounds(v){this.bounds={...v,width:v.width+(dpiRounding?1:0)}}
   setSize(w,h){this.bounds.width=w;this.bounds.height=h}
   setAlwaysOnTop(){}
   setIgnoreMouseEvents(){}
   isVisible(){return this.visible}
   hide(){this.visible=false}
   show(){this.visible=true}
   showInactive(){this.visible=true}
   close(){this.closed=true;this.onClosed?.()}
 }
 const ctrl=createFloatingLyricsController({
  BrowserWindow:Window,Menu:{buildFromTemplate:items=>{menuItems=items;return {popup(){}}}},baseDir:root,screen,
  getMainWindow:()=>null,getSettings:()=>({width:800,mouseThrough:false,alwaysOnTop:true}),
  getSavedPosition:()=>saved,
  onBoundsChanged:position=>{saved=position},onCloseRequest:()=>{closeRequests++},onOpenSettings:()=>{settingsRequests++},...options
 });
 return {ctrl,get saved(){return saved},get window(){return latest},get menuItems(){return menuItems},get closeRequests(){return closeRequests},get settingsRequests(){return settingsRequests},events};
}
test('drag is persisted once at mouse up; lyric toggle or lock keeps exact location',()=>{
 const c=mockController(null);
 c.ctrl.open();
 assert.deepEqual(c.window.bounds,{x:560,y:80,width:800,height:88});
 screen.cursor={x:700,y:150};
 assert.equal(c.ctrl.dragBegin(),true);
 screen.cursor={x:960,y:255};
 c.ctrl.dragMove();
 assert.deepEqual(c.ctrl.position(),{x:820,y:185});
 assert.equal(c.saved,null,'do not save every mouse movement');
 c.ctrl.dragEnd();
 assert.deepEqual(c.saved,{x:820,y:185});
 c.ctrl.lock(true);c.ctrl.lock(false);
 c.ctrl.applySettings({width:800,mouseThrough:false,alwaysOnTop:true});
 assert.deepEqual(c.ctrl.position(),{x:820,y:185});
 c.ctrl.close();
 c.ctrl.open();
 assert.deepEqual(c.ctrl.position(),{x:820,y:185},'reopening caption must not reset saved position');
 c.ctrl.close();
});
test('stationary cursor and repeated lyric resize do not expand the window at 150% scaling',()=>{
 const c=mockController(null,{dpiRounding:true});c.ctrl.open();screen.cursor={x:700,y:150};c.ctrl.dragBegin();
 for(let i=0;i<30;i++)c.ctrl.dragMove();
 assert.equal(c.window.bounds.width,800,'stationary cursor must not repeatedly move the window');
 screen.cursor={x:780,y:200};c.ctrl.dragMove();
 for(let i=0;i<30;i++)c.ctrl.dragMove();
 assert.ok(c.window.bounds.width<=801,'moving then holding must not accumulate rounding');
 for(let i=0;i<30;i++)c.ctrl.resizeTo(i%2?88:122);
 assert.ok(c.window.bounds.width<=801,'lyric height changes must keep a stable width');
 c.ctrl.dragEnd();c.ctrl.close();
});
test('explicit reset alone clears remembered position and relocates current window',()=>{
 const c=mockController({x:-900,y:180});
 c.ctrl.open();
 assert.deepEqual(c.ctrl.position(),{x:-900,y:180});
 c.ctrl.lock(true);
 const result=c.ctrl.resetPosition();
 assert.equal(result.reset,true);
 assert.equal(c.saved,null);
 assert.deepEqual(c.ctrl.position(),{x:560,y:80});
 c.ctrl.close();c.ctrl.open();
 assert.deepEqual(c.ctrl.position(),{x:560,y:80});
});
test('reset while hidden stores the default preference without enabling desktop lyrics',()=>{
 const c=mockController({x:115,y:80});
 const r=c.ctrl.resetPosition();
 assert.equal(r.reset,true);
 assert.equal(c.saved,null);
 assert.equal(c.ctrl.exists(),false);
});
test('lyrics resolved before opening the overlay are shown immediately',()=>{
 const c=mockController(null);
 assert.equal(c.ctrl.update({title:'歌曲',line:'第一句',translation:'translation'}),true);
 c.ctrl.open();
 assert.equal(c.window.visible,true);
 assert.ok(c.events.some(([channel,data])=>channel==='lyrics:text'&&data.line==='第一句'&&data.translation==='translation'));
 c.ctrl.close();c.ctrl.open();
 assert.equal(c.window.visible,false,'reopening with no new lyrics must not show stale text');
});
test('closing desktop lyrics from its menu persists the switch and preserves its position',()=>{
 const c=mockController({x:400,y:200});c.ctrl.open();c.ctrl.showMenu();
 c.menuItems.find(item=>item.label==='关闭桌面歌词').click();
 assert.equal(c.closeRequests,1);assert.equal(c.ctrl.exists(),false);assert.deepEqual(c.saved,{x:400,y:200});
});
test('overlay settings menu delegates to the top-panel opener',()=>{
 const c=mockController(null);c.ctrl.open();c.ctrl.showMenu();
 c.menuItems.find(item=>item.label==='打开歌词设置').click();
 assert.equal(c.settingsRequests,1);assert.equal(c.ctrl.exists(),true);c.ctrl.close();
});

test('locked lyrics return above a newly focused fullscreen window without new audio events',t=>{
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 const raises=[];
 let fullscreen=0;
 const c=mockController({x:-1120,y:0},{
  getSettings:()=>({width:800,mouseThrough:true,alwaysOnTop:true}),
  fullscreenOwner:()=>fullscreen,
  promoteCaption:w=>{raises.push(w);return true;}
 });
 c.ctrl.open();c.ctrl.update({title:'测试',line:'显示中',playing:true});
 assert.ok(c.ctrl.status().locked);assert.ok(c.window.visible);
 fullscreen=1;c.ctrl.setMainFocused(false);
 t.mock.timers.tick(1000);assert.equal(raises.length,1);
 t.mock.timers.tick(5000);assert.equal(raises.length,1,'no constant reordering');
 fullscreen=2;t.mock.timers.tick(1000);assert.equal(raises.length,2,'switch while player stays hidden');
 fullscreen=0;t.mock.timers.tick(1000);fullscreen=2;t.mock.timers.tick(1000);
 assert.equal(raises.length,3);assert.deepEqual(c.ctrl.position(),{x:-1120,y:0});
 c.ctrl.applySettings({width:800,mouseThrough:true,alwaysOnTop:false});
 fullscreen=3;t.mock.timers.tick(1000);assert.equal(raises.length,3);
 c.ctrl.close();t.mock.timers.tick(3000);assert.equal(raises.length,3);
});
test('an OS-hidden lyric is shown again without activation during playback and never after stop',t=>{
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 const c=mockController(null);c.ctrl.open();
 c.ctrl.update({title:'测试',line:'显示中',playing:true});
 c.window.hide();c.window.show=()=>assert.fail('do not steal focus');
 t.mock.timers.tick(1000);assert.ok(c.window.visible);
 c.ctrl.update({title:'',line:'',playing:false});assert.equal(c.window.visible,false);
 t.mock.timers.tick(2000);assert.equal(c.window.visible,false);c.ctrl.close();
});
test('a display change brings a stranded locked lyric back without erasing its saved monitor',()=>{
 const {EventEmitter}=require('node:events'),displays=Object.assign(new EventEmitter(),screen);
 const position={x:-1120,y:10};
 const c=mockController(position,{screen:displays,getSettings:()=>({width:800,mouseThrough:true,alwaysOnTop:true})});
 c.ctrl.open();c.ctrl.update({line:'显示中',playing:true});assert.deepEqual(c.ctrl.position(),position);
 displays.getAllDisplays=()=>[screens[0]];displays.emit('display-removed');
 assert.deepEqual(c.ctrl.position(),{x:560,y:80});assert.deepEqual(c.saved,position);
 displays.getAllDisplays=()=>screens;displays.emit('display-added');
 assert.deepEqual(c.ctrl.position(),position);assert.ok(c.ctrl.status().locked);
 c.ctrl.close();assert.equal(displays.listenerCount('display-removed'),0);
});

test('unlocking and clicking a lyric does not activate the game or dismiss the caption',()=>{
 const c=mockController({x:-1120,y:12});
 c.ctrl.open();c.ctrl.update({title:'测试',line:'显示中',playing:true});
 assert.equal(c.window.options.focusable,false);
 c.ctrl.lock(true);c.ctrl.lock(false);
 const before=c.ctrl.position();assert.ok(c.ctrl.dragBegin({x:280,y:32,width:240,height:40}));
 c.ctrl.dragEnd();assert.ok(c.window.visible);assert.deepEqual(c.ctrl.position(),before);
 c.ctrl.close();
});

test('click, unlock and stale drag events cannot bury a live pinned lyric',t=>{
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 let top=true,changes=0,down=true;
 const c=mockController({x:300,y:125},{nativePin:()=>top,promoteCaption:()=>{changes++;top=true;},
  pointerDown:()=>down,fullscreenOwner:()=>false,desktopActive:()=>false});
 c.ctrl.open();c.ctrl.update({line:'整句测试'});c.ctrl.lock(true);
 top=false;c.ctrl.lock(false);assert.equal(changes,1);
 screen.cursor={x:700,y:157};assert.ok(c.ctrl.dragBegin({x:285,y:9,width:230,height:52,mouse:true}));
 down=false;screen.cursor={x:10,y:10};c.ctrl.dragMove();c.ctrl.dragEnd();
 assert.deepEqual(c.ctrl.position(),{x:300,y:125});assert.deepEqual(c.saved,c.ctrl.position());
 top=false;t.mock.timers.tick(2000);assert.equal(changes,2);
 assert.ok(c.window.visible);assert.equal(c.ctrl.dragBegin({mouse:true}),false);c.ctrl.close();
});
test('a throw to the display edge leaves the lyric text on the intended monitor',()=>{
 const s={...screen,getDisplayNearestPoint:()=>screens[1],cursor:{x:-720,y:50}};
 const c=mockController({x:-1120,y:0},{screen:s});c.ctrl.open();c.ctrl.update({line:'屏幕边缘'});
 c.ctrl.dragBegin({x:275,y:16,width:250,height:54});s.cursor={x:-1439,y:898};
 c.ctrl.dragMove();c.ctrl.dragEnd();
 const p=c.ctrl.position();assert.ok(p.x+275>=-1440&&p.y+16+54<=900);
 assert.deepEqual(c.saved,p);c.ctrl.close();
});

test('switching tracks preserves an intentional negative overlay origin at the top of the scaled display',()=>{
 const displays=[screens[0],{workArea:{x:-1707,y:0,width:1707,height:1019},scaleFactor:1.5}];
 const s={...screen,getAllDisplays:()=>displays,getDisplayMatching:()=>displays[1],
  getDisplayNearestPoint:()=>displays[1],cursor:{x:-829,y:196}};
 const home={x:-1229,y:-14},saved=[];
 const c=mockController({x:home.x,y:146},{screen:s,getSavedPosition:()=>saved.at(-1)||{x:home.x,y:146},
  onBoundsChanged:p=>saved.push(p)});
 c.ctrl.open();c.ctrl.update({line:'测试文字',translation:'第二行'});c.ctrl.resizeTo(142);
 c.ctrl.dragBegin({x:120,y:26,width:560,height:72});s.cursor={x:-829,y:36};
 c.ctrl.dragMove();c.ctrl.dragEnd();
 assert.deepEqual(c.ctrl.position(),home);assert.deepEqual(saved,[home]);
 for(const locked of [false,true]){
  c.ctrl.lock(locked);
  for(const h of [116,142,121,135,116,142]){
   c.ctrl.update({title:'切换中',line:'不同长度'.repeat(h-115),translation:h===116?'':'下一行'});
   c.ctrl.resizeTo(h);assert.deepEqual(c.ctrl.position(),home,'text height cannot change the drag origin');
  }
 }
 c.ctrl.close();c.ctrl.open();c.ctrl.update({line:'重新打开'});c.ctrl.resizeTo(142);
 assert.deepEqual(c.ctrl.position(),home);assert.deepEqual(saved,[home]);c.ctrl.close();
});
test('an offscreen top margin is preserved only while the visible rows still fit',()=>{
 const point={x:-1120,y:-14};
 assert.deepEqual(resolvePosition(point,screen,800,142),point);
 const clipped=resolvePosition({x:-1120,y:-100},screen,800,142);
 assert.ok(clipped.y>=-24&&clipped.y<=0);
 assert.deepEqual(resolvePosition({x:-1120,y:-300},screen,800,142),{x:560,y:80});
});
