'use strict';
// Real Electron renderer, preload IPC, local audio and lyric windows. Only remote
// account/NetEase transports are fixtures; no account credentials or cloud writes.
const {app,BrowserWindow,globalShortcut,screen,net,ipcMain}=require('electron');
app.commandLine.appendSwitch('mute-audio');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..'),directory=path.join(process.env.MUSIC_FIX_VERIFICATION_ROOT||path.join(root,'.validation'),'reference-revision-'+Date.now()),downloads=path.join(directory,'下载');
fs.mkdirSync(downloads,{recursive:true});process.env.MUSIC_DOWNLOADER_TEST_USER_DATA=directory;process.env.MUSIC_DOWNLOADER_TEST_DISABLE_ORIGINAL='1';process.argv.push('--show');app.setPath('userData',directory);
BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.showInactive=function(){};BrowserWindow.prototype.focus=function(){};BrowserWindow.prototype.getNativeWindowHandle=undefined;
const shortcuts={};require('../right_shift').startRightShift=fn=>{shortcuts.RightShift=fn;return ()=>{};};
let cursor={x:400,y:300};app.once('ready',()=>{screen.getCursorScreenPoint=()=>({...cursor});});
net.fetch=async()=>{throw Error('Fixture forbids external networking');};
function mock(module,exports){const key=require.resolve(module);require.cache[key]={id:key,filename:key,loaded:true,exports};}
let profile=null,accountChange,holdUserOne=false,releaseUserOne=null;
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aE0AAAAASUVORK5CYII=';
const status=()=>profile?{loggedIn:true,state:'valid',userId:profile.id,nickname:profile.name,avatarUrl:png}:{loggedIn:false,state:'signed-out'};
mock('../netease_account',{createNeteaseAccount:options=>{accountChange=options.onChange;return {status,refreshStatus:async()=>status(),cancel(){},importWebCookie:async value=>{assert.match(value,/^fixture-user-[12]$/);const id=value.endsWith('1')?'1':'2';profile={id,name:'测试听众'+id};accountChange();return {status:'logged-in'};},logout(){profile=null;accountChange();return status();},songUrl:async id=>{const n=Number(id)-song.id;if(n<=0)throw Error('No media');const slot=(n-1)%15;return {code:200,data:[{id,code:200,url:slot===2?null:'https://m7.music.126.net/fixture',time:slot===1?27000:120000,freeTrialInfo:slot===0?{start:0,end:27}:null}]};},requestOriginal:async()=>{throw Error('No real authenticated transport');}};}});
mock('../netease_api_client',{createNeteaseApiClient:()=>({call:async()=>{throw Error('No real API calls');},close(){},suspend(){}})});
mock('../muonium_api_client',{createMuoniumApiClient:()=>({invoke:async()=>({body:{code:200,data:[]}}),call:async()=>({body:{code:200,data:[]}}),suspend(){},close(){}})});
const song={id:90000001,name:'公共测试曲',ar:[{name:'测试歌手'}],al:{picUrl:png},dt:120000};
const publicPlaylist={id:99,name:'参考公共歌单',coverImgUrl:png,trackCount:1,trackIds:[{id:song.id}],tracks:[song],creator:{userId:99,nickname:'测试作者'}};
const calls=[];let fmOffset=0;
mock('../netease_service',{createNeteaseService:()=>({async request(op,args={}){calls.push({op,args});if(['playlistTracks','like','subscribe'].includes(op))throw Error('Fixture forbids cloud writes');if(['profile','userPlaylists','fm'].includes(op)&&!profile)throw Error('Guest auth unavailable');if(['popular','personalized'].includes(op))return {code:200,playlists:[publicPlaylist],result:[publicPlaylist]};if(op==='playlist')return {code:200,playlist:publicPlaylist};if(op==='songDetail')return {code:200,songs:[song]};if(op==='profile')return {profile:{userId:profile.id}};if(op==='userPlaylists'){const owner=String(args.uid);if(owner==='1'&&holdUserOne)await new Promise(resolve=>{releaseUserOne=resolve;});return {code:200,playlist:[{id:owner+'01',name:'账号'+owner+'的真实云歌单',coverImgUrl:png,creator:{userId:owner}}]};}if(op==='search')return {result:{songs:[song],songCount:1}};if(op==='likes')return {ids:[]};if(op==='fm')return {data:Array.from({length:3},(_,i)=>({...song,name:['snooze','FENDI','无音源'][fmOffset%15]||song.name,id:song.id+(++fmOffset)}))};throw Error('Unhandled fixture operation '+op);}})});
const wav=Buffer.alloc(44+44100*2*120);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(44100,24);wav.writeUInt32LE(88200,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);for(let i=0;i<44100*120;i++)wav.writeInt16LE(Math.round(Math.sin(i/44100*220*Math.PI*2)*1000),44+i*2);
fs.writeFileSync(path.join(downloads,'离线测试.wav'),wav);fs.writeFileSync(path.join(downloads,'离线测试.lrc'),'[00:00.00]离线歌词第一行\n[00:05.00]离线歌词第二行\n');
fs.writeFileSync(path.join(directory,'settings.json'),JSON.stringify({desktopLyricsEnabled:false,floatingLyrics:{mouseThrough:false},playbackQuality:'standard',disclaimerAcceptedVersion:1}));
fs.writeFileSync(path.join(directory,'overlay-layout.json'),JSON.stringify({layoutVersion:3,x:100,y:100,width:1670,height:912}));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(check,label){let error;for(let i=0;i<160;i++){try{if(await check())return;}catch(e){error=e;}await sleep(50);}throw Error(label+(error?' ('+error.message+')':''));}
const checks=[];
(async()=>{
 require('../main');await app.whenReady();let panel;await wait(()=>{panel=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/panel.html'));return panel;},'main player missing');const ui=code=>panel.webContents.executeJavaScript(code,true);
 await wait(()=>ui("window.NeteaseViews&&document.querySelector('.home-view .netease-card')&&window.NeteaseDesktopHost.getQuality().requested==='standard'"),'renderer startup');
 assert.equal(await ui("document.querySelectorAll('.mu-footer-queue,.mu-queue-list').length"),0,'removed queue UI must not be present');
 assert.equal(await ui("document.querySelectorAll('.mu-theme-button,.mu-theme-choice,.mu-theme-dialog').length"),0);assert.equal(await ui("document.querySelector('.panel').dataset.theme"),'dark');assert.equal(await ui("getComputedStyle(document.querySelector('.panel')).backgroundColor"),'rgba(12, 14, 23, 0.79)');assert.equal(panel.isAlwaysOnTop(),false);
 await ui("document.getElementById('account-entry').click()");const pickers=await ui("['lyric-color','translation-color'].map(id=>{const b=document.getElementById(id).getBoundingClientRect();return {w:b.width,h:b.height,type:document.getElementById(id).type}})");assert.ok(pickers.every(x=>x.w===40&&x.h===40&&x.type==='color'),'color controls must be compact native color squares');
 await ui("document.getElementById('glass-depth').value='71';document.getElementById('glass-depth').dispatchEvent(new Event('input'))");
 assert.equal(await ui("getComputedStyle(document.querySelector('.panel')).backgroundColor"),'rgba(12, 14, 23, 0.71)');
 await ui("document.getElementById('glass-depth').dispatchEvent(new Event('change'))");
 await wait(()=>ui("musicBridge.getSettings().then(s=>s.glassDepth===71)"),'glass depth not persisted');
 await ui("document.querySelector('.settings-back').click()");
 assert.equal(await ui("document.querySelector('#settings-view').hidden"),true);
 checks.push('live glass opacity, settings persistence and return');await ui('window.NeteaseViews.home()');checks.push('one fixed dark treatment without theme controls, compact color pickers and removed queue');
 assert.equal(await ui("getComputedStyle(document.querySelector('.netease-card .mu-card-count span')).color"),'rgb(255, 255, 255)');assert.equal(await ui("getComputedStyle(document.getElementById('volume')).accentColor"),'rgb(245, 169, 200)');assert.equal(await ui("getComputedStyle(document.querySelector('.mu-search-modes .selected')).backgroundColor"),'rgb(245, 169, 200)');checks.push('readable count overlay, pink volume accent and selected search control');

 const footerMeasurements=[];
 async function footerCheck(width){
  await ui('document.fonts.ready.then(()=>true)');
  const previous=panel.getBounds();panel.setBounds({...previous,width,height:Math.max(650,previous.height)});await sleep(120);
  const m=await ui("(()=>{const r=s=>{const b=document.querySelector(s).getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height,right:b.right,bottom:b.bottom,cy:b.y+b.height/2}};return {width:innerWidth,unit:Number(getComputedStyle(document.querySelector('.panel')).getPropertyValue('--mu-unit')),footer:r('.player'),hero:r('.hero'),account:r('#account-entry'),right:r('.mu-right-controls'),timeline:r('.timeline'),seek:r('.seek-rail'),previous:r('#previous'),play:r('#play'),next:r('#next'),mode:r('#mode'),quality:r('.mu-footer-quality'),lyrics:r('.mu-footer-lyrics'),mute:r('#mute'),volume:r('#volume'),grip:r('#resize-grip')}})()");
  for(const part of ['hero','right'])assert.ok(Math.abs(m[part].cy-m.footer.cy)<=1,part+' not vertically centered at '+width);
  assert.ok(m.footer.h>=70&&m.footer.h<=80,'compact footer');
  assert.ok(m.volume.right<=m.grip.x,'resize grip covers volume control at '+width);
  assert.ok(m.grip.w>=36&&m.grip.h>=36,'corner target size');
  assert.ok(m.account.bottom<=m.footer.y&&m.account.h>=40,'account remains reachable above the player');
  assert.ok(m.footer.bottom-m.timeline.bottom>=5&&m.footer.bottom-m.seek.bottom>=5,'seek too close to footer bottom');
  assert.ok(Math.abs((m.play.y+m.timeline.bottom)/2-m.footer.cy)<=1,'central transport/seek group not centered');
  assert.ok(m.seek.w>=100&&m.seek.w<=320,'seek has a usable compact width');
  for(const part of ['previous','play','next','mode','lyrics','mute']){assert.ok(m[part].w>=35.9&&m[part].h>=35.9,part+' hit area too small');}
  assert.ok(m.quality.h>=29&&m.quality.h<=32&&m.quality.w>=40,'quality pill must stay compact');assert.ok(m.hero.right<=m.previous.x,'art/text overlaps transport');assert.ok(m.mode.right<=m.right.x,'mode overlaps right controls');assert.ok(m.timeline.right<=m.right.x,'timeline overlaps right controls');footerMeasurements.push(m);
 }
 for(const width of [600,680,681,760,820,821,1020,1670])await footerCheck(width);checks.push('compact footer and reachable account, no collisions at 600/760/1020/1670');
 const dragEvents=[];ipcMain.on('panel:action',(event,message)=>{if(event.sender===panel.webContents)dragEvents.push(message);});
 async function pressAt(x,y){dragEvents.length=0;panel.webContents.sendInputEvent({type:'mouseMove',x:Math.round(x),y:Math.round(y)});panel.webContents.sendInputEvent({type:'mouseDown',x:Math.round(x),y:Math.round(y),button:'left',clickCount:1});await sleep(60);const began=dragEvents.some(m=>m.type==='begin');panel.webContents.sendInputEvent({type:'mouseMove',x:500,y:70});panel.webContents.sendInputEvent({type:'mouseUp',x:500,y:70,button:'left',clickCount:1});await sleep(60);return began;}
 for(const width of [760,1670]){
  panel.setBounds({...panel.getBounds(),width});
  await wait(()=>ui("document.querySelector('.mu-window-drag').offsetWidth==="+width),'drag band layout '+width);
  const hit=await ui("(()=>{const r=s=>{const b=document.querySelector(s).getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height}};return {band:r('.mu-window-drag'),unit:Number(getComputedStyle(document.querySelector('.panel')).getPropertyValue('--mu-unit')),search:r('#query'),refresh:r('.mu-home-refresh'),back:r('.mu-page-back'),card:r('.netease-card')}})()");
  assert.equal(hit.band.h,56);assert.equal(hit.band.x,0);assert.equal(hit.band.w,width);
  assert.equal(await pressAt(width*.55,hit.band.h-6),true,'lower blank band starts dragging at '+width);
  assert.equal(await pressAt(40,8),true,'top-left app title is draggable');
  for(const part of ['search','refresh','back','card']){const b=hit[part],began=await pressAt(b.x+b.w/2,b.y+b.h/2);if(began)console.error(JSON.stringify({part,width,b,hit:await ui(`document.elementFromPoint(${b.x+b.w/2},${b.y+b.h/2})?.outerHTML.slice(0,240)`)}));assert.equal(began,false,part+' must not start a window drag');}
 }
 checks.push('fixed 56px top drag band with real renderer input; search, refresh, back and cards remain interactive at 760/1670 widths');
 assert.equal(await ui("document.querySelector('.home-view .sheet-heading h2').textContent"),'推荐歌单');assert.equal(await ui("document.querySelectorAll('.home-intro').length"),0);assert.equal(await ui("!!document.querySelector('.mu-app-title img[src=\"../assets/avatar.png\"]')&&!!document.querySelector('.mu-home-refresh svg')&&!!document.querySelector('.mu-lyric-lock svg')"),true);
 panel.webContents.debugger.attach('1.3');await panel.webContents.debugger.sendCommand('DOM.enable');await panel.webContents.debugger.sendCommand('CSS.enable');const dom=await panel.webContents.debugger.sendCommand('DOM.getDocument');
 await ui("(()=>{const e=document.createElement('span');e.id='type-sample';e.textContent='青春 ABC123';document.body.append(e);return document.fonts.ready.then(()=>true)})()");
 const {nodeId:fontNode}=await panel.webContents.debugger.sendCommand('DOM.querySelector',{nodeId:dom.root.nodeId,selector:'#type-sample'});
 const {fonts}=await panel.webContents.debugger.sendCommand('CSS.getPlatformFontsForNode',{nodeId:fontNode});
 console.log('Rendered faces:',fonts.map(f=>f.postScriptName).join(' / '));
 assert.ok(fonts.some(f=>/Consolas-Bold/i.test(f.postScriptName)),'Latin text must use Consolas Bold');
 if(process.env.MUSIC_EXPECT_YUPPY==='1')assert.ok(fonts.some(f=>/Yuppy/i.test(f.postScriptName)),'optional local CJK face not applied');
 assert.ok(fonts.every(f=>!f.postScriptName.includes('Starry')));
 await ui("document.getElementById('type-sample').remove()");
 for(const [selector,kind]of [['.mu-account-picture','avatar'],['#account-entry-label','name']]){const {nodeId}=await panel.webContents.debugger.sendCommand('DOM.querySelector',{nodeId:dom.root.nodeId,selector});await panel.webContents.debugger.sendCommand('CSS.forcePseudoState',{nodeId,forcedPseudoClasses:['hover']});assert.equal(await ui("getComputedStyle(document.getElementById('account-entry')).backgroundColor"),'rgba(0, 0, 0, 0)');if(kind==='avatar')assert.equal(await ui("getComputedStyle(document.querySelector('.mu-settings-hint')).opacity"),'1');else assert.equal(await ui(`getComputedStyle(document.querySelector('${selector}')).color`),'rgb(245, 169, 200)');await panel.webContents.debugger.sendCommand('CSS.forcePseudoState',{nodeId,forcedPseudoClasses:[]});}panel.webContents.debugger.detach();checks.push('CSS hover states: no blue account block, avatar settings overlay and name text-only pink color');
 const refreshCalls=calls.length;await ui("document.querySelector('.mu-home-refresh').click()");await wait(()=>ui("!!document.querySelector('.home-view .netease-card')"),'icon refresh did not return recommendations');assert.ok(calls.length>=refreshCalls+2,'refresh reused an old page');
 const refreshGap=await ui("document.querySelector('.mu-home-refresh').getBoundingClientRect().left-document.querySelector('.home-view .sheet-heading h2').getBoundingClientRect().right");assert.ok(refreshGap>=0&&refreshGap<=20,'home refresh must sit beside its heading');
 const geometry=await ui("(()=>{const t=document.querySelector('.mu-app-title'),s=document.getElementById('search-form');return {title:t.textContent,titleBottom:t.getBoundingClientRect().bottom,searchTop:s.getBoundingClientRect().top,segments:[...document.querySelectorAll('.mu-search-modes button')].map(x=>x.textContent),obsolete:document.querySelectorAll('.mu-source-label,.mu-sidebar-actions,.mu-theme-choices').length,refresh:[...document.querySelectorAll('#netease-view .sheet-heading button')].some(x=>x.textContent.includes('刷新')),font:getComputedStyle(document.querySelector('.panel')).getPropertyValue('--mu-font')}})()");
 assert.equal(geometry.title,'青春沿岸の音乐播放器');assert.ok(geometry.titleBottom<geometry.searchTop);assert.deepEqual(geometry.segments,['歌曲','歌单']);assert.equal(geometry.obsolete,0);assert.equal(geometry.refresh,false);assert.match(geometry.font,/Player Latin/);assert.deepEqual(Object.keys(shortcuts),['RightShift']);assert.doesNotMatch(fs.readFileSync(path.join(root,'app/restored-player.js'),'utf8'),/themes\.json|muonium-font/);checks.push('title, segmented search, removed source/tool/theme controls');
 await ui('window.NeteaseViews.downloads()');await wait(()=>ui("document.querySelector('.mu-downloads-page .track-row')"),'flat downloads missing');assert.equal(await ui("document.querySelectorAll('.mu-downloads-page .track-row').length"),1);
 await ui("document.querySelector('.mu-downloads-page .row-play').click()");await wait(()=>ui("document.getElementById('music-audio').src.startsWith('file:')&&!document.getElementById('music-audio').paused&&window.NeteaseDesktopHost.state().track?.local"),'offline file playback failed');assert.equal(calls.some(x=>['profile','userPlaylists','fm'].includes(x.op)),false);assert.equal((await ui('musicBridge.accountStatus()')).loggedIn,false);await wait(()=>ui("document.getElementById('lyric-line').textContent.includes('离线歌词')"),'local LRC not loaded');checks.push('guest local WAV/LRC playback without account API');
 const localBefore=await ui("({src:document.getElementById('music-audio').src,time:document.getElementById('music-audio').currentTime})");await ui("document.querySelector('.mu-footer-quality').click();[...document.querySelectorAll('.mu-quality-choices button')].find(b=>b.textContent==='无损').click()");await wait(()=>fs.existsSync(path.join(directory,'settings.json'))&&JSON.parse(fs.readFileSync(path.join(directory,'settings.json'),'utf8')).playbackQuality==='lossless','quality save failed');await wait(()=>ui("!document.getElementById('mu-tools-dialog').open"),'quality selector did not close');const localAfter=await ui("({src:document.getElementById('music-audio').src,time:document.getElementById('music-audio').currentTime,paused:document.getElementById('music-audio').paused})");assert.equal(localAfter.src,localBefore.src);assert.equal(localAfter.paused,false);assert.ok(localAfter.time>=localBefore.time);checks.push('persisted quality without interrupting local audio');
 await ui("document.querySelector('.mu-footer-lyrics').click()");await wait(()=>ui('musicBridge.floatingLyricsStatus().then(s=>s.open)'),'desktop lyrics failed to open');await ui("document.querySelector('.mu-footer-lyrics').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}))");await wait(()=>ui("musicBridge.floatingLyricsStatus().then(s=>s.locked&&!document.querySelector('.mu-lyric-lock').hidden&&window.NeteaseDesktopHost.lyricsState().locked)"),'lyric lock badge mismatch');await ui("document.querySelector('.mu-footer-lyrics').click()");await wait(()=>ui('musicBridge.floatingLyricsStatus().then(s=>!s.open)'),'desktop lyrics failed to close');checks.push('real lyric toggle, right-click lock and badge');
 const modes=[];for(let i=0;i<5;i++){modes.push(await ui("(()=>{const b=document.getElementById('mode'),s=window.NeteaseDesktopHost.state();return {mode:s.mode,title:b.title,visual:b.querySelector('.mu-mode-icon').innerHTML}})()"));await ui("document.getElementById('mode').click()");}assert.equal(new Set(modes.map(x=>x.mode)).size,5);assert.equal(new Set(modes.map(x=>x.visual)).size,5);assert.equal(new Set(modes.map(x=>x.title)).size,5);checks.push('five modes with distinct state, icon and title');
 await ui("musicBridge.accountImportCookie('fixture-user-1')");await wait(()=>ui("document.getElementById('mu-cloud-playlists').textContent.includes('账号1的真实云歌单')"),'account 1 playlists missing');assert.equal(await ui("document.getElementById('account-entry-label').textContent"),'测试听众1');assert.equal(await ui("getComputedStyle(document.getElementById('account-placeholder')).display"),'none');assert.notEqual(await ui("getComputedStyle(document.getElementById('account-avatar')).display"),'none');
 const beforeDailyBounds=panel.getBounds();
 panel.setBounds({...beforeDailyBounds,width:1670,height:900});
 await ui("document.querySelector('[data-view=fm]').click()");
 await wait(()=>ui("document.querySelectorAll('.mu-daily-page .track-row').length===12"),'daily cards missing');
 async function checkDaily(){
  const daily=await ui("(()=>{const list=document.querySelector('.mu-daily-page .netease-tracks');return {bottom:list.getBoundingClientRect().bottom,rows:[...list.querySelectorAll('.track-row')].map(n=>({key:n.dataset.key,top:n.getBoundingClientRect().top,bottom:n.getBoundingClientRect().bottom,cover:n.querySelector('.row-play>img').getBoundingClientRect().width}))}})()");
  const counts=new Map();
  for(const card of daily.rows){
   const row=Math.round(card.top);
   counts.set(row,(counts.get(row)||0)+1);
   assert.ok(card.cover>0&&card.cover<=144&&card.bottom<=daily.bottom+1);
  }
  assert.deepEqual([...counts.values()],[6,6],'daily page must display two complete rows of six');
  const ids=daily.rows.map(card=>card.key);
  assert.equal(new Set(ids).size,12);
  assert.ok(ids.every(key=>(Number(key.split(':')[1])-song.id-1)%15>=3),'trial, short or missing audio rendered');
  assert.equal(await ui("/snooze|FENDI|无音源/.test(document.querySelector('.mu-daily-page').textContent)"),false);
  return ids;
 }
 assert.equal(await ui("document.querySelector('.mu-daily-page h2').textContent"),'每日好歌推荐');
 const daily=await checkDaily();
 await ui("window.checkedDaily=null;window.originalPlay=window.NeteaseDesktopHost.play;window.NeteaseDesktopHost.play=(songs,index,opts)=>{window.checkedDaily={songs,index,opts}};document.querySelector('.mu-daily-actions button').click()");
 assert.deepEqual(await ui("window.checkedDaily.songs.map(s=>'online:'+s.id)"),daily);
 await ui("window.checkedDaily.opts.extendQueue({direction:1,isCurrent:()=>true,updateQueue:rows=>{window.dailyQueue=rows;return true}})");
 const extended=await ui("window.dailyQueue.map(t=>t.id)");
 assert.equal(extended.length,24);
 assert.ok(extended.every(id=>(Number(id)-song.id-1)%15>=3));
 await ui("window.NeteaseDesktopHost.play=window.originalPlay;document.dispatchEvent(new CustomEvent('music:state',{detail:{track:window.checkedDaily.songs[0],error:'音频片段'}}))");
 await wait(()=>ui("document.querySelectorAll('.mu-daily-page .track-row').length===12"),'failed card was not replaced');
 assert.ok(!(await checkDaily()).includes(daily[0]));
 await ui("document.querySelector('.mu-daily-actions button:last-child').click()");
 await wait(()=>ui("document.querySelectorAll('.mu-daily-page .track-row').length===12"),'replacement daily cards missing');
 assert.notDeepEqual(await checkDaily(),daily,'refresh did not replace the daily batch');
 panel.setBounds(beforeDailyBounds);
 await ui('window.NeteaseViews.home()');
 checks.push('twelve unique recommendations in two fully visible rows of six, including after refresh');
 await ui('window.NeteaseViews.downloads()');
 await wait(()=>ui("document.querySelector('[data-local-duration]')?.textContent==='02:00'"),'local audio duration was not read from file metadata');
 checks.push('downloaded WAV duration is populated from local metadata');
 holdUserOne=true;await ui("musicBridge.accountImportCookie('fixture-user-1')");await wait(()=>releaseUserOne,'held account read missing');await ui("musicBridge.accountImportCookie('fixture-user-2')");await wait(()=>ui("document.getElementById('mu-cloud-playlists').textContent.includes('账号2的真实云歌单')"),'account switch playlists missing');releaseUserOne();await sleep(100);assert.equal(await ui("document.getElementById('mu-cloud-playlists').textContent.includes('账号1的真实云歌单')"),false);await ui('musicBridge.accountLogout()');await wait(()=>ui("document.getElementById('mu-cloud-playlists').textContent.includes('登录后')"),'logout did not clear cloud playlists');assert.equal(await ui("document.getElementById('account-avatar').hidden"),true);checks.push('account login, switch race cancellation and logout');
 await ui('window.NeteaseViews.home()');await ui("document.querySelector('.home-view .netease-card').click()");await wait(()=>ui("document.querySelector('.mu-playlist-page .track-row')"),'public playlist did not open');const publicUI=await ui("(()=>{const cover=document.querySelector('.mu-playlist-hero>img').getBoundingClientRect(),title=document.querySelector('.mu-playlist-heading h2').getBoundingClientRect(),row=document.querySelector('.mu-playlist-page .track-row');return {coverLeft:cover.left,titleLeft:title.left,controls:[...row.querySelectorAll('button')].map(x=>x.title||x.textContent),backBackground:getComputedStyle(document.querySelector('.mu-page-back')).backgroundColor}})()");assert.ok(publicUI.coverLeft<publicUI.titleLeft);for(const label of ['加入网易云歌单','喜欢（仅本机）','下载到本机'])assert.ok(publicUI.controls.includes(label),label+' missing');assert.equal(publicUI.backBackground,'rgba(0, 0, 0, 0)');assert.equal(await ui("document.querySelectorAll('[aria-label=下一首播放]').length"),0);assert.equal(await ui('typeof window.NeteaseDesktopHost.next'),'undefined');assert.equal(await ui('window.NeteaseDesktopHost.state().track.local'),true);assert.equal(calls.some(x=>['playlistTracks','like','subscribe'].includes(x.op)),false);checks.push('public hero, transparent back, playlist actions without next-insertion UI');
 const area=screen.getPrimaryDisplay().workArea;cursor={x:400,y:300};await ui("musicBridge.panelAction({type:'begin',kind:'move'})");await sleep(30);const initial=panel.getBounds();const target={x:-200,y:area.y+area.height-40};cursor={x:400+target.x-initial.x,y:300+target.y-initial.y};await ui("musicBridge.panelAction({type:'move'});musicBridge.panelAction({type:'end'})");await wait(()=>{const file=path.join(directory,'overlay-layout.json');if(!fs.existsSync(file))return false;const saved=JSON.parse(fs.readFileSync(file,'utf8'));return saved.x===target.x&&saved.y===target.y;},'free drag was clamped or not saved');const still=panel.getBounds();await sleep(100);assert.deepEqual(panel.getBounds(),still);assert.ok(still.x<0&&still.y+still.height>area.y+area.height);checks.push('negative/off-taskbar drag persistence without stationary drift');
 assert.deepEqual(await ui("[...document.querySelectorAll('.mu-playlist-actions>button')].map(b=>b.textContent)"),['播放歌单','添加歌单']);assert.equal(await ui("document.querySelectorAll('.mu-playlist-filter').length"),0);assert.equal(await ui("getComputedStyle(document.querySelector('.mu-window-close svg')).strokeWidth"),'1.8px');await ui("document.querySelector('.mu-window-close').click()");await wait(()=>ui("document.body.classList.contains('power-idle')"),'X must hide the overlay');assert.equal(await ui("document.getElementById('music-audio').paused"),false,'closing interface must preserve audio');checks.push('playlist actions only play/add, white close hides interface without pausing');
 fs.writeFileSync(path.join(directory,'result.json'),JSON.stringify({ok:true,checks,geometry,modes,footerMeasurements},null,2));console.log(JSON.stringify({ok:true,checks,directory}));app.quit();
})().catch(error=>{console.error(error.stack);app.exit(1);});
