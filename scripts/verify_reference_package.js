'use strict';
// Actual packaged preload/renderer/backend, isolated writable profile and loopback
// audio transport. Does not read credentials or make cloud-account mutations.
const {connect,pages}=require('./cdp_client');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const port=Number(process.argv[2]||19273),dir=path.resolve(process.argv[3]||'.validation/reference-package');
const exe=path.resolve(process.argv[4]||path.join('dist','win-unpacked',require('../package.json').build.win.executableName+'.exe'));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(fn,label){let last;const deadline=Date.now()+30000;while(Date.now()<deadline){try{const result=await fn();if(result)return result;}catch(e){last=e;}await sleep(100);}throw Error(label+(last?' ('+last.message+')':''));}
const wav=Buffer.alloc(44+44100*2*40);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(44100,24);wav.writeUInt32LE(88200,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
let base,client,restarted;const requests=[],checks=[];
const song={id:99000001,name:'隔离音源验证',ar:[{name:'本机夹具'}],al:{name:'测试'},dt:40000};
const server=http.createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost'),json=data=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};requests.push({path:u.pathname,level:u.searchParams.get('level')});
 if(u.pathname==='/song/url/v1'||u.pathname==='/song/url')return json({code:200,data:[{id:song.id,url:base+'/test.wav',type:'mp3',level:'standard',br:128000,freeTrialInfo:null}]});
 if(u.pathname==='/song/detail')return json({code:200,songs:[song]});
 if(u.pathname==='/lyric/new'||u.pathname==='/lyric')return json({code:200,lrc:{lyric:'[00:00.00]本机在线歌词\n[00:05.00]下一行'},yrc:{lyric:'[0,5000](0,2000,0)本机(2000,3000,0)在线歌词\n[5000,10000](5000,10000,0)下一行'}});
 if(u.pathname==='/test.wav'){
  const m=/bytes=(\d+)-(\d*)/.exec(req.headers.range||''),start=m?Number(m[1]):0,end=m&&m[2]?Math.min(Number(m[2]),wav.length-1):wav.length-1;
  if(start>=wav.length){res.writeHead(416);return res.end();}
  res.writeHead(m?206:200,{'Content-Type':'audio/wav','Accept-Ranges':'bytes','Content-Length':end-start+1,...(m?{'Content-Range':`bytes ${start}-${end}/${wav.length}`}:{})});return res.end(wav.subarray(start,end+1));
 }
 res.writeHead(404);res.end();
});
async function attach(){client=await connect(await wait(async()=>(await pages(port)).find(p=>p.url.endsWith('/panel.html')),'packaged player unavailable'));await wait(()=>client.run('!!window.NeteaseDesktopHost&&!!window.NeteaseViews'),'renderer not ready');return client.run;}
async function quit(run){await run("setTimeout(()=>musicBridge.windowAction('quit'),50);true");client.close();client=null;await wait(async()=>{try{await pages(port);return false;}catch{return true;}},'app did not quit');}
(async()=>{
 fs.mkdirSync(dir,{recursive:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
 let run=await attach();const paths=await run('musicBridge.storagePaths()');
 assert.equal(path.resolve(paths.data).toLowerCase(),dir.toLowerCase(),'refusing to modify a real user profile');assert.equal(path.resolve(paths.cache),path.join(dir,'缓存'));assert.equal(path.resolve(paths.playlists),path.join(dir,'playlists'));
 const info=await run('musicBridge.appInfo()');assert.equal(info.version,require('../package.json').version);const backend=await run('musicBridge.checkPython()');assert.equal(backend.ok,true);assert.match(backend.version,/内置/);checks.push('actual packaged version, isolated paths and embedded backend');
 await run("(()=>{const e=document.createElement('span');e.id='type-sample';e.textContent='青春 ABC123';document.body.append(e);return document.fonts.ready.then(()=>true)})()");
 await client.send('DOM.enable');await client.send('CSS.enable');const dom=await client.send('DOM.getDocument');
 const {nodeId}=await client.send('DOM.querySelector',{nodeId:dom.root.nodeId,selector:'#type-sample'});
 const {fonts}=await client.send('CSS.getPlatformFontsForNode',{nodeId});
 assert.ok(fonts.some(f=>/Consolas-Bold/i.test(f.postScriptName)),'packaged Latin face');
 if(process.env.MUSIC_EXPECT_YUPPY==='1')assert.ok(fonts.some(f=>/Yuppy/i.test(f.postScriptName)),'local CJK font');
 await run("document.getElementById('type-sample').remove()");
 checks.push('actual rendered fonts '+fonts.map(f=>f.postScriptName).join(' / '));
 const pinned="document.getElementById('window-pin').getAttribute('aria-pressed')",pref="document.getElementById('window-on-top').checked";
 await wait(()=>run("!document.getElementById('window-pin').disabled"),'pin control not ready');
 assert.equal(await run(pinned),'true');assert.equal(await run(pref),true);
 await run("document.getElementById('window-pin').click()");
 await wait(()=>run("musicBridge.getSettings().then(s=>s.playerAlwaysOnTop===false)"),'pin did not persist');
 assert.equal(await run(pinned),'false');assert.equal(await run(pref),false);
 const downloads=path.join(dir,'下载');fs.mkdirSync(downloads,{recursive:true});fs.writeFileSync(path.join(downloads,'离线验证.wav'),wav);fs.writeFileSync(path.join(downloads,'离线验证.lrc'),'[00:00.00]离线歌词第一行\n[00:05.00]离线歌词第二行');
 await run(`musicBridge.getSettings().then(s=>musicBridge.saveSettings({...s,downloadDir:${JSON.stringify(downloads)},apiBases:[${JSON.stringify(base)}],desktopLyricsEnabled:false,disclaimerAcceptedVersion:1}))`);
 await run("document.getElementById('welcome').close();document.getElementById('settings-button').click()");await wait(()=>run("!document.getElementById('settings-view').hidden"),'settings refresh missing');await run("document.getElementById('home-button').click();window.NeteaseViews.downloads()");await wait(()=>run("document.querySelector('.mu-downloads-page .row-play')"),'downloaded audio missing');
 assert.equal((await run('musicBridge.accountStatus()')).loggedIn,false);await run("[...document.querySelectorAll('.mu-downloads-page .row-play')].find(n=>n.textContent.includes('离线验证')).click()");await wait(()=>run("document.getElementById('music-audio').src.startsWith('file:')&&!document.getElementById('music-audio').paused"),'guest local playback failed');await wait(()=>run("document.getElementById('lyric-line').textContent.includes('离线歌词')"),'local LRC unavailable');checks.push('unauthenticated downloaded-file playback with sidecar lyrics');
 const layout=await run("(()=>({title:document.querySelector('.mu-app-title').textContent,obsolete:document.querySelectorAll('.mu-source-label,.mu-sidebar-actions,.mu-theme-choices').length,modes:[...document.querySelectorAll('.mu-search-modes button')].map(b=>b.textContent),tint:getComputedStyle(document.querySelector('.panel')).backgroundColor,seek:document.getElementById('seek').getBoundingClientRect().width,width:innerWidth}))()");assert.equal(layout.title,'青春沿岸の音乐播放器');assert.equal(layout.obsolete,0);assert.deepEqual(layout.modes,['歌曲','歌单']);assert.equal(Number(layout.tint.match(/[\d.]+/g).at(-1)),.79,'the default glass depth should be 79%');assert.ok(layout.seek<layout.width*.4);checks.push('compact shell, dark glass, compact seek and removed tool/theme/source rows');
 const caption=await run("(()=>{const s=getComputedStyle(document.querySelector('.row-info small'));return {color:s.color,font:s.fontFamily,shadow:s.textShadow,opacity:s.opacity,size:parseFloat(s.fontSize)}})()");assert.equal(caption.color,'rgb(195, 196, 212)');assert.ok(caption.font.includes('Player Latin'));assert.ok(caption.shadow.includes('2px'));assert.equal(caption.opacity,'1');assert.ok(caption.size>=12);checks.push('secondary metadata, shared UI font and readable minimum size');
 await run("document.querySelector('.mu-footer-lyrics').click()");await wait(()=>run('musicBridge.floatingLyricsStatus().then(s=>s.open)'),'lyric window missing');await run("document.querySelector('.mu-footer-lyrics').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}))");await wait(()=>run("musicBridge.floatingLyricsStatus().then(s=>s.locked&&!document.querySelector('.mu-lyric-lock').hidden)"),'native lyric lock and badge disagree');await run("document.querySelector('.mu-footer-lyrics').click()");await wait(()=>run('musicBridge.floatingLyricsStatus().then(s=>!s.open)'),'lyric window did not close');checks.push('desktop lyric left-toggle and native right-lock badge');
 assert.ok(await run("document.querySelector('.mu-now-like')?.disabled&&!document.querySelector('.mu-now-like').dataset.likeId"),'unidentified local audio must not be liked');
 const modes=[];for(let i=0;i<5;i++){modes.push(await run('window.NeteaseDesktopHost.state().mode'));await run("document.getElementById('mode').click()");}assert.equal(new Set(modes).size,5);checks.push('all five playback modes');
 // The loopback fixture serves a 40s WAV. Pretend its catalogue entry says 159s.
 await run("window.NeteaseDesktopHost.setQuality('exhigh')");
 await run("window.playedFixture=false;document.getElementById('music-audio').addEventListener('playing',()=>window.playedFixture=true,{once:true});true");
 const incomplete={...song,duration_seconds:159};
 await run('window.NeteaseDesktopHost.play(['+JSON.stringify(incomplete)+'])');
 assert.equal(await run("window.playedFixture"),false);
 assert.ok(await run("document.getElementById('music-audio').paused&&window.NeteaseDesktopHost.state().error.includes('片段')"));
 checks.push('truncated stream blocked before playback');
 await run("window.NeteaseDesktopHost.setQuality('exhigh')");await run(`window.NeteaseDesktopHost.play([${JSON.stringify(song)}])`);await wait(()=>run("document.getElementById('music-audio').src.startsWith('music-preview:')&&!document.getElementById('music-audio').paused"),'online transport failed');assert.ok(requests.some(r=>r.path==='/song/url/v1'&&r.level==='exhigh'));assert.equal(await run('window.NeteaseDesktopHost.getQuality().actual'),'lossless');assert.equal(await run('window.NeteaseDesktopHost.getQuality().verified'),true);assert.equal(await run('window.NeteaseDesktopHost.getQuality().format'),'wav');assert.equal(await run("document.querySelector('.mu-footer-quality').textContent"),'无损');
 await run("document.getElementById('music-audio').pause();document.getElementById('music-audio').currentTime=7;window.NeteaseDesktopHost.setQuality('higher')");await wait(()=>run("document.getElementById('music-audio').paused&&document.getElementById('music-audio').currentTime>=6.8&&window.NeteaseDesktopHost.getQuality().requested==='higher'"),'quality switch lost pause/position');assert.ok(requests.some(r=>r.path==='/song/url/v1'&&r.level==='higher'));checks.push('quality reaches audio API, honest fallback and preserved seek/pause');
 assert.ok(await run("document.querySelector('.player .mu-now-like')?.dataset.likeId==='99000001'&&!document.querySelector('.mu-now-like').disabled"),'paused online track must show its heart');
 await run("document.querySelector('.mu-now-like').click()");
 await wait(()=>run("document.querySelector('.mu-now-like').getAttribute('aria-pressed')==='true'"),'guest local heart');
 assert.ok(await run("musicBridge.localLikes().then(rows=>rows.some(t=>t.id==='99000001'))"));
 assert.equal((await run('musicBridge.accountStatus()')).loggedIn,false);
 await run("document.getElementById('home-button').click()");
 checks.push('playing heart is bound to online ID, guest saves locally, no-ID local song is disabled');
 await run("document.getElementById('cover').click();document.querySelector('.track-copy').click()");
 assert.ok(await run("!document.querySelector('#open-fullscreen,#choose-background')&&typeof musicBridge.openFullscreen==='undefined'"));
 assert.ok(!(await pages(port)).some(p=>p.url.endsWith('/fullscreen.html')));
 assert.ok(await run("document.getElementById('music-audio').paused&&Math.abs(document.getElementById('music-audio').currentTime-7)<.3"));
 checks.push('cover is informational, keeps original player and audio position');
 await run("document.getElementById('music-audio').currentTime=.8;document.querySelector('.mu-footer-lyrics').click()");
 const overlay=await connect(await wait(async()=>(await pages(port)).find(p=>p.url.endsWith('/floating-lyrics.html')),'packaged desktop lyrics missing'));
 try{
  const view=overlay.run;
  await wait(()=>view("document.querySelector('#lyric .is-singing')?.textContent==='本机'"),'YRC current word');
  assert.equal(await view("document.getElementById('lyric').textContent"),'本机在线歌词');
  assert.ok(await view("(()=>{const a=document.querySelector('#lyric .is-singing'),b=document.querySelector('#lyric .timed-word:not(.is-singing)');return +getComputedStyle(a).opacity>+getComputedStyle(b).opacity&&+getComputedStyle(b).opacity>0})()"));
  for(const [time,text]of [[3,'在线歌词'],[7,'下一行'],[1,'本机']]){
   await run("document.getElementById('music-audio').currentTime="+time);
   await wait(async()=>await view("document.querySelector('#lyric .is-singing')?.textContent")===text,'seek did not update desktop word '+text);
  }
  assert.equal(await run("document.getElementById('music-audio').paused"),true);
  // Hidden transparent windows need not produce a compositor screenshot.
  // Read the actual line bounds here. Pixel checks use Electron's capturePage.
  const bounds=await view("(()=>{const el=document.getElementById('lyric'),r=el.getBoundingClientRect();return {height:r.height,width:r.width,scroll:el.scrollWidth,visible:!el.hidden,font:getComputedStyle(el).fontFamily}})()");
  assert.ok(bounds.visible&&bounds.width>0&&bounds.height>0&&bounds.scroll<=bounds.width+1);
  assert.match(bounds.font,/Player Latin/);
  checks.push('whole YRC sentence and active word, pause, forward and backward seek');
  const modelFixture=path.resolve('.validation/alignment-chinese.wav');
  if(fs.existsSync(modelFixture)){
   fs.copyFileSync(modelFixture,path.join(downloads,'离线模型.wav'));fs.writeFileSync(path.join(downloads,'离线模型.lrc'),'[00:00.00]让音乐陪伴每一天。今天也是美好的一天。');
   await run("window.NeteaseViews.downloads()");await wait(()=>run("[...document.querySelectorAll('.mu-downloads-page .row-play')].some(n=>n.textContent.includes('离线模型'))"),'fixture missing');
   await run("[...document.querySelectorAll('.mu-downloads-page .row-play')].find(n=>n.textContent.includes('离线模型')).click()");
   await wait(()=>run("!window.NeteaseDesktopHost.state().busy&&document.getElementById('lyric-line').textContent.includes('让音乐')"),'packaged model local LRC');
   await run("document.getElementById('music-audio').pause();document.getElementById('music-audio').currentTime=.8");
   await wait(()=>view("document.querySelectorAll('#lyric .timed-word').length>=12&&document.querySelector('#lyric .is-singing')?.textContent==='乐'"),'offline model failed to align this recording');
   assert.equal(await view("document.getElementById('lyric').textContent"),'让音乐陪伴每一天。今天也是美好的一天。');
   checks.push('packaged offline CPU model supplied word timings for local LRC');
  }
 }finally{overlay.close();}
 await run("document.querySelector('.mu-footer-lyrics').click()");
 await wait(()=>run("musicBridge.floatingLyricsStatus().then(s=>!s.open)"),'desktop lyrics still open');
 await run('musicBridge.lockFloatingLyrics(true)');
 await run('window.NeteaseViews.downloads()');await wait(()=>run("document.querySelector('.mu-downloads-page .row-play')"),'downloads missing after online playback');await run("[...document.querySelectorAll('.mu-downloads-page .row-play')].find(n=>n.textContent.includes('离线验证')).click()");await wait(()=>run("document.getElementById('music-audio').src.startsWith('file:')&&!document.getElementById('music-audio').paused"),'local playback after stream failed');
 await run("window.NeteaseDesktopHost.setQuality('lossless');document.getElementById('music-audio').volume=.37;document.getElementById('music-audio').currentTime=3;while(window.NeteaseDesktopHost.state().mode!=='reverse')document.getElementById('mode').click();document.getElementById('music-audio').pause()");
 await wait(()=>{const s=JSON.parse(fs.readFileSync(path.join(dir,'playback-session.json'),'utf8'));return s.mode==='reverse'&&s.volume===.37&&s.file==='离线验证.wav'&&s.time>=2.8;},'persistent playback settings not saved');
 await run("(()=>{const slider=document.querySelector('#glass-depth');slider.value=73;slider.dispatchEvent(new Event('input'));slider.dispatchEvent(new Event('change'));})()");
 await wait(()=>run("musicBridge.getSettings().then(s=>s.glassDepth===73)"),'glass setting not saved');
 fs.writeFileSync(path.join(paths.playlists,'cache-test-sentinel.json'),'{"keep":true}');await quit(run);
 // All recursive deletion is restricted to the explicitly verified fixture root.
 const cache=path.resolve(paths.cache),relative=path.relative(dir,cache);assert.ok(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative)&&path.basename(cache)==='缓存');fs.rmSync(cache,{recursive:true,force:true,maxRetries:30,retryDelay:100});
 const env={...process.env,MUSIC_DOWNLOADER_TEST_USER_DATA:dir,MUSIC_DOWNLOADER_TEST_DISABLE_ORIGINAL:'1'};delete env.ELECTRON_RUN_AS_NODE;
 // An ignored stdout/stderr pair can crash the native bridge on Windows exit.
 // Drain pipes so the child has valid output handles without collecting logs.
 restarted=spawn(exe,[`--remote-debugging-port=${port}`,'--show','--mute-audio'],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});
 restarted.stdout?.resume();
 restarted.stderr?.resume();
 const restartExit=new Promise(resolve=>{
  restarted.once('error',error=>resolve({error:error.message}));
  restarted.once('close',(code,signal)=>resolve({code,signal}));
 });
 run=await attach();
 await wait(()=>run("document.getElementById('glass-value').textContent==='73%'&&document.querySelector('.panel').style.getPropertyValue('--glass-depth')==='73%'"),'glass depth not restored after app restart');
 checks.push('custom glass depth restored after restart');
 await wait(()=>run("musicBridge.localLikes().then(rows=>rows.some(t=>t.id==='99000001'))"),'local heart lost after clearing cache and restarting');
 await wait(()=>run("window.NeteaseDesktopHost.lyricsState().locked && !document.querySelector('.mu-lyric-lock').hidden"),'lyric lock not restored');
 checks.push('local favorite and lyric lock survived cache cleanup and full restart');
 assert.equal(await run(pinned),'false');assert.equal(await run(pref),false);
 await run("document.getElementById('window-on-top').click()");
 await wait(()=>run("musicBridge.getSettings().then(s=>s.playerAlwaysOnTop===true)"),'settings did not re-enable pin');
 assert.equal(await run(pinned),'true');assert.equal(await run(pref),true);
 checks.push('default pin, unpin via title bar, persist across restart and re-pin via preferences');
 await wait(()=>run("window.NeteaseDesktopHost.state().track?.file==='离线验证.wav'&&document.getElementById('music-audio').paused"),'local paused session not restored');assert.equal(await run('window.NeteaseDesktopHost.state().mode'),'reverse');assert.equal(await run('window.NeteaseDesktopHost.state().volume'),.37);assert.equal(await run('window.NeteaseDesktopHost.getQuality().requested'),'lossless');assert.ok(fs.existsSync(cache));assert.ok(fs.existsSync(path.join(paths.playlists,'cache-test-sentinel.json')));assert.ok(fs.existsSync(path.join(downloads,'离线验证.wav')));
 await run('window.NeteaseViews.downloads()');await wait(()=>run("document.querySelector('.mu-downloads-page .row-play')"),'downloads after cache deletion missing');await run("[...document.querySelectorAll('.mu-downloads-page .row-play')].find(n=>n.textContent.includes('离线验证')).click()");await wait(()=>run("!document.getElementById('music-audio').paused"),'playback after cache deletion failed');checks.push('cache deletion/restart preserves downloads, playlists, volume, mode and quality');
 await quit(run);
 // A closed debugging endpoint does not prove that native teardown succeeded.
 let exitTimer;
 const exit=await Promise.race([restartExit,new Promise(resolve=>{
  exitTimer=setTimeout(()=>resolve({error:'timeout waiting for process exit'}),15000);
 })]);
 clearTimeout(exitTimer);
 assert.deepEqual(exit,{code:0,signal:null},'restarted player must exit cleanly');
 checks.push('restarted player exited normally with code 0');
 const result={ok:true,version:info.version,checks,layout};fs.writeFileSync(path.join(dir,'packaged-result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
})().catch(error=>{console.error(error.stack);console.error(JSON.stringify({requests}));process.exitCode=1;}).finally(async()=>{if(client){await client.run("setTimeout(()=>musicBridge.windowAction('quit'),50);true").catch(()=>{});client.close();}if(restarted&&restarted.exitCode===null&&restarted.signalCode===null&&!restarted.killed)restarted.kill();server.close();});
