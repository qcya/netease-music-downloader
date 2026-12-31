'use strict';
// Screen coordinates belong to the desktop layout, not to the lyric appearance.
function normalizePosition(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  if(!Number.isInteger(value.x)||!Number.isInteger(value.y))return null;
  if(Math.abs(value.x)>100000||Math.abs(value.y)>100000)return null;
  return {x:value.x,y:value.y};
}
function workAreas(screen){
  if(typeof screen?.getAllDisplays!=='function')return [];
  return screen.getAllDisplays()
    .map(d=>d?.workArea)
    .filter(b=>b&&Number.isFinite(b.x)&&Number.isFinite(b.y)
      &&Number.isFinite(b.width)&&Number.isFinite(b.height)&&b.width>0&&b.height>0);
}
// The widget has 32 DIPs of transparent padding, plus 12 below it.
// Leave eight DIPs around the glyphs. Snapping the words to the top may
// intentionally put the native window above the monitor's work area.
const TOP_BLEED=24,BOTTOM_BLEED=36;
function fitCaptionY(y,area,height){
 const last=area.y+Math.max(0,area.height-height);
 if(y<area.y-TOP_BLEED)return area.y;
 if(y>last+BOTTOM_BLEED)return last;
 return y;
}
function fitInArea(point,area,width,height){
  return {
    x:Math.round(Math.max(area.x,Math.min(point.x,area.x+Math.max(0,area.width-width)))),
    y:Math.round(fitCaptionY(point.y,area,height))
  };
}
function defaultPosition(area,width,height){
  return {x:Math.round(area.x+(area.width-width)/2),y:Math.round(area.y+Math.min(80,Math.max(0,area.height-height)))};
}
function resolvePosition(stored,screen,width,height){
  const position=normalizePosition(stored);
  const displays=workAreas(screen);
  if(!displays.length)return position;
  const main=screen?.getPrimaryDisplay?.()?.workArea;
  const primary=displays.find(d=>d===main||(main&&d.x===main.x&&d.y===main.y))||displays[0];
  if(!position)return fitInArea(defaultPosition(primary,width,height),primary,width,height);
  // Preserve its selected monitor; when monitor geometry changes, keep at
  // least part of the lyric window on-screen. Completely removed monitors reset.
  const area=displays.find(d=>position.x<d.x+d.width&&position.x+width>d.x&&position.y<d.y+d.height&&position.y+height>d.y);
  if(!area)return fitInArea(defaultPosition(primary,width,height),primary,width,height);
  return fitInArea(position,area,width,height);
}
function snapAxis(value,anchors,locked){
  if(locked!==null&&anchors.includes(locked)&&Math.abs(value-locked)<=19)return [locked,locked];
  let nearest=null,distance=13;
  for(const target of anchors){
    const delta=Math.abs(value-target);
    if(delta<distance){nearest=target;distance=delta;}
  }
  return nearest===null?[value,null]:[nearest,nearest];
}
function snapLyricPosition(point,frame,display,previous={}){
  const work=display?.workArea,screen=display?.bounds||work;
  if(!work||!screen)return {point,x:null,y:null};
  const edge=12;
  const xTargets=[work.x+edge-frame.x,screen.x+(screen.width-frame.width)/2-frame.x,work.x+work.width-edge-frame.x-frame.width].map(Math.round);
  const yTargets=[work.y+edge-frame.y,screen.y+(screen.height-frame.height)/2-frame.y,work.y+work.height-edge-frame.y-frame.height].map(Math.round);
  const [x,snapX]=snapAxis(point.x,xTargets,previous.x??null);
  const [y,snapY]=snapAxis(point.y,yTargets,previous.y??null);
  return {point:{x,y},x:snapX,y:snapY};
}
module.exports={normalizePosition,resolvePosition,snapLyricPosition,fitCaptionY,TOP_BLEED,BOTTOM_BLEED};
