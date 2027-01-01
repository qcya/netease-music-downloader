'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createDesktopOverlay}=require('../desktop_overlay');
function fixture({holdLoad=false,...options}={}){let main=null,created=0,cursor={x:800,y:400};const windows=[],releases=[];
 class Window{constructor(o={}){this.b={x:o.x??50,y:o.y??50,width:o.width??1000,height:o.height??700};this.boundsWrites=0;this.positions=0;this.visible=false;this.dead=false;this.topmost=false;this.messages=[];this.material=[];this.webContents={send:(c,d)=>this.messages.push({c,d}),once:(_e,f)=>this.loaded=f,on(){},setWindowOpenHandler(){}};windows.push(this);}getBounds(){return this.b}setBounds(v){this.boundsWrites++;this.b={...v}}setPosition(x,y){this.positions++;this.b={...this.b,x,y}}isDestroyed(){return this.dead}show(){this.visible=true}showInactive(){this.visible=true}hide(){this.visible=false}setSkipTaskbar(value){this.skipTaskbar=value}isMinimized(){return !!this.minimized}minimize(){this.visible=false;this.minimized=true}restore(){this.minimized=false}isVisible(){return this.visible}isAlwaysOnTop(){return this.topmost}focus(){}moveTop(){this.topmost=false}setAlwaysOnTop(value){this.topmost=value}setOpacity(value){this.opacity=value}setIgnoreMouseEvents(value){this.ignoresMouse=value}loadURL(){return holdLoad?new Promise(resolve=>{releases.push(resolve)}):Promise.resolve()}destroy(){this.dead=true}setBackgroundMaterial(v){this.material.push(v)}}
 const display={bounds:{x:0,y:0,width:1600,height:1000},workArea:{x:0,y:0,width:1600,height:960}},screen={getCursorScreenPoint:()=>cursor,getAllDisplays:()=>[display],getDisplayNearestPoint:()=>display,getDisplayMatching:()=>display,on(){},removeListener(){}};
 const saved=[],states=[],c=createDesktopOverlay({BrowserWindow:Window,screen,baseDir:'.',getWindow:()=>main,getSaved:()=>({layoutVersion:3,x:100,y:100,width:1000,height:600}),ensureWindow:()=>{main=new Window();created++;},save:v=>saved.push(v),onVisibility:v=>states.push(v),applyGlass:(w,o)=>w.material.push(o.enabled===false?'none':o.blur===false?'chrome':'blur'),...options});
 return {c,screen,get main(){return main},get created(){return created},windows,states,saved,move:p=>cursor=p,release:(i=0)=>releases[i]?.()};
}
const rect=f=>f.main.messages.filter(m=>m.c==='panel:state').at(-1).d.rect;
test('pinning defaults on for both layers and hiding removes both surfaces',async()=>{const f=fixture();f.c.toggle();f.c.init();await Promise.resolve();await Promise.resolve();assert.equal(f.main.topmost,true);assert.equal(f.windows[1].topmost,true);f.c.collapse();assert.equal(f.main.visible,false);assert.equal(f.main.skipTaskbar,true);f.c.unfold();assert.equal(f.main.visible,true);assert.equal(f.main.skipTaskbar,false);const glass=f.windows.at(-1);f.c.suspend();assert.equal(glass.dead,true);assert.equal(f.main.visible,false);assert.equal(f.c.isVisible(),false);f.c.close();});
test('silent startup and bounded light glass layer: foreground stays opaque, glass disappears on hide',()=>{const f=fixture();assert.equal(f.windows.length,0);f.c.toggle();assert.equal(f.created,1);assert.equal(f.main.visible,false);f.c.init();assert.equal(f.main.visible,true);assert.equal(f.windows.length,2,'only bounded glass host and player');const glass=f.windows[1];assert.equal(glass.b.width,1000);assert.equal(glass.b.height,600);assert.equal(glass.b.x,100);assert.equal(glass.b.y,100);assert.equal(glass.opacity,undefined);assert.equal(glass.ignoresMouse,true);assert.deepEqual(glass.material,['blur']);assert.deepEqual(f.main.material,['chrome']);f.c.toggle();assert.equal(f.main.visible,false);assert.equal(glass.dead,true);assert.equal(f.main.dead,false,'audio renderer must survive hiding');f.c.toggle();assert.equal(f.created,1);assert.equal(f.windows.length,3,'new host is created lazily when reopened');f.c.close();});
test('a glass host that finishes loading after collapse cannot reappear',async()=>{const f=fixture({holdLoad:true});f.c.toggle();f.c.init();const glass=f.windows[1];f.c.toggle();f.release();await Promise.resolve();await Promise.resolve();assert.equal(glass.dead,true);assert.equal(glass.visible,false);f.c.close();});
test('a stale glass load cannot overtake a newly reopened host',async()=>{const f=fixture({holdLoad:true});f.c.toggle();f.c.init();const old=f.windows[1];f.c.toggle();f.c.toggle();const fresh=f.windows[2];f.release(0);await Promise.resolve();await Promise.resolve();assert.equal(old.dead,true);assert.equal(old.visible,false);assert.equal(fresh.visible,false);f.release(1);await Promise.resolve();await Promise.resolve();assert.equal(fresh.visible,true);f.c.close();});
test('native player moves and resizes without a full-screen backing surface or stationary-pointer drift',()=>{const f=fixture();f.c.toggle();f.c.init();const old={...f.main.b},sender=f.main.webContents;f.move({x:900,y:500});f.c.action(sender,{type:'begin',kind:'move',x:800,y:400});for(let i=0;i<10;i++)f.c.action(sender,{type:'move'});f.c.action(sender,{type:'end'});assert.equal(f.main.b.x,old.x+100);assert.equal(f.main.b.y,old.y+100);assert.deepEqual(f.windows[1].b,f.main.b,'glass follows player bounds');const moved={...f.main.b};f.c.action(sender,{type:'begin',kind:'resize'});f.move({x:800,y:450});f.c.action(sender,{type:'end'});assert.equal(f.main.b.width,moved.width-100);assert.equal(f.main.b.height,moved.height-50);assert.deepEqual(f.windows[1].b,f.main.b,'glass follows resize');assert.equal(rect(f).x,0);assert.equal(f.saved.at(-1).layoutVersion,3);assert.equal(f.c.action({}, {type:'collapse'}),false);f.c.close();});

test('free dragging can cross the taskbar and either screen edge without clamping or stationary drift',()=>{
 const f=fixture();f.c.toggle();f.c.init();const sender=f.main.webContents;
 f.c.action(sender,{type:'begin',kind:'move',x:800,y:400});f.move({x:-200,y:1400});f.c.action(sender,{type:'move'});f.c.action(sender,{type:'end'});
 assert.equal(f.main.b.x,-900);assert.equal(f.main.b.y,1100);
 const saved={...f.main.b};f.c.action(sender,{type:'begin',kind:'move'});for(let i=0;i<15;i++)f.c.action(sender,{type:'move'});f.c.action(sender,{type:'end'});assert.deepEqual(f.main.b,saved);
 f.move({x:1800,y:1500});f.c.action(sender,{type:'begin',kind:'move',x:-200,y:1400});f.c.action(sender,{type:'end'});assert.equal(f.main.b.x,1100);assert.equal(f.main.b.y,1200);f.c.close();
});
test('native gestures use the OS cursor rather than renderer coordinates from a different DPI space',()=>{
 const f=fixture();f.c.toggle();f.c.init();const before={...f.main.b},sender=f.main.webContents;
 f.c.action(sender,{type:'begin',kind:'move',native:true,x:1200,y:600});
 assert.deepEqual(f.main.b,before,'pressing without moving must not jump');
 f.move({x:900,y:450});f.c.action(sender,{type:'end'});
 assert.equal(f.main.b.x,before.x+100);assert.equal(f.main.b.y,before.y+50);f.c.close();
});
test('offscreen saved rectangles recover only when completely outside all displays',()=>{
 const {recover}=require('../desktop_overlay'),display={bounds:{x:0,y:0,width:1600,height:1000},workArea:{x:0,y:0,width:1600,height:960}};
 assert.equal(recover({x:-400,y:920,width:1000,height:600},[display],display.workArea).y,920);
 assert.equal(recover({x:-400,y:920,width:1000,height:600},[display],display.workArea).x,-400);
 assert.equal(recover({x:2000,y:2000,width:1000,height:600},[display],display.workArea).x,300);
});
test('moving does not resize either HWND or send unchanged renderer layout on every cursor sample',()=>{
 const f=fixture();f.c.toggle();f.c.init();const sender=f.main.webContents,layout=f.main.messages.length,writes=f.windows.map(w=>w.boundsWrites);
 f.c.action(sender,{type:'begin',kind:'move',native:true});
 for(let i=1;i<=120;i++){f.move({x:800+i,y:400+i});f.c.action(sender,{type:'move'});}
 f.c.action(sender,{type:'end'});
 assert.deepEqual(f.windows.map(w=>w.boundsWrites),writes,'position-only dragging must not request 240 full bounds changes');
 assert.equal(f.main.messages.length,layout,'local layout is unchanged while the window moves');assert.deepEqual(f.windows[1].b,f.main.b);assert.equal(f.saved.length,1);f.c.close();
});
test('crossing a display/DPI boundary uses Electron bounds once, then resumes position-only updates',()=>{
 const f=fixture(),first={id:1,scaleFactor:1,workArea:{x:0,y:0,width:1600,height:960}},second={id:2,scaleFactor:1.5,workArea:{x:1600,y:0,width:1706,height:960}};
 f.screen.getDisplayNearestPoint=p=>p.x<1600?first:second;f.c.toggle();f.c.init();const before=f.main.boundsWrites,sender=f.main.webContents;
 f.c.action(sender,{type:'begin',kind:'move',native:true});f.move({x:1700,y:400});f.c.action(sender,{type:'move'});assert.equal(f.main.boundsWrites,before+1);assert.deepEqual(f.main.b,f.windows[1].b);
 f.move({x:1800,y:400});f.c.action(sender,{type:'end'});assert.equal(f.main.boundsWrites,before+1);assert.deepEqual(f.main.b,f.windows[1].b);f.c.close();
});

test('shrinking past zero holds the minimum without writes or bouncing to the default',()=>{
 const f=fixture();f.c.toggle();f.c.init();
 const action=message=>f.c.action(f.main.webContents,message);
 action({type:'begin',kind:'resize'});
 f.move({x:-200,y:-200});action({type:'move'});
 assert.deepEqual(f.main.b,{x:100,y:100,width:600,height:380});
 const writes=f.main.boundsWrites;
 for(let i=0;i<24;i++){f.move({x:-200-i,y:-200-i});action({type:'move'});}
 assert.equal(f.main.boundsWrites,writes);
 f.c.collapse();action({type:'end'});action({type:'cancel'});
 assert.deepEqual(f.saved,[{...f.main.b,layoutVersion:3}]);
 assert.deepEqual(f.main.b,f.windows[1].b);f.c.close();
});
test('only the starting window limits size while the pointer crosses to a shorter display',()=>{
 const f=fixture(),large={id:1,workArea:{x:0,y:0,width:1600,height:960}},
  small={id:2,workArea:{x:1600,y:0,width:900,height:540}};
 f.screen.getAllDisplays=()=>[large,small];f.screen.getDisplayNearestPoint=p=>p.x<1600?large:small;
 f.c.toggle();f.c.init();
 const action=message=>f.c.action(f.main.webContents,message);
 f.move({x:1510,y:350});action({type:'begin',kind:'resize',native:true});
 f.move({x:1650,y:428});action({type:'move'});
 assert.deepEqual(f.main.b,{x:100,y:100,width:1140,height:678});
 f.c.finishGesture();f.move({x:1250,y:200});action({type:'end'});
 assert.equal(f.saved.length,1);assert.equal(f.saved[0].width,1140);f.c.close();
});
test('recover a left-monitor window on its own display regardless of the cursor position',()=>{
 const {recover,fit}=require('../desktop_overlay');
 const left={workArea:{x:-1707,y:0,width:1707,height:1019}},right={workArea:{x:0,y:0,width:900,height:540}};
 const original={x:-1150,y:109,width:760,height:758};
 assert.deepEqual(recover(original,[left,right],right.workArea),original);
 assert.deepEqual(fit({},left.workArea),{x:-1363,y:176,width:1020,height:668});
 assert.equal(fit({width:0,height:0},right.workArea).width,600);
});

test('unpin survives refocus, glass recreation and a fresh launch with the preference off',async()=>{
 const f=fixture();f.c.toggle();f.c.init();await Promise.resolve();
 f.c.setPinned(false);f.c.syncStack();assert.ok(f.windows.every(w=>!w.topmost));
 f.c.collapse();f.c.unfold();await Promise.resolve();
 assert.ok(f.windows.every(w=>!w.topmost));
 f.c.setPinned(true);assert.equal(f.main.topmost,true);assert.equal(f.windows.at(-1).topmost,true);
 f.c.close();
 const off=fixture({getPinned:()=>false});off.c.toggle();off.c.init();await Promise.resolve();
 assert.ok(off.windows.every(w=>!w.topmost));off.c.close();
});
test('a late glass host follows the most recent pin preference, and never steals input',async()=>{
 const f=fixture({holdLoad:true});f.c.toggle();f.c.init();
 assert.ok(f.main.topmost);f.c.setPinned(false);f.release();await Promise.resolve();
 assert.ok(f.windows[1].ignoresMouse);assert.ok(f.windows.every(w=>!w.topmost));
 f.c.close();
});
test('taskbar minimization retains the taskbar entry, restores in place and reattaches the backdrop',async()=>{
 const f=fixture();f.c.toggle();f.c.init();await Promise.resolve();
 f.main.minimize();f.c.minimize();
 assert.equal(f.main.skipTaskbar,false);assert.equal(f.c.isVisible(),false);assert.ok(f.windows[1].dead);
 f.main.restore();f.main.show();f.main.b.x=352;f.main.topmost=false;
 f.c.restore();await Promise.resolve();
 assert.ok(f.c.isVisible());assert.ok(f.main.topmost);assert.ok(f.windows.at(-1).topmost);
 assert.equal(f.main.b.x,352);assert.deepEqual(f.windows.at(-1).b,f.main.b);
 assert.deepEqual(f.saved,[{...f.main.b,layoutVersion:3}]);
 f.c.collapse();f.c.restore();assert.equal(f.main.visible,false);assert.equal(f.main.skipTaskbar,true);f.c.close();
});
test('after an OS reposition, a new drag is relative to the live window, not its old saved origin',()=>{
 const f=fixture();f.c.toggle();f.c.init();f.main.b.x=455;f.main.b.y=214;
 const action=m=>f.c.action(f.main.webContents,m);
 action({type:'begin',kind:'move',native:true,mouse:true});
 f.move({x:794,y:405});action({type:'move'});
 assert.equal(f.main.b.x,449);assert.equal(f.main.b.y,219);
 f.c.refresh();f.move({x:784,y:411});action({type:'end'});
 assert.equal(f.main.b.x,439);assert.equal(f.main.b.y,225);
 assert.deepEqual(f.saved,[{...f.main.b,layoutVersion:3}]);f.c.close();
});
test('a release that recentres the game cursor cannot drag the player back, even with delayed pointerup',()=>{
 let point={x:-1760,y:300,down:true},writes=0;
 const f=fixture({beginMove:(front,back)=>({sample:()=>point,move:p=>{
   writes++;for(const w of [front,back])w.setPosition(100+p.x+1760,100+p.y-300);return true;
 }})});
 f.c.toggle();f.c.init();const action=m=>f.c.action(f.main.webContents,m);
 action({type:'begin',kind:'move',native:true,mouse:true});
 point={x:-1840,y:310,down:true};action({type:'move'});
 const moved={...f.main.b};assert.equal(moved.x,20);assert.equal(moved.y,110);
 const count=writes;point={x:-1280,y:800,down:false};action({type:'move'});
 f.move({x:0,y:0});action({type:'move'});action({type:'end'});action({type:'cancel'});
 assert.equal(writes,count);assert.deepEqual(f.main.b,moved);assert.deepEqual(f.windows[1].b,moved);
 assert.deepEqual(f.saved,[{...moved,layoutVersion:3}]);f.c.close();
});

test('check the fullscreen stacking order once on blur, never after hide, unpin or focus return',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const called=[];
 const f=fixture({raiseOverFullscreen:w=>called.push(w)});
 f.c.toggle();f.c.init();await Promise.resolve();
 const settle=()=>t.mock.timers.tick(180);
 f.c.blur();f.c.blur();settle();assert.deepEqual(called,[f.main]);
 f.c.blur();f.c.setPinned(false);settle();assert.equal(called.length,1);
 f.c.setPinned(true);f.c.blur();f.main.isFocused=()=>true;
 settle();assert.equal(called.length,1);
 f.main.isFocused=()=>false;f.c.blur();f.c.collapse();f.c.unfold();
 settle();assert.equal(called.length,1);
 f.c.blur();f.c.close();settle();assert.equal(called.length,1);
});
test('a passive top-layer change never calls show or focus on the main player',async()=>{
 const f=fixture();f.c.toggle();f.c.init();await Promise.resolve();
 f.main.show=f.main.focus=()=>assert.fail('pinning must not activate the player');
 f.c.setPinned(false);f.c.setPinned(true);f.c.syncStack();f.c.close();
});

test('a delayed press arriving after release does not arm a fallback drag',()=>{
 const f=fixture({beginMove:()=>({released:true})});f.c.toggle();f.c.init();
 const before=f.main.b,sender=f.main.webContents;
 f.c.action(sender,{type:'begin',kind:'move',mouse:true,native:true});
 f.move({x:20,y:80});f.c.action(sender,{type:'move'});f.c.action(sender,{type:'end'});
 assert.deepEqual(f.main.b,before);assert.equal(f.saved.length,0);f.c.close();
});
test('a resize ignores a recentered pointer once its primary button is up',()=>{
 let down=true;
 const f=fixture({beginResize:()=>({sample:()=>down?{dx:16,dy:14,down}:{dx:-800,dy:-800,down},resize:()=>false})});
 f.c.toggle();f.c.init();const sender=f.main.webContents;
 f.c.action(sender,{type:'begin',kind:'resize',native:true,mouse:true});
 down=false;f.c.action(sender,{type:'end'});
 assert.deepEqual(f.main.b,{x:100,y:100,width:1016,height:614});assert.equal(f.saved.length,1);f.c.close();
});

test('Win+D restores the pinned panel without taking focus, even if Explorer minimizes it first',async t=>{
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 let desktop=false,restores=0;
 const f=fixture({desktopActive:()=>desktop,restoreInactive:w=>{restores++;w.restore();w.visible=true;}});
 f.c.toggle();f.c.init();await Promise.resolve();
 f.main.focus=()=>assert.fail('show desktop must keep keyboard focus');
 f.main.minimize();f.c.minimize();desktop=true;
 t.mock.timers.tick(550);await Promise.resolve();
 assert.equal(restores,1);assert.ok(f.c.isVisible());assert.ok(f.main.topmost);
 assert.ok(f.windows.at(-1).topmost);assert.deepEqual(f.windows.at(-1).b,f.main.b);
 f.c.collapse();t.mock.timers.tick(1500);assert.equal(restores,1);assert.equal(f.main.visible,false);f.c.close();
});
test('a pinned panel repairs lost native Z order once, even if Electron still thinks it is pinned',async t=>{
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 const lost=new Set(),repairs=[];
 const f=fixture({nativePin:w=>!lost.has(w),writeNativePin:(w,on)=>{assert.ok(on);repairs.push(w);lost.delete(w);}});
 f.c.toggle();f.c.init();await Promise.resolve();
 for(const w of f.windows)lost.add(w);
 t.mock.timers.tick(1000);assert.equal(repairs.length,2);
 t.mock.timers.tick(3000);assert.equal(repairs.length,2);
 f.c.close();
});
test('an ordinary minimize, a disabled pin or a deliberate hide cannot reopen the panel',async t=>{
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 let desktop=false;
 const f=fixture({desktopActive:()=>desktop,restoreInactive:()=>assert.fail('unexpected restore')});
 f.c.toggle();f.c.init();await Promise.resolve();
 f.main.minimize();f.c.minimize();t.mock.timers.tick(1800);desktop=true;t.mock.timers.tick(1200);
 assert.ok(!f.c.isVisible());f.main.restore();f.main.show();f.c.restore();f.c.setPinned(false);
 f.main.minimize();f.c.minimize();t.mock.timers.tick(1800);
 assert.ok(!f.c.isVisible());f.c.close();
});

test('Show Desktop can hide the window pair without reporting minimize, explicit close stays hidden',async t=>{
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 let desktop=false;
 const f=fixture({desktopActive:()=>desktop});
 f.c.toggle();f.c.init();await Promise.resolve();
 const [main,glass]=f.windows;
 main.focus=main.show=()=>assert.fail('must use showInactive');
 for(const w of f.windows)w.hide();
 desktop=true;t.mock.timers.tick(800);
 assert.ok(main.visible&&glass.visible);
 f.c.collapse();t.mock.timers.tick(1500);assert.ok(!main.visible);
 f.c.close();
});
test('pinned panel rechecks a new foreground fullscreen while already blurred, without reorder spam',async t=>{
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 let front=0;const writes=[];
 const f=fixture({nativePin:()=>true,desktopActive:()=>false,fullscreenOwner:()=>front,
  writeNativePin:(w,p)=>writes.push([w,p])});
 f.c.toggle();f.c.init();await Promise.resolve();
 front=4;t.mock.timers.tick(1100);assert.deepEqual(writes,[[f.main,true]]);
 t.mock.timers.tick(5400);assert.equal(writes.length,1);
 front=0;t.mock.timers.tick(500);front=4;t.mock.timers.tick(500);
 assert.equal(writes.length,2);f.c.close();
});

test('late blur load while the main HWND is hidden cannot leave a floating rectangle',async()=>{
 const f=fixture({holdLoad:true});f.c.toggle();f.c.init();const host=f.windows[1];
 f.main.hide();f.release();await Promise.resolve();
 assert.ok(!host.visible||host.dead);f.c.close();
});
test('an OS hide immediately drops the blur and a show restores it without focus changes',async()=>{
 const f=fixture();f.c.toggle();f.c.init();await Promise.resolve();const host=f.windows[1];
 f.main.hide();f.c.visibilityChanged(false);assert.ok(!host.visible||host.dead);
 f.main.show();f.c.visibilityChanged(true);await Promise.resolve();
 assert.equal(f.windows.at(-1).visible,true);assert.equal(f.main.visible,true);f.c.close();
});
