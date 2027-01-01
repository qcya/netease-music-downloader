'use strict';
// Deterministic metadata fixtures for the compact desktop layout. The original
// Muonium transport and playlist actions remain reachable across window sizes.
const {app,BrowserWindow,globalShortcut}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const directory=path.join(__dirname,'../.validation/muonium-layout-'+Date.now());fs.mkdirSync(directory,{recursive:true});app.setPath('userData',directory);process.env.MUSIC_DOWNLOADER_TEST_USER_DATA=directory;
fs.writeFileSync(path.join(directory,'settings.json'),JSON.stringify({downloadDir:path.join(directory,'music'),favoritesDir:path.join(directory,'favorites'),desktopLyricsEnabled:false,disclaimerAcceptedVersion:1}));
fs.writeFileSync(path.join(directory,'overlay-layout.json'),JSON.stringify({layoutVersion:3,x:125,y:83,width:1670,height:912}));
const tracks=Array.from({length:70},(_,i)=>({id:90000001+i,name:'参考歌曲 '+(i+1),ar:[{name:'参考歌手'}],al:{picUrl:''},dt:147000+i*1000})),playlist={id:99,name:'木力〇',trackCount:70,trackIds:tracks.map(x=>({id:x.id})),tracks,creator:{nickname:'歌单作者'}};
const shelf=Array.from({length:46},(_,i)=>({id:i+99,name:'推荐列表与长标题测试 · '+(i+1),trackCount:70}));
let homeRequests=0;
const key=require.resolve('../netease_service');require.cache[key]={id:key,filename:key,loaded:true,exports:{createNeteaseService:()=>({async request(op,args={}){if(['personalized','popular'].includes(op)){homeRequests++;return {code:200,result:shelf,playlists:shelf};}if(op==='playlist')return {code:200,playlist};if(op==='songDetail')return {code:200,songs:args.ids.map(id=>tracks.find(s=>s.id===Number(id))).filter(Boolean)};throw Error('Unexpected fixture operation '+op)}})}};
const shortcuts={};require('../right_shift').startRightShift=fn=>{shortcuts.RightShift=fn;return ()=>{};};BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.showInactive=function(){};BrowserWindow.prototype.focus=function(){};
process.argv.push('--show');const sleep=ms=>new Promise(r=>setTimeout(r,ms));async function wait(fn,label){for(let n=0;n<200;n++){try{if(await fn())return;}catch{}await sleep(50);}throw Error(label);}
(async()=>{
 require('../main');await app.whenReady();let panel;await wait(()=>{panel=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/panel.html'));return panel;},'player missing');const ui=js=>panel.webContents.executeJavaScript(js,true);
 try{await wait(()=>ui("document.querySelector('.mu-restored')&&document.querySelector('.home-view .netease-card')"),'home did not initialize');}catch(error){console.error(await ui("JSON.stringify({text:document.body.innerText,status:document.getElementById('status').textContent,host:!!window.NeteaseDesktopHost,views:!!window.NeteaseViews,home:!!window.NeteaseHome})"));throw error;}
 const grids=[],startBounds=panel.getBounds();
 const display=require('electron').screen.getDisplayMatching(startBounds);
 const desktop=display.workArea||display.bounds;
 for(const [width,height,columns] of [[600,380,4],[760,758,5],[1020,668,6],[1280,780,7],[1670,912,9]]){
  // Hidden layout fixtures can exceed the CI monitor. The real preset handler
  // correctly clamps such sizes, so measure those widths directly off screen.
  if(width>desktop.width||height>desktop.height)panel.setBounds({...startBounds,width,height});
  else await ui("musicBridge.panelAction({type:'size',width:"+width+",height:"+height+"})");
  await wait(()=>ui("Math.abs(innerWidth-"+width+")<=1&&Math.abs(innerHeight-"+height+")<=1"),'preset '+width);
  const grid=await ui("(()=>{const c=document.querySelector('.home-view .netease-card'),b=c.querySelector('img').getBoundingClientRect(),s=c.querySelector('strong');return {columns:getComputedStyle(c.parentNode).gridTemplateColumns.split(' ').length,size:b.width,lines:s.clientHeight/parseFloat(getComputedStyle(s).lineHeight),text:parseFloat(getComputedStyle(s).fontSize),title:c.title}})()");
  assert.equal(grid.columns,columns,'wrong columns at '+width);assert.ok(grid.size>=89&&grid.size<=145);
  assert.equal(grid.lines,2);assert.ok(grid.text>=13);assert.equal(grid.title,shelf[0].name);
  grids.push([width,grid.columns,Math.round(grid.size)]);
 }
 if(desktop.width<1670||desktop.height<912){
  await ui("musicBridge.panelAction({type:'size',width:"+startBounds.width+",height:"+startBounds.height+"})");
  await wait(()=>ui("Math.abs(innerWidth-"+startBounds.width+")<=1&&Math.abs(innerHeight-"+startBounds.height+")<=1"),'restore native layout');
 }
 const count=homeRequests;
 await ui("document.querySelector('.netease-cards').scrollTop=280;document.querySelectorAll('.netease-card')[18].click()");
 await wait(()=>ui("!!document.querySelector('.mu-playlist-page .track-row')"),'open scrolled card');
 await ui("document.querySelector('.mu-page-back').click()");
 await wait(()=>ui("document.querySelector('.netease-cards')?.scrollTop===280"),'restore scroll position');
 assert.equal(homeRequests,count,'back action should not reload the recommendation set');
 await ui("document.querySelector('.mu-home-refresh').click()");
 await wait(()=>ui("document.querySelector('.netease-cards')?.scrollTop===0"),'manual refresh returns to the start');
 assert.equal(homeRequests,count+2);
 await ui("document.querySelector('.home-view .netease-card').click()");await wait(()=>ui("document.querySelectorAll('.mu-playlist-page .track-row').length===30"),'playlist rows missing');
 await ui("document.fonts.ready.then(()=>true)");assert.equal(await ui("document.fonts.load('16px MuControls').then(f=>f.length)"),1,'original icon font missing');
 const geometry=await ui("(()=>{const p=document.querySelector('.panel').getBoundingClientRect(),r=s=>{const b=document.querySelector(s).getBoundingClientRect();return {x:b.x-p.x,y:b.y-p.y,w:b.width,h:b.height}};return {panel:{w:p.width,h:p.height},sidebar:r('.tabs'),search:r('#search-form'),footer:r('.player'),cover:r('#netease-view .mu-playlist-hero>img'),headerPlay:r('.mu-playlist-actions>button'),list:r('.netease-tracks'),row:r('.track-row'),seek:r('.seek-rail'),play:r('#play'),previous:r('#previous'),next:r('#next'),account:r('#account-entry')}})()");
 fs.writeFileSync(path.join(directory,'geometry.json'),JSON.stringify(geometry,null,2));
 const near=(actual,expected,label,tolerance=2)=>assert.ok(Math.abs(actual-expected)<=tolerance,`${label}: ${actual} vs expected ${expected}`);
 const {sidebar,footer,search,cover,headerPlay,list,row,seek,play,previous,next,account}=geometry;
 assert.ok(sidebar.w>=158&&sidebar.w<=218);
 near(footer.x,0,'full player width');near(footer.w,geometry.panel.w,'full footer');
 assert.ok(footer.h>=70&&footer.h<=78);
 assert.ok(search.x>=8&&search.x+search.w<sidebar.w&&search.h>=32,'search fits rail');
 assert.ok(cover.x>sidebar.w&&cover.w<=144&&cover.w>=82);
 assert.ok(headerPlay.x>=cover.x+cover.w&&headerPlay.y+headerPlay.h<list.y);
 assert.ok(row.h>=40&&row.h<=46);
 assert.ok(seek.w>=100&&seek.w<=320);
 near(play.x+play.w/2,footer.w/2,'centered play');
 near(play.x-previous.x+1,next.x-play.x-1,'equal spacing');
 assert.ok(account.y+account.h<=footer.y);
 assert.ok(geometry.panel.h-(seek.y+seek.h)>=5,'seek bottom clearance');
 assert.ok(geometry.play.w>=36&&geometry.play.h>=36,'transport hit area');assert.equal(BrowserWindow.getAllWindows().length,2);assert.deepEqual(BrowserWindow.getAllWindows().find(w=>w!==panel).getBounds(),panel.getBounds());assert.ok(panel.getBounds().width<=1670);assert.deepEqual(Object.keys(shortcuts),['RightShift']);
 await ui("document.querySelector('.netease-tracks').scrollTop=100000");await wait(()=>ui("document.querySelectorAll('.mu-playlist-page .track-row').length>=60"),'continuous playlist scroll did not load next batch');

 assert.equal(await ui("document.querySelectorAll('.mu-sidebar-actions,.mu-source-label,.mu-theme-choices').length"),0);assert.equal(await ui("document.querySelector('.mu-app-title').textContent"),'青春沿岸の音乐播放器');assert.equal(await ui("document.querySelector('.mu-footer-lyrics').title"),'左键开启歌词 / 未锁定，右键锁定');
 assert.deepEqual(await ui("[...document.querySelectorAll('.mu-playlist-actions>button')].map(b=>b.textContent)"),['播放歌单','添加歌单']);assert.equal(await ui("document.querySelectorAll('.mu-playlist-filter,.mu-coverflow-card').length"),0);

 fs.writeFileSync(path.join(directory,'geometry.json'),JSON.stringify({ok:true,geometry},null,2));console.log(JSON.stringify({ok:true,grids,checks:['home scroll memory and manual refresh','compact desktop geometry','source sidebar and search','source playlist hero and rows','source controls and seek','original icon font','shared text faces and original icon font','continuous playlist scrolling','play/add-only actions without redundant filter','one bounded native window','one global toggle key']}));app.quit();
})().catch(e=>{console.error(e.stack);app.exit(1)});
