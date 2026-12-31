'use strict';
// Real Electron renderer, preload IPC, local audio and lyric windows. Only remote
// account/NetEase transports are fixtures; no account credentials or cloud writes.
const {app,BrowserWindow,globalShortcut,screen,net,ipcMain}=require('electron');
process.on('uncaughtException',e=>{console.error(e.stack);app.exit(1);});process.on('unhandledRejection',e=>{console.error(e.stack||e);app.exit(1);});
app.commandLine.appendSwitch('mute-audio');
process.env.MUSIC_DOWNLOADER_TEST_OFFSCREEN='1';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..'),directory=process.env.MUSIC_FAVORITES_RESTART_PROFILE||path.join(process.env.MUSIC_FIX_VERIFICATION_ROOT||path.join(root,'.validation'),'cloud-controls-'+Date.now()),downloads=path.join(directory,'下载');
fs.mkdirSync(downloads,{recursive:true});process.env.MUSIC_DOWNLOADER_TEST_USER_DATA=directory;process.env.MUSIC_DOWNLOADER_TEST_DISABLE_ORIGINAL='1';process.argv.push('--show');app.setPath('userData',directory);
BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.showInactive=function(){};BrowserWindow.prototype.focus=function(){};BrowserWindow.prototype.getNativeWindowHandle=undefined;
const shortcuts={};globalShortcut.register=(key,fn)=>{shortcuts[key]=fn;return true;};
let cursor={x:400,y:300};app.once('ready',()=>{screen.getCursorScreenPoint=()=>({...cursor});});
net.fetch=async()=>{throw Error('Fixture forbids external networking');};
function mock(module,exports){const key=require.resolve(module);require.cache[key]={id:key,filename:key,loaded:true,exports};}
// Keep the real IPC, queue, retry logic and task history; never start a remote download.
const queueModule=require('../download_queue'),makeQueue=queueModule.createDownloadQueue,downloaded=[];
queueModule.createDownloadQueue=options=>{
 const queue=makeQueue(options),enqueue=queue.enqueue;
 queue.enqueue=(key,meta)=>enqueue(key,meta,async()=>{
  downloaded.push({key,meta});
  if(meta.quality==='mp3'&&downloaded.filter(x=>x.meta.quality==='mp3').length===1)return {ok:false,error:'受控失败'};
  return {ok:true,format:meta.quality==='mp3'?'mp3':'flac'};
 });
 return queue;
};
let profile=null,accountChange,holdUserOne=false,releaseUserOne=null;
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aE0AAAAASUVORK5CYII=';
const status=()=>profile?{loggedIn:true,state:'valid',userId:profile.id,nickname:profile.name,avatarUrl:png}:{loggedIn:false,state:'signed-out'};
mock('../netease_account',{createNeteaseAccount:options=>{accountChange=options.onChange;return {status,refreshStatus:async()=>status(),cancel(){},importWebCookie:async value=>{assert.match(value,/^fixture-user-[12]$/);const id=value.endsWith('1')?'1':'2';profile={id,name:'测试听众'+id};accountChange();return {status:'logged-in'};},logout(){profile=null;accountChange();return status();},songUrl:async()=>{throw Error('Authenticated media unavailable in fixture');},requestOriginal:async()=>{throw Error('No real authenticated transport');}};}});
mock('../netease_api_client',{createNeteaseApiClient:()=>({call:async()=>{throw Error('No real API calls');},close(){},suspend(){}})});
mock('../muonium_api_client',{createMuoniumApiClient:()=>({invoke:async()=>({body:{code:200,data:[]}}),call:async()=>({body:{code:200,data:[]}}),suspend(){},close(){}})});
const song={id:90000001,name:'公共测试曲',ar:[{name:'测试歌手'}],al:{picUrl:png},dt:120000};
const otherSong={...song,id:90000002,name:'海边的星光 · Night at the Seaside (Instrumental Version)'};
const publicPlaylist={id:99,name:'参考公共歌单',coverImgUrl:png,trackCount:1,trackIds:[{id:song.id}],tracks:[song],creator:{userId:99,nickname:'测试作者'}};
const calls=[];
const liked={1:new Set([String(song.id)]),2:new Set()},collections={1:new Set(['99']),2:new Set()},owned={1:true,2:true};let failDelete=false,failLike=false,holdLike=false,releaseLike;
const ownedPlaylist=user=>({id:user+'01',name:'自建歌单'+user,creator:{userId:user},coverImgUrl:png});
const likesPlaylist=user=>({id:user+'02',name:'我喜欢的音乐',specialType:5,creator:{userId:user},coverImgUrl:''});
mock('../netease_service',{createNeteaseService:()=>({async request(op,args={}){
 const user=profile?.id;calls.push({op,args,user});if(['likes','like','subscribe','deletePlaylist','userPlaylists','fm','profile'].includes(op)&&!user)throw Error('Guest');
 if(['popular','personalized'].includes(op))return {code:200,playlists:[publicPlaylist],result:[publicPlaylist]};
 if(op==='profile')return {profile:{userId:user}};
 if(op==='userPlaylists')return {playlist:[...(owned[user]?[ownedPlaylist(user)]:[]),likesPlaylist(user),...([...collections[user]].map(()=>publicPlaylist))]};
 if(op==='likes')return {ids:[...liked[user]]};
 if(op==='like'){assert.equal(args.playlistId,undefined);if(holdLike)await new Promise(r=>releaseLike=r);if(failLike)throw Error('Fixture rejected like');args.like?liked[user].add(String(args.id)):liked[user].delete(String(args.id));return {code:200};}
 if(op==='subscribe'){args.subscribe?collections[user].add(String(args.id)):collections[user].delete(String(args.id));return {code:200};}
 if(op==='deletePlaylist'){if(failDelete)throw Error('Fixture deletion denied');assert.equal(String(args.id),user+'01');owned[user]=false;return {code:200};}
 if(op==='playlist'){if(String(args.id)===user+'02'){assert.equal(args.authenticated,true);const trackIds=[...liked[user]].map(id=>({id}));return {playlist:{...likesPlaylist(user),trackIds,trackCount:trackIds.length}};}const info=String(args.id)==='99'?publicPlaylist:ownedPlaylist(user);return {playlist:{...info,trackIds:[{id:song.id}],trackCount:1,tracks:[song],subscribed:collections[user]?.has(String(args.id))}};}
 if(op==='songDetail')return {songs:args.ids.map(id=>String(id)===String(otherSong.id)?otherSong:song)};if(op==='fm')return {data:[song]};throw Error('Unexpected '+op);
}})});
const wav=Buffer.alloc(44+44100*2*120);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(44100,24);wav.writeUInt32LE(88200,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);for(let i=0;i<44100*120;i++)wav.writeInt16LE(Math.round(Math.sin(i/44100*220*Math.PI*2)*1000),44+i*2);
fs.writeFileSync(path.join(downloads,'离线测试.wav'),wav);fs.writeFileSync(path.join(downloads,'离线测试.lrc'),'[00:00.00]离线歌词第一行\n[00:05.00]离线歌词第二行\n');
fs.writeFileSync(path.join(directory,'settings.json'),JSON.stringify({desktopLyricsEnabled:false,floatingLyrics:{mouseThrough:false},playbackQuality:'standard',disclaimerAcceptedVersion:1}));
fs.writeFileSync(path.join(directory,'overlay-layout.json'),JSON.stringify({layoutVersion:3,x:100,y:100,width:1670,height:912}));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(check,label){let error;for(let i=0;i<160;i++){try{if(await check())return;}catch(e){error=e;}await sleep(50);}throw Error(label+(error?' ('+error.message+')':''));}

process.on('uncaughtException',e=>{console.error(e.stack);app.exit(1);});
async function verifyPlayingHeart(panel,ui){
 // Use the same local fixture for both song IDs. No external streams or account.
 ipcMain.removeHandler('music:stream');
 ipcMain.handle('music:stream',(_event,id)=>({id:String(id),url:require('node:url').pathToFileURL(path.join(downloads,'离线测试.wav')).href}));
 ipcMain.removeHandler('music:lyric-memory');
 ipcMain.handle('music:lyric-memory',async()=>null);
 ipcMain.removeHandler('music:lyric');
 ipcMain.handle('music:lyric',async()=>({lyric:''}));
 const heart="document.querySelector('.player .hero .mu-now-like')";
 const row="document.querySelector('.track-row .mu-like-button')";
 const audio="document.getElementById('music-audio')";
 const mutations=()=>calls.filter(c=>c.op==='like');
 const play=async (id,name)=>{
  await ui('window.NeteaseDesktopHost.play('+JSON.stringify([{id,name,artists:'测试歌手',cover_url:'',duration_seconds:120}])+')');
  await wait(()=>ui("!"+audio+".paused && window.NeteaseDesktopHost.state().track?.id==='"+id+"'"),'isolated audio did not start');
 };
 const hasState=(id,pressed)=>ui(heart+"?.dataset.likeId==='"+id+"'&&!"+heart+".hidden&&!"+heart+".disabled&&"+heart+".getAttribute('aria-pressed')==='"+pressed+"'");
 const a=String(song.id),b=String(otherSong.id);
 assert.ok(await ui(heart+"?.hidden"),'no song must have no active heart');
 await ui("document.querySelector('[data-cloud-id=\"102\"]').click()");
 await wait(()=>ui("!!document.querySelector('.mu-favorites-hero')&&"+row+"?.getAttribute('aria-pressed')==='true'"),'open favorites');
 await play(b,otherSong.name);
 assert.ok(await hasState(b,false),'the footer must show the song being played, even if only a different song is listed');
 assert.equal(await ui(heart+".getAttribute('aria-label')"),'喜欢当前歌曲');
 const original=panel.getBounds();
 for(const width of [600,760,1020,1462]){
  panel.setBounds({...original,width});
  await sleep(130);
  const metrics=await ui(`(()=>{
   const h=${heart},r=h.getBoundingClientRect(),copy=document.querySelector('.track-copy').getBoundingClientRect();
   const center=document.querySelector('.timeline').getBoundingClientRect(),title=document.querySelector('#track-title');
   return {width:innerWidth,size:Math.min(r.width,r.height),gap:r.left-copy.right,space:center.left-r.right,room:title.clientWidth,
    hit:h.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
  })()`);
  assert.ok(metrics.size>=30&&metrics.gap>=0&&metrics.gap<=15&&metrics.space>=0&&metrics.room>=50&&metrics.hit,JSON.stringify(metrics));
  if(process.env.SHOT_PATH){
   const bar=await ui("(()=>{const r=document.querySelector('.player').getBoundingClientRect();return {x:0,y:Math.floor(r.y),width:innerWidth,height:innerHeight-Math.floor(r.y)};})()");
   fs.writeFileSync(path.join(process.env.SHOT_PATH,'heart-'+width+'.png'),(await panel.webContents.capturePage(bar)).toPNG());
  }
 }
 panel.setBounds(original);await sleep(130);
 const before=mutations().length;
 holdLike=true;releaseLike=null;
 const point=await ui("(()=>{const rect="+heart+".getBoundingClientRect();return {x:Math.round(rect.left+rect.width/2),y:Math.round(rect.top+rect.height/2)};})()");
 for(let click=1;click<=2;click++)for(const type of ['mouseDown','mouseUp']){
  panel.webContents.sendInputEvent({type,button:'left',clickCount:click,...point});
 }
 await wait(()=>typeof releaseLike==='function','footer write not started');
 assert.equal(mutations().length,before+1,'rapid heart clicks must write once');
 assert.equal(String(mutations().at(-1).args.id),b);assert.equal(mutations().at(-1).args.like,true);
 assert.ok(await ui(heart+".disabled&&"+heart+".getAttribute('aria-pressed')==='false'"),'pending like must wait for cloud confirmation');
 holdLike=false;releaseLike();
 await wait(()=>hasState(b,true),'playing heart did not confirm');
 await wait(()=>ui("document.querySelectorAll('.mu-playlist-page .track-row').length===2&&document.querySelector('.mu-playlist-meta').textContent==='2 首歌曲'"),'favorite playlist did not refresh');
 assert.ok(await ui("!"+audio+".paused&&"+audio+".currentTime>0"),'liking interrupted playback');
 assert.equal(await ui(heart+".getAttribute('aria-label')"),'取消喜欢当前歌曲');
 assert.equal(await ui("getComputedStyle("+heart+".querySelector('svg')).fill"),'rgb(245, 169, 200)');
 if(process.env.SHOT_PATH){
  await sleep(220);
  fs.writeFileSync(path.join(process.env.SHOT_PATH,'heart-liked.png'),(await panel.webContents.capturePage()).toPNG());
  const area=await ui("(()=>{const r=document.querySelector('.player').getBoundingClientRect();return {x:0,y:Math.floor(r.y),width:Math.ceil(document.querySelector('.mu-now-like').getBoundingClientRect().right)+24,height:innerHeight-Math.floor(r.y)};})()");
  fs.writeFileSync(path.join(process.env.SHOT_PATH,'heart-detail.png'),(await panel.webContents.capturePage(area)).toPNG());
 }
 await ui(audio+".pause();"+audio+".currentTime=7");
 await ui("window.NeteaseViews.home()");
 await wait(()=>ui("!!document.querySelector('.netease-card')"),'home after adding a song');
 assert.ok(await hasState(b,true),'heart lost on pause or page change');
 failLike=true;
 await ui(heart+".click()");
 await wait(()=>hasState(b,true),'failed unlikes must leave the heart filled and re-enable it');
 assert.equal(mutations().length,before+2);
 assert.equal(await ui("!!document.querySelector('.netease-hub .netease-error')"),false,'a footer error must not add a row to the current page');
 assert.ok(await ui(audio+".paused&&Math.abs("+audio+".currentTime-7)<.3"),'liking reset playback');
 failLike=false;holdLike=true;releaseLike=null;
 await ui(heart+".click()");
 await wait(()=>typeof releaseLike==='function','delayed unlike');
 await play(a,song.name);
 holdLike=false;releaseLike();
 await wait(()=>hasState(a,true),'delayed reply from previous song repainted the new heart');
 assert.deepEqual([...liked[1]],[a]);
 assert.equal(mutations().length,before+3);
 await ui("document.querySelector('.netease-card').click()");
 await wait(()=>ui(row+"?.getAttribute('aria-pressed')==='true'"),'playlist liked state after footer operations');
 await ui(row+".click()");
 await wait(()=>hasState(a,false),'row unlike must update the footer');
 await ui(heart+".click()");
 await wait(()=>ui(row+"?.getAttribute('aria-pressed')==='true'&&!"+row+".disabled"),'footer like must update the row');
 assert.ok(await hasState(a,true));
 assert.deepEqual(await ui("musicBridge.likedSnapshot('1')"),[a]);
 await ui(audio+".pause()");
}

(async()=>{require('../main');await app.whenReady();const panel=await (async()=>{let p;await wait(()=>{p=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/panel.html'));return p;},'panel');return p;})();const ui=async s=>{try{return await panel.webContents.executeJavaScript(s,true);}catch(error){throw Error('Renderer fixture failed: '+s,{cause:error});}};await wait(()=>ui('!!window.NeteaseViews&&!!document.querySelector(".netease-card")'),'home');await ui('document.fonts.ready.then(()=>true)');
 if(process.env.MUSIC_FAVORITES_VERIFY_RESTART==='1'){
  liked[1].clear();
  await ui("musicBridge.accountImportCookie('fixture-user-1')");
  await wait(()=>ui("!!document.querySelector('[data-cloud-id=\"102\"]')"),'favorites sidebar missing after restart');
  assert.deepEqual(await ui("musicBridge.likedSnapshot('1')"),[String(song.id)],'confirmed favorite missing on disk after restart');
  await ui("document.querySelector('[data-cloud-id=\"102\"]').click()");
  await wait(()=>ui("!!document.querySelector('.mu-likes-recovery')&&!!document.querySelector('.mu-playlist-page .track-row')"),'saved favorite not restored with empty cloud after restart');
  assert.equal(await ui("document.querySelector('.mu-playlist-page .track-row').dataset.key"),'online:'+song.id);
  assert.equal(calls.some(call=>call.op==='like'),false);
  liked[1].add(String(song.id));
  await ui("document.querySelector('[data-cloud-id=\"102\"]').click()");
  await wait(()=>ui("document.querySelector('.mu-like-button')?.getAttribute('aria-pressed')==='true'"),'favorite did not resync after restart');
  console.log('Confirmed favorite survived process restart and empty cloud, then resynced.');
  app.quit();
  return;
 }
 await ui("document.getElementById('settings-button').click()");await wait(()=>ui("!document.getElementById('settings-view').hidden"),'settings open');assert.equal(await ui("document.querySelectorAll('#settings-view .back-button[aria-label] svg').length"),1,'single icon return from settings');await ui("document.getElementById('home-button').click()");await wait(()=>ui("!!document.querySelector('.netease-card')"),'home after settings');
 for(const amount of [0,.25,1]){await ui(`document.getElementById('volume').value=${amount};document.getElementById('volume').dispatchEvent(new Event('input',{bubbles:true}))`);await wait(()=>ui(`document.getElementById('volume').style.getPropertyValue('--volume-progress')==='${amount*100}%'`),'volume fill '+amount);assert.equal(await ui("document.getElementById('music-audio').volume"),amount);}
 await ui("document.getElementById('volume').value=.25;document.getElementById('volume').dispatchEvent(new Event('input'));document.body.style.setProperty('background','#56646d','important');new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
 const volumeRect=await ui("(()=>{const b=document.getElementById('volume').getBoundingClientRect();return {x:Math.floor(b.x),y:Math.floor(b.y),width:Math.ceil(b.width),height:Math.ceil(b.height)}})()");
 // Chromium can complete rAF before the previous offscreen surface is replaced.
 // Wait for the actual painted rail; keep the exact foreground color check.
 let volumeImage;
 function volumeAt(x){
  const pixels=volumeImage.toBitmap(),size=volumeImage.getSize();
  const offset=(Math.floor(size.height/2)*size.width+Math.floor(size.width*x))*4;
  return [...pixels.subarray(offset,offset+4)];
 }
 const pink=[200,169,245,255];
 await wait(async()=>{
  volumeImage=await panel.webContents.capturePage(volumeRect,{stayHidden:true,stayAwake:true});
  return !volumeImage.isEmpty()&&volumeAt(.1).every((value,i)=>value===pink[i])&&volumeAt(.8).some((value,i)=>value!==pink[i]);
 },'volume rail did not finish painting');
 assert.deepEqual(volumeAt(.1),pink,'filled volume rail must use actual pink pixels');
 assert.notDeepEqual(volumeAt(.8),volumeAt(.1));
 const volumePreview=path.join(directory,'volume-305.png');
 fs.writeFileSync(volumePreview,volumeImage.toPNG());
 await ui("document.body.style.removeProperty('background')");
 await ui("musicBridge.accountImportCookie('fixture-user-1')");await wait(()=>ui("document.querySelectorAll('.mu-cloud-playlists button[data-cloud-id]').length===3"),'cloud lists');
 await ui("document.fonts.ready.then(()=>true)");
 const sidebar=await ui(`(()=>{
  const list=document.querySelector('.mu-navigation-scroll'),add=list.querySelector('.mu-cloud-create'),fav=list.querySelector('[data-cloud-id="102"]');
  const a=add.getBoundingClientRect(),f=fav.getBoundingClientRect(),viewport=list.getBoundingClientRect();
  return {sameRow:add.parentElement===fav.parentElement,addLeft:a.left,favRight:f.right,addRight:a.right,viewportRight:viewport.right,scrollWidth:list.scrollWidth,clientWidth:list.clientWidth,overflowX:getComputedStyle(list).overflowX};
 })()`);
 assert.equal(await ui("document.querySelector('.mu-cloud-row img').src===document.getElementById('account-avatar').src"),true,'favorites must show the current account avatar');
 assert.equal(sidebar.sameRow,true);assert.ok(sidebar.addLeft>=sidebar.favRight&&sidebar.addRight<=sidebar.viewportRight);
 assert.equal(sidebar.overflowX,'hidden');assert.equal(sidebar.scrollWidth,sidebar.clientWidth);
 await ui("document.querySelector('.netease-card').click()");await wait(()=>ui("document.querySelector('.mu-like-button')?.getAttribute('aria-pressed')==='true'"),'existing liked state not loaded');assert.equal(await ui("document.querySelectorAll('[aria-label=下一首播放]').length"),0);assert.equal(await ui('typeof window.NeteaseDesktopHost.next'),'undefined');
 const prefs=await ui("musicBridge.getSettings()");
 const openQuality=async()=>{
  await ui("document.querySelector('.mu-download-action').click()");
  await wait(()=>ui("!!document.querySelector('.mu-download-quality[open]')"),'download with no quality picker');
 };
 await openQuality();
 assert.equal(downloaded.length,0);
 assert.equal(await ui("document.querySelector('.mu-download-quality[open] [data-default]').dataset.quality"),prefs.quality);
 await ui("document.querySelector('.mu-download-quality[open] [data-cancel]').click()");
 await wait(()=>ui("!document.querySelector('.mu-download-action').disabled"),'cancel quality picker');
 assert.equal(downloaded.length,0);
 for(const quality of ['lossless','mp3','best']){
  await openQuality();
  if(process.env.SHOT_PATH&&quality==='lossless'){
   await sleep(220);fs.mkdirSync(process.env.SHOT_PATH,{recursive:true});
   fs.writeFileSync(path.join(process.env.SHOT_PATH,'download.png'),(await panel.webContents.capturePage()).toPNG());
  }
  // A closed dialog can be in the DOM for one frame. Target only the visible
  // dialog when reopening immediately, just as a pointer or keyboard would.
  await ui("document.querySelector('.mu-download-quality[open] [data-quality="+quality+"]').click()");
  await wait(()=>ui("!document.querySelector('.mu-download-action').disabled&&!document.querySelector('.mu-download-quality')"),'no download outcome for '+quality);
  assert.equal(downloaded.at(-1).key.split('\0')[1],quality);
  assert.equal(downloaded.at(-1).meta.quality,quality);
  assert.equal(await ui("musicBridge.getSettings().then(x=>x.quality)"),prefs.quality);
  assert.equal(await ui("musicBridge.getSettings().then(x=>x.playbackQuality)"),prefs.playbackQuality);
 }
 const failed=await ui("musicBridge.downloadHistory().then(rows=>rows.find(x=>x.status==='failed'))");
 assert.equal(failed.quality,'mp3');await ui("musicBridge.retryDownload('"+failed.id+"','"+failed.quality+"')");
 assert.equal(downloaded.at(-1).meta.quality,'mp3');
 await assert.rejects(ui("musicBridge.download(['90000001'],[],'preview')"));
 assert.equal(downloaded.length,4);
 const enabled=()=>ui("musicBridge.getSettings().then(s=>s.desktopLyricsEnabled)");
 assert.equal(await enabled(),false);
 await ui("for(let i=0;i<6;i++)document.querySelector('.mu-footer-lyrics').click()");
 await sleep(520);assert.equal(await enabled(),false,'even number of rapid toggles must stay off');
 assert.equal(BrowserWindow.getAllWindows().filter(w=>w.webContents.getURL().endsWith('/floating-lyrics.html')).length,0);
 await ui("for(let i=0;i<5;i++)document.querySelector('.mu-footer-lyrics').click()");
 await wait(async()=>await enabled()&&BrowserWindow.getAllWindows().some(w=>w.webContents.getURL().endsWith('/floating-lyrics.html')),'rapid reopen did not finish');
 await ui("document.querySelector('.mu-footer-lyrics').click()");
 await wait(async()=>!await enabled()&&!BrowserWindow.getAllWindows().some(w=>w.webContents.getURL().endsWith('/floating-lyrics.html')),'could not close desktop lyrics');
 const windowsBefore=BrowserWindow.getAllWindows().length;
 await ui("document.querySelector('#cover').click();document.querySelector('.track-copy').click()");
 await sleep(200);
 assert.equal(BrowserWindow.getAllWindows().length,windowsBefore,'cover unexpectedly opened another player');
 assert.equal(await ui("document.querySelector('#cover').closest('button,[role=button]')===null"),true);
 assert.equal(await ui("typeof musicBridge.openFullscreen"),'undefined');
 assert.equal(await ui("document.querySelector('#choose-background,#open-fullscreen')"),null);

 holdLike=true;await ui("document.querySelector('.mu-like-button').click();document.querySelector('.mu-like-button').click()");await wait(()=>typeof releaseLike==='function','write not started');assert.equal(calls.filter(c=>c.op==='like').length,1);holdLike=false;releaseLike();await wait(()=>ui("document.querySelector('.mu-like-button').getAttribute('aria-pressed')==='false'&&!document.querySelector('.mu-like-button').disabled"),'unlike failed');
 failLike=true;await ui("document.querySelector('.mu-like-button').click()");await wait(()=>ui("!document.querySelector('.mu-like-button').disabled"),'failed like stuck');assert.equal(await ui("document.querySelector('.mu-like-button').getAttribute('aria-pressed')"),'false');failLike=false;await ui("document.querySelector('.mu-like-button').click()");await wait(()=>ui("document.querySelector('.mu-like-button').getAttribute('aria-pressed')==='true'"),'relike failed');assert.equal(await ui("getComputedStyle(document.querySelector('.mu-like-button svg')).fill"),'rgb(245, 169, 200)');
 const beforeFocus=calls.filter(x=>x.op==='like').length;
 liked[1].clear();await ui("window.dispatchEvent(new Event('focus'))");
 await wait(()=>ui("document.querySelector('.mu-like-button')?.getAttribute('aria-pressed')==='false'"),'remote unlike should sync on focus');
 assert.equal(calls.filter(x=>x.op==='like').length,beforeFocus,'a sync must not write back to the cloud');
 await ui("document.querySelector('.mu-add-song').click()");
 await wait(()=>ui("!!document.querySelector('.mu-cloud-choice[data-favorite]')"),'missing favorite from add menu');
 await ui("document.querySelector('.mu-cloud-choice[data-favorite]').click()");
 await wait(()=>ui("document.querySelector('.mu-like-button')?.getAttribute('aria-pressed')==='true'&&!document.querySelector('.mu-cloud-picker')"),'favorite via add menu');
 assert.ok(liked[1].has(String(song.id)));assert.equal(calls.filter(x=>x.op==='like').length,beforeFocus+1);
 await verifyPlayingHeart(panel,ui);
 const snapshot=await ui("musicBridge.likedSnapshot('1')");
 assert.deepEqual(snapshot,[String(song.id)],'confirmed favorites were not persisted');
 liked[1].clear();assert.equal(await ui("(()=>{const row=[...document.querySelectorAll('[data-cloud-id]')].find(b=>b.dataset.cloudId==='102');if(!row)return false;row.click();return true;})()"),true,'favorite sidebar row missing');
 await wait(()=>ui("!!document.querySelector('.mu-likes-recovery')&&!!document.querySelector('.track-row')"),'an empty cloud response erased the saved favorite');
 assert.equal(await ui("document.querySelector('.mu-playlist-meta').textContent"),'0 首歌曲','local recovery must not inflate the cloud count');
 assert.equal(await ui("document.querySelector('.mu-favorites-hero img').src===document.getElementById('account-avatar').src"),true);
 assert.ok(await ui("document.querySelector('details.mu-previous-likes')?.contains(document.querySelector('.track-row'))"),'separate recovery list required');
 liked[1].add(String(song.id));
 await ui("document.querySelector('[data-cloud-id=\"102\"]').click()");
 await wait(()=>ui("document.querySelector('.mu-like-button')?.getAttribute('aria-pressed')==='true'"),'recovered cloud favorite did not refresh');
 await ui("window.NeteaseViews.home()");
 await wait(()=>ui("!!document.querySelector('.netease-card')"),'home after cloud recovery');
 await ui("document.querySelector('.netease-card').click()");
 await wait(()=>ui("!!document.querySelector('.mu-subscribe-button')"),'public playlist after recovery');
 assert.equal(await ui("document.querySelector('.mu-subscribe-button').textContent"),'已添加');assert.equal(await ui("document.querySelector('.mu-subscribe-button').disabled"),false);await ui("document.querySelector('.mu-subscribe-button').click()");await wait(()=>ui("document.querySelector('.mu-subscribe-button').textContent==='添加歌单'"),'unsubscribe');assert.equal(collections[1].has('99'),false);await ui("document.querySelector('.mu-subscribe-button').click()");await wait(()=>ui("document.querySelector('.mu-subscribe-button').textContent==='已添加'"),'resubscribe');
 await ui("document.querySelector('[data-cloud-id=\"99\"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:100,clientY:160}))");await wait(()=>ui("!!document.querySelector('.mu-playlist-menu')"),'context menu');const menuStyle=await ui("(()=>{const n=document.querySelector('.mu-playlist-menu'),b=n.querySelector('button'),s=getComputedStyle(n),t=getComputedStyle(b);return {background:s.backgroundColor,blur:s.backdropFilter,color:t.color,align:t.textAlign,radius:t.borderRadius,outline:t.outlineStyle,width:n.getBoundingClientRect().width}})()");assert.match(menuStyle.background,/^rgba\(29, 30, 43, 0\.91\d*\)$/);assert.equal(menuStyle.blur,'blur(28px)');assert.equal(menuStyle.color,'rgb(247, 246, 252)');assert.equal(menuStyle.align,'center');assert.equal(menuStyle.radius,'9px');assert.ok(menuStyle.width>=170);const menuPreview=path.join(directory,'playlist-menu-304.png');await ui("document.body.style.setProperty('background','#74828a','important');new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");fs.writeFileSync(menuPreview,(await panel.webContents.capturePage({x:94,y:154,width:182,height:72},{stayHidden:true,stayAwake:true})).toPNG());await ui("document.body.style.removeProperty('background')");await ui("document.querySelector('.mu-playlist-menu button').click()");await wait(()=>!collections[1].has('99'),'context unsubscribe');
 const menuOwn="document.querySelector('[data-cloud-id=\"101\"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:100,clientY:160}))";await ui(menuOwn);await ui("document.querySelector('.mu-playlist-menu button').click()");await wait(()=>ui("!!document.querySelector('.mu-delete-playlist')"),'delete confirmation');await ui("document.querySelector('.mu-delete-playlist [data-cancel]').click()");await wait(()=>ui("!document.querySelector('.mu-delete-playlist')"),'cancelled dialog not removed');assert.equal(owned[1],true);assert.equal(calls.some(c=>c.op==='deletePlaylist'),false);
 failDelete=true;await ui(menuOwn);await ui("document.querySelector('.mu-playlist-menu button').click()");await wait(()=>ui("!!document.querySelector('.mu-delete-playlist')"),'failed delete confirmation');await ui("document.querySelector('.mu-delete-playlist [data-confirm]').click()");await wait(()=>ui("document.getElementById('status').textContent.includes('Fixture deletion denied')"),'deletion failure message');assert.equal(owned[1],true);assert.equal(await ui("!!document.querySelector('[data-cloud-id=\"101\"]')"),true);assert.equal(await ui("document.getElementById('status').textContent.includes('Error invoking')"),false);failDelete=false;await ui(menuOwn);await ui("document.querySelector('.mu-playlist-menu button').click()");await wait(()=>ui("!!document.querySelector('.mu-delete-playlist')"),'second confirmation');await ui("document.querySelector('.mu-delete-playlist [data-confirm]').click()");await wait(()=>!owned[1],'delete owned playlist');await wait(()=>ui("!document.querySelector('[data-cloud-id=\"101\"]')"),'deleted sidebar list remains');
 await ui("document.querySelector('[data-cloud-id=\"102\"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:100,clientY:160}))");assert.equal(await ui("document.querySelector('.mu-playlist-menu button').disabled"),true);await ui("document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))");
 await ui('window.NeteaseViews.home()');await wait(()=>ui("!!document.querySelector('.netease-card')"),'home again');await ui("document.querySelector('.netease-card').click()");await wait(()=>ui("document.querySelector('.mu-like-button')?.getAttribute('aria-pressed')==='true'"),'liked before race');holdLike=true;releaseLike=null;await ui("document.querySelector('.mu-like-button').click()");await wait(()=>!!releaseLike,'held mutation');await ui("musicBridge.accountImportCookie('fixture-user-2')");await wait(()=>ui("document.querySelector('[data-cloud-id=\"201\"]')&&document.querySelector('.mu-like-button')?.getAttribute('aria-pressed')==='false'"),'new account likes');holdLike=false;releaseLike();await sleep(100);assert.equal(await ui("document.querySelector('.mu-like-button').getAttribute('aria-pressed')"),'false','old mutation changed new account');
 assert.ok(await ui("document.querySelector('.mu-now-like').getAttribute('aria-pressed')==='false'"),'account switch left the old heart filled');
 const modes=[];for(let i=0;i<5;i++){modes.push(await ui("(()=>{const n=document.querySelector('.mu-mode-icon svg'),b=n.getBoundingClientRect();return {w:b.width,h:b.height,view:n.getAttribute('viewBox'),path:n.innerHTML}})()"));await ui("document.getElementById('mode').click()");}assert.equal(new Set(modes.map(m=>m.w+'x'+m.h)).size,1);assert.equal(new Set(modes.map(m=>m.path)).size,5);assert.ok(modes.every(m=>m.view==='0 0 24 24'));assert.equal(await ui("document.querySelectorAll('[data-view=fm] .mu-nav-icon svg,[data-view=downloads] .mu-nav-icon svg').length"),2);assert.equal(await ui("getComputedStyle(document.querySelector('.panel')).borderTopLeftRadius"),'32px');
 const shot=await panel.webContents.capturePage(),size=shot.getSize(),pixels=shot.toBitmap(),scale=size.width/(await ui('innerWidth')),px=Math.round(5*scale),corners=[[px,px],[size.width-1-px,px],[px,size.height-1-px],[size.width-1-px,size.height-1-px]];assert.ok(corners.every(([x,y])=>pixels[(y*size.width+x)*4+3]===0),'enlarged foreground corners must remain transparent outside the smooth arc');for(const dip of [8,13]){const q=Math.round(dip*scale),points=[[q,q],[size.width-1-q,q],[q,size.height-1-q],[size.width-1-q,size.height-1-q]];assert.ok(points.every(([x,y])=>dip===8?pixels[(y*size.width+x)*4+3]===0:pixels[(y*size.width+x)*4+3]>0),'32 DIP arc must have transparent 8px corners and filled 13px interiors');}
 panel.setBounds({...panel.getBounds(),width:760});await sleep(100);const compact=[];for(let i=0;i<5;i++){compact.push(await ui("(()=>{const b=document.querySelector('.mu-mode-icon svg').getBoundingClientRect();return [b.width,b.height]})()"));await ui("document.getElementById('mode').click()");}assert.equal(new Set(compact.map(x=>x.join('x'))).size,1);panel.setBounds({...panel.getBounds(),width:1670});await sleep(80);
 const glow=await ui("[...document.querySelectorAll('.mu-app-name,.mu-nav-heading,.mu-playlist-heading h2,.row-info strong,.row-info small,#account-entry-label,#elapsed')].map(n=>({text:n.textContent,shadow:getComputedStyle(n).textShadow}))");assert.ok(glow.every(s=>s.shadow!=='none'),JSON.stringify(glow.filter(s=>s.shadow==='none')));
 await ui("document.body.style.setProperty('background','#5b6268','important')");const screenshot=path.join(directory,'player-302-ui.png');fs.writeFileSync(screenshot,(await panel.webContents.capturePage()).toPNG());
 const result={ok:true,checks:['playing heart follows audio across pages, pause, rapid clicks, switched tracks, errors and account changes','authenticated favorites, avatar, focus refresh and independent historical list','opt-in download qualities and retry with playback preferences preserved','rapid desktop lyric toggle and inert player cover','create affordance shares liked-playlist row and sidebar cannot overflow horizontally','existing likes loaded; unlike/relike; failure rollback; one mutation for rapid clicks','subscribed playlist can be removed and readded from hero and sidebar','owned deletion confirms/cancels, protected liked playlist stays','old account mutation cannot repaint new account','no play-next UI or insertion API','five same-size SVG mode symbols, simple sidebar icons, larger corner'],calls:calls.filter(c=>['like','subscribe','deletePlaylist'].includes(c.op)),modes,compact,glow,screenshot,menuStyle,menuPreview,volumePreview};fs.writeFileSync(path.join(directory,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));app.quit();})().catch(e=>{console.error(e.stack);app.exit(1);});
