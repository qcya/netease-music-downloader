/* Layout and icon adapter for MuoniumPlayer NCMScreen / NavigateBar /
 * ControlsBar at 9b4cc7e7. Apache-2.0. Desktop geometry is CSS-driven.
 * The desktop window replaces the Minecraft viewport; our lyric engine stays. */
(()=>{
 'use strict';
 const $=id=>document.getElementById(id),root=document.querySelector('.panel'),tabs=document.querySelector('.tabs'),host=window.NeteaseDesktopHost,views=window.NeteaseViews;
 const make=(tag,cls,text)=>{const n=document.createElement(tag);n.className=cls||'';if(text!==undefined)n.textContent=text;return n;};
 root.classList.add('mu-restored');
 const titlebar=document.querySelector('header');titlebar.hidden=true;
 const scroll=make('div','mu-navigation-scroll');
 const search=$('search-form');tabs.prepend(search);search.classList.add('mu-sidebar-search');$('query').placeholder='搜索歌曲…';$('query').setAttribute('aria-label','搜索网易云');
 const modes=make('div','mu-search-modes');let searchType=1;
 for(const [type,label]of [[1,'歌曲'],[1000,'歌单']]){
  const b=make('button',type===1?'selected':'',label);b.type='button';b.setAttribute('aria-pressed',String(type===1));
  b.onclick=()=>{
   searchType=type;
   for(const x of modes.children){x.classList.toggle('selected',x===b);x.setAttribute('aria-pressed',String(x===b));}
   hint();$('query').focus();
  };
  modes.append(b);
 }
 search.append(modes);
 document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.isComposing&&e.key.toLowerCase()==='k'&&!document.querySelector('dialog[open]')){
   e.preventDefault();$('query').focus();$('query').select();
  }
 });
 $('query').title='搜索 · Ctrl+K';
 const compactSearch=window.matchMedia('(max-width: 970px)');
 function hint(){ $('query').placeholder=compactSearch.matches?'搜索…':(searchType===1?'搜索歌曲':'搜索歌单'); }
 compactSearch.addEventListener('change',hint);hint();
 search.onsubmit=e=>{e.preventDefault();const text=$('query').value.trim();if(text)void views.search(text,searchType);};
 const appTitle=make('h1','mu-app-title'),appIcon=make('img','mu-app-icon');appIcon.src='../assets/avatar.png';appIcon.alt='';appTitle.append(appIcon,make('span','mu-app-name','青春沿岸の音乐播放器'));tabs.prepend(appTitle);
 const home=$('home-button');scroll.append(home);
 const netNav=document.querySelector('.mu-net-nav');
 const navIcon=path=>{const n=make('span','mu-nav-icon');n.setAttribute('aria-hidden','true');n.innerHTML='<svg viewBox="0 0 24 24">'+path+'</svg>';return n;};
 home.prepend(navIcon('<path d="m3 10 9-7 9 7v10h-6v-6H9v6H3Z"/>'));
 const fm=[...netNav.querySelectorAll('button')].find(n=>n.dataset.view==='fm');if(fm){fm.prepend(navIcon('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'));scroll.append(fm);}
 const downloads=make('button','mu-nav-playlist','已下载音乐');downloads.type='button';downloads.dataset.view='downloads';downloads.prepend(navIcon('<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>'));downloads.onclick=()=>{void views.downloads();};scroll.append(downloads);
 scroll.append($('mu-local-section'),$('mu-cloud-heading'),$('mu-cloud-playlists'));netNav.remove();tabs.append(scroll);
 // Local playlist management remains in the downloaded music view.
 $('mu-nav-playlists').hidden=true;for(const key of ['local','recent','search']){const button=tabs.querySelector('[data-tab='+key+']');if(button)button.hidden=true;}
 const account=$('account-entry');tabs.append(account);
 account.title='账号与偏好设置';
 account.append(navIcon('<path d="m10 3-1 2-2 1-2-.3-2 3.6L4.5 11v2L3 14.7l2 3.6 2-.3 2 1 1 2h4l1-2 2-1 2 .3 2-3.6-1.5-1.7v-2L21 9.3l-2-3.6-2 .3-2-1-1-2Z"/><circle cx="12" cy="12" r="3.25"/>'));
 const picture=make('span','mu-account-picture');for(const id of ['account-avatar','account-placeholder'])picture.append($(id));const settingsHint=make('span','mu-settings-hint','打开\n设置');settingsHint.setAttribute('aria-hidden','true');picture.append(settingsHint);account.prepend(picture);
 root.dataset.theme='dark';
 const close=make('button','mu-window-close');close.type='button';close.title='关闭播放器界面';close.setAttribute('aria-label',close.title);close.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5 5 19"/></svg>';close.onclick=()=>host.hide();root.append(close);
 window.MusicPlayerBar.mount(host);
 // The band describes geometry only: it must never cover search, refresh,
 // back, artwork or a dialog. Delegate blank-space hits to the real root.
 const drag=make('div','mu-window-drag');drag.setAttribute('aria-hidden','true');root.append(drag);
 root.style.setProperty('--mu-corner',window.MusicWindowShape.radius+'px');
 const grip=$('resize-grip');
 const noDrag='button,input,select,textarea,a,dialog,form,[role="button"],[contenteditable="true"],.netease-card,.track-row,.mu-playlist-hero>img';
 const send=message=>window.musicBridge.panelAction(message);
 let active=null;
 function canDrag(e){
  return e.clientY>=0&&e.clientY<drag.offsetHeight&&!e.target.closest(noDrag);
 }
 function end(e,cancel=false){
  if(!active||(e?.pointerId!==undefined&&e.pointerId!==active.id))return;
  const {id,target}=active;
  active=null;root.removeAttribute('data-drag');root.classList.remove('mu-can-drag');
  if(target.hasPointerCapture(id))target.releasePointerCapture(id);
  send({type:cancel?'cancel':'end'});
 }
 root.addEventListener('pointerdown',e=>{
  if(!e.isPrimary||e.button!==0||e.defaultPrevented)return;
  if(active)end(null,true); // A previous capture may have been lost on task switching.
  const resize=grip.contains(e.target);
  if(!resize&&!canDrag(e))return;
  e.preventDefault();e.stopPropagation();
  const target=resize?grip:root,kind=resize?'resize':'move';
  target.setPointerCapture(e.pointerId);
  active={id:e.pointerId,target};root.dataset.drag=kind;
  send({type:'begin',kind,native:true,mouse:e.pointerType==='mouse',
    grip:resize?{right:innerWidth-e.clientX,bottom:innerHeight-e.clientY}:{left:e.clientX,top:e.clientY}});
 },true);
 root.addEventListener('pointermove',e=>{
  if(active){
   if(!(e.buttons&1))end(e,true);
   return;
  }
  root.classList.toggle('mu-can-drag',canDrag(e));
 });
 root.addEventListener('pointerleave',()=>root.classList.remove('mu-can-drag'));
 root.addEventListener('pointerup',e=>end(e),true);
 for(const name of ['pointercancel','lostpointercapture'])root.addEventListener(name,e=>end(e,true),true);
 window.addEventListener('blur',()=>end(null,true));
 document.addEventListener('visibilitychange',()=>{if(document.hidden)end(null,true);});
 const reset=()=>send({type:'size',width:1020,height:668});
 grip.addEventListener('dblclick',reset);
 grip.addEventListener('click',e=>{if(e.detail===0)reset();});
 grip.addEventListener('keydown',e=>{
  const axis={ArrowRight:[1,0],ArrowLeft:[-1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
  if(!axis)return;
  e.preventDefault();const step=e.shiftKey?48:12;
  send({type:'size',width:innerWidth+axis[0]*step,height:innerHeight+axis[1]*step});
 });

})();
