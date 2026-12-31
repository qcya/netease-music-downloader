'use strict';
// One logical rectangle for persistence. Never accumulate rounding from the
// system's DIP readback, especially on screens to the left of the primary one.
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
 attachBlur=require('./native_blur').attachNeutralBlur,placeBehind=require('./window_stack').placeBehind,
 moveWindows=require('./window_stack').moveTogether,beginResize=require('./window_stack').beginNativeResize
}){
 let ready=false,requested=false,opened=false,closed=false,listening=false;
 let gesture=null,poll=null,display=null,rect=null,glassHost=null,releaseBlur=null;
 const alive=w=>w&&!w.isDestroyed();
 const nearest=()=>screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
 function bounds(){
  const saved=getSaved()||{};
  return recover(saved.layoutVersion===3?saved:{},screen.getAllDisplays(),nearest().workArea);
 }
 function syncStack(){
  const w=getWindow();
  if(opened&&alive(w)&&alive(glassHost))placeBehind(glassHost,w);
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
  const host=glassHost;glassHost=null;releaseBlur?.();releaseBlur=null;
  if(alive(host))host.destroy();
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
   host.showInactive();syncStack();
  }).catch(()=>{if(glassHost===host)destroyGlass();});
 }
 function unfold(){
  if(closed)return;
  ensureListeners();requested=true;
  if(!alive(getWindow())){ready=false;ensureWindow();return;}
  if(!ready)return;
  const w=getWindow();
  if(!opened){
   rect=bounds();display=matching(rect,screen.getAllDisplays())||nearest();
   place(w);opened=true;
  }
  w.setSkipTaskbar?.(false);if(w.isMinimized?.())w.restore();
  createGlass();publish();w.setAlwaysOnTop?.(false);material(true);w.show();w.focus();syncStack();onVisibility(true);
 }
 function finishGesture(){
  if(!gesture)return;
  const {kind,initial,native}=gesture;
  clearInterval(poll);poll=null;gesture=null;
  if(!rect)return;
  if(native&&alive(getWindow())){
   // A resize may give a different monitor the majority of the window.
   // Rebase just once after release so saving/reopening uses Electron's new
   // DIP space. Ignore 1px conversion noise to avoid accumulating drift.
   const actual=getWindow().getBounds();
   if(Math.abs(actual.width-rect.width)>2||Math.abs(actual.height-rect.height)>2){
    rect={...actual};
    display=matching(rect,screen.getAllDisplays())||display;
   }
  }
  const resized=rect.width!==initial.width||rect.height!==initial.height;
  if(resized||rect.x!==initial.x||rect.y!==initial.y)save({...rect,layoutVersion:3});
  if(opened){
   if(kind==='resize'||resized)publish();
   syncStack();
  }
 }
 function suspend(){
  requested=false;opened=false;finishGesture();destroyGlass();const w=getWindow();
  if(alive(w)){w.hide();w.setSkipTaskbar?.(true);}
  material(false);onVisibility(false);publish();
 }
 function init(){ready=true;if(requested)unfold();}
 function resize(w,g){
  const {initial,area}=g;
  let dx,dy,released=false;
  if(g.native){
   const point=g.native.sample();
   if(!point){finishGesture();return;}
   ({dx,dy}=point);released=!point.down;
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
  if(released)finishGesture();
 }
 function tick(){
  const g=gesture,w=getWindow();
  if(!g||!rect||!display)return;
  if(!alive(w)){finishGesture();return;}
  if(g.kind==='resize'){resize(w,g);return;}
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
   finishGesture();syncStack();
   const start=!message.native&&Number.isFinite(message.x)&&Number.isFinite(message.y)
    ?{x:message.x,y:message.y}:screen.getCursorScreenPoint();
   const sizing=message.kind==='resize';
   if(sizing)display=matching(rect,screen.getAllDisplays())||display;
   const native=sizing&&message.native&&message.mouse&&alive(glassHost)?beginResize(w,glassHost,message.grip):null;
   gesture={kind:message.kind,start,last:start,initial:{...rect},area:{...display.workArea},native,
    width:rect.width,height:rect.height};
   poll=setInterval(tick,sizing?12:8);poll.unref?.();tick();return true;
  }
  if(message.type==='move'){tick();return true;}
  if(message.type==='end'||message.type==='cancel'){
   if(message.type==='end')tick();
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
  finishGesture();const w=getWindow();if(!alive(w))return;
  display=matching(rect,screen.getAllDisplays())||nearest();
  rect=recover(rect,screen.getAllDisplays(),display.workArea);place(w);syncStack();publish();
 }
 const events=['display-added','display-removed','display-metrics-changed'];
 function ensureListeners(){if(listening)return;listening=true;for(const event of events)screen.on(event,refresh);}
 function setTheme(theme){
  if(!opened||!alive(glassHost))return;
  releaseBlur?.();releaseBlur=null;
  try{releaseBlur=attachBlur(glassHost,{theme});}catch{console.warn('Native blur unavailable; retaining the dark translucent surface.');}
 }
 return {init,unfold,suspend,collapse:suspend,syncStack,setTheme,finishGesture,
  toggle(){if(opened||requested)suspend();else unfold();},action,bounds,refresh,
  owns:s=>alive(getWindow())&&getWindow().webContents===s,isVisible:()=>opened,
  close(){closed=true;suspend();if(listening)for(const event of events)screen.removeListener?.(event,refresh);}
 };
}
module.exports={createDesktopOverlay,fit,recover};
