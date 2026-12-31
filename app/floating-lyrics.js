'use strict';
const $=id=>document.getElementById(id);
let prefs=null;
let lastInfo={title:'桌面歌词',line:'',translation:''};
function paintWords(time){
 if(lastInfo.words?.length)window.MusicWords.paint($('lyric'),{text:lastInfo.line,words:lastInfo.words},time);
}
const wordClock=window.MusicWords.clock(paintWords);
let measurePending=false,shapeRevision=0,lastShape='',appliedHeight=0;
// Align visible ink, not the font's (script-dependent) ascent/descent box.
// Only measure on line/layout changes, never on the word-highlight clock.
const metrics=document.createElement('canvas').getContext('2d');
const baseline=document.createElement('i');
baseline.style.cssText='display:inline-block;width:0;height:0;vertical-align:baseline';
function centerInk(el){
  el.style.lineHeight='';
  const text=el.textContent;
  if(!metrics||!/[\p{L}\p{N}]/u.test(text))return;
  const style=getComputedStyle(el),size=parseFloat(style.fontSize);
  metrics.font=style.fontWeight+' '+style.fontSize+' '+style.fontFamily;
  const m=metrics.measureText(text);
  if(!(m.actualBoundingBoxAscent+m.actualBoundingBoxDescent>0))return;
  el.append(baseline);
  const row=el.getBoundingClientRect();
  const ink=baseline.getBoundingClientRect().top+(m.actualBoundingBoxDescent-m.actualBoundingBoxAscent)/2;
  baseline.remove();
  const dy=Math.max(-size*.15,Math.min(size*.15,row.top+row.height/2-ink));
  el.style.lineHeight=(row.height+2*dy)+'px';
}
function fitLyricSize(size,measured,available){
  const base=Math.max(1,Number(size)||1);
  if(!Number.isFinite(measured)||!Number.isFinite(available)||measured<=0||available<=0||measured<=available)return base;
  return Math.max(.1,base*available/measured*.995);
}
function fitLine(el,size){
  if(el.hidden||!el.textContent)return;
  const base=Math.max(1,Number(size)||1);el.style.fontSize=base+'px';
  const range=document.createRange();range.selectNodeContents(el);
  el.style.fontSize=fitLyricSize(base,range.getBoundingClientRect().width,el.clientWidth)+'px';
  centerInk(el);
}
function textShape(){
  const rects=[];
  for(const id of ['lyric','translate']){
    const el=$(id);if(el.hidden||!el.textContent.trim())continue;
    const range=document.createRange();range.selectNodeContents(el);
    for(const r of [range.getBoundingClientRect()]){
      if(!r.width||!r.height)continue;
      // Preserve the halo while limiting mouse capture to the words nearby.
      const pad=32;rects.push({x:Math.floor(r.left-pad),y:Math.floor(r.top-pad),width:Math.ceil(r.right+pad)-Math.floor(r.left-pad),height:Math.ceil(r.bottom+pad)-Math.floor(r.top-pad)});
    }
  }
  return rects.slice(0,64);
}
function measure(){
  if(measurePending)return;
  measurePending=true;
  requestAnimationFrame(()=>{
    measurePending=false;
    // Track changes can replace both lines with a one-line status. Preserve
    // the frame until a new visible layout actually needs a different size.
    const content=$('widget');
    if(content.hidden)return;
    fitLine($('lyric'),prefs?.fontSize??30);fitLine($('translate'),prefs?.translationSize??18);
    const height=Math.max(88,Math.ceil(content.getBoundingClientRect().height+12));
    const revision=++shapeRevision,rects=textShape();
    const publishShape=()=>{
      if(revision!==shapeRevision)return;
      const key=JSON.stringify(rects);if(key!==lastShape){lastShape=key;window.floatingBridge.setShape(rects);}
    };
    if(appliedHeight===height){publishShape();return;}
    appliedHeight=0;
    window.floatingBridge.resize(height).then(()=>{
      if(revision!==shapeRevision)return;
      appliedHeight=height;publishShape();
    }).catch(()=>{});
  });
}
function paint(){
  const x=prefs||{};
  const root=document.documentElement.style;
  for(const [key,val] of Object.entries({
    '--original':x.originalColor||'#FFFFFF','--translated':x.translationColor||'#FFFFFF',
    '--outline':x.outlineColor||'#FFFFFF','--outline-width':`${x.outlineWidth??0}px`,
    '--shadow':`${x.shadow??2}px`,'--lyric-shadow-scale':String(x.shadow??2),'--glow':`${x.glow??14}px`,
    '--lyric-primary-color':x.originalColor||'#FFFFFF','--lyric-secondary-color':x.translationColor||'#FFFFFF',
    '--lyric-glow-radius':`${x.glow??14}px`,'--original-size':`${x.fontSize??30}px`,
    '--translated-size':`${x.translationSize??18}px`,'--lyric-line-height':String(x.lineHeight??1.28),
    '--text-align':x.align||'center','--panel-opacity':String((x.opacity??100)/100)
  }))root.setProperty(key,val);
  $('widget').dataset.background=x.background||'none';
  $('widget').dataset.bilingual=String(x.showOriginal!==false&&x.showTranslation!==false);
  const noLyrics=!(lastInfo.line||'').trim();
  const lyric=noLyrics&&x.autoHideEmpty!==true&&lastInfo.title!=='桌面歌词'?'♪ 暂无同步歌词':lastInfo.line||'';
  if(lastInfo.words?.length)window.MusicWords.paint($('lyric'),{text:lyric,words:lastInfo.words},lastInfo.time||0);else window.MusicWords.paint($('lyric'),{text:lyric.replace(/\s*\n\s*/g,' ')},0);
  window.MusicWords.paintTranslation($('translate'),{translation:(lastInfo.translation||'').replace(/\s*\n\s*/g,' '),words:lastInfo.words},lastInfo.time||0);
  $('widget').dataset.locked=String(locked);
  $('widget').hidden=noLyrics&&(x.autoHideEmpty===true||lastInfo.title==='桌面歌词');
  $('lyric').hidden=x.showOriginal===false||(x.autoHideEmpty===true&&noLyrics);
  $('translate').hidden=x.showTranslation===false||!lastInfo.translation;
  if(lastInfo.words?.length&&!$('widget').hidden&&!$('lyric').hidden)wordClock.sample(lastInfo.time,lastInfo.playing);else wordClock.stop();
  measure();
}
// Do not use -webkit-app-region:drag: Windows suppresses right-click in draggable areas.
// Cursor position is read by the main process, and the entire transparent overlay is draggable.
let dragging=false,locked=false;
function endDrag(){if(!dragging)return;dragging=false;$('drag-outline').hidden=true;window.floatingBridge.dragEnd();}
function dragOutline(){
 const rects=textShape();
 if(!rects.length)return null;
 const x=Math.max(4,Math.min(...rects.map(r=>r.x))+22),y=Math.max(4,Math.min(...rects.map(r=>r.y))+24);
 const right=Math.min(innerWidth-4,Math.max(...rects.map(r=>r.x+r.width))-22);
 const bottom=Math.min(innerHeight-4,Math.max(...rects.map(r=>r.y+r.height))-24);
 const rect={x,y,width:right-x,height:bottom-y};
 if(rect.width<=0||rect.height<=0)return null;
 const outline=$('drag-outline');
 for(const [key,value] of Object.entries({left:x,top:y,width:rect.width,height:rect.height}))outline.style[key]=value+'px';
 outline.hidden=false;
 return rect;
}
document.body.addEventListener('pointerdown',event=>{
  if(event.button!==0||locked||dragging||$('widget').hidden)return;
  event.preventDefault();
  dragging=true;
  document.getSelection()?.removeAllRanges(); // Prevent selection highlight strips during overlay dragging.
  document.body.setPointerCapture?.(event.pointerId);
  window.floatingBridge.dragBegin({...dragOutline(),mouse:event.pointerType==='mouse'});
});
document.body.addEventListener('pointermove',event=>{
  if(!dragging)return;
  if(event.buttons&1)window.floatingBridge.dragMove();else endDrag();
});
document.body.addEventListener('pointerup',endDrag);
document.body.addEventListener('pointercancel',endDrag);
document.body.addEventListener('lostpointercapture',endDrag);
window.addEventListener('blur',endDrag);
document.body.addEventListener('contextmenu',event=>{
  event.preventDefault();if(locked)return;endDrag();window.floatingBridge.showMenu();
});
window.floatingBridge.onText(info=>{
 if(!info)return;
 const same=info.line===lastInfo.line&&info.translation===lastInfo.translation&&info.title===lastInfo.title&&
  JSON.stringify(info.words)===JSON.stringify(lastInfo.words);
 if(same){
  lastInfo.time=info.time;lastInfo.playing=info.playing;
  if(lastInfo.words?.length&&!$('widget').hidden&&!$('lyric').hidden)wordClock.sample(info.time,info.playing);
  return;
 }
 lastInfo=info;paint();
});
window.floatingBridge.onSettings(next=>{prefs=next;locked=!!next?.mouseThrough;paint()});
window.floatingBridge.onLocked(value=>{locked=!!value;if(locked)endDrag();$('widget').dataset.locked=String(locked)});
window.addEventListener('resize',measure);
new ResizeObserver(measure).observe($('widget'));
document.fonts?.ready.then(paint).catch(()=>{});
document.fonts?.addEventListener?.('loadingdone',measure);
window.floatingBridge.getSettings().then(next=>{prefs=next;locked=!!next?.mouseThrough;paint()}).catch(()=>paint());
