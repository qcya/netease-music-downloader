'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, protocol, Menu, net, Tray, screen, Notification, safeStorage, session, nativeTheme } = require('electron');
const fs = require('node:fs');
const {createOnlineMedia}=require('./online_media');
const {createMuoniumApiClient}=require('./muonium_api_client');
const {createNeteaseService}=require('./netease_service');
const {createOriginalAccountApi}=require('./original_account_api');
const {createStartupSettings}=require('./startup_settings');
const {createNeteaseApiClient}=require('./netease_api_client');
const {createNeteaseAccount}=require('./netease_account');
const {createOfficialLoginWindow}=require('./official_login_window');
const {effectiveMusicApis}=require('./music_providers');
app.commandLine?.appendSwitch('disable-http-cache');
// Chromium 138's enlarged transparent HWND surface can leave square glass
// outside the rounded compositor frame, or lose the foreground surface.
// Keep the normal HWND extent; the renderer/Composition own one shared alpha edge.
app.commandLine?.appendSwitch('disable-features','EnableTransparentHwndEnlargement');
const path = require('node:path');
// Preserve existing playlists/settings across the product rename.
const portableStorage=require('./portable_storage').bootstrapPortableStorage({app,devRoot:__dirname});
// Packaged integration tests must never cover the user's other applications.
// Enable only with an isolated test profile; normal/player profiles ignore it.
if(portableStorage.testMode&&process.env.MUSIC_DOWNLOADER_TEST_HIDE_WINDOWS==='1'){
  for(const method of ['show','showInactive','focus'])BrowserWindow.prototype[method]=function(){};
}
const {normalizeQuality}=require('./source_availability');
const playbackSession=require('./playback_session').createPlaybackSessionStore({getFile:()=>portableStorage.persistentFile('playback-session.json')});
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { Readable } = require('node:stream');
const { createDownloadQueue } = require('./download_queue.js');
const { createFloatingLyricsController } = require('./floating_window.js');
const { createPlaylistStore } = require('./local_playlist.js');
const {createCategoryStore}=require('./playlist_categories.js');
const { importMusic } = require('./local_import.js');
const {createDesktopOverlay}=require('./desktop_overlay');
const {wireMainWindow}=require('./app_lifecycle.js');
const {normalizePosition}=require('./lyric_position.js');
const {createFirstPositionPolicy}=require('./lyric_first_position.js');
const {normalizeLyrics,DEFAULT_LYRICS}=require('./lyric_preferences.js');
const {embeddedBackend}=require('./backend_runtime.js');
const {createLogger}=require('./app_logger.js');
const {readJSON,writeJSONAtomic}=require('./durable_json.js');
const {createLibraryRoots}=require('./library_roots.js');
const {createTasteDiscoveryService}=require('./taste_discovery.js');

// 开发版使用独立的 Windows 任务栏分组，避免复用旧版 EXE 的固定图标。
const APPLICATION_ID = app.isPackaged ? 'top.qcya.netease.music.desktop' : 'top.qcya.netease.music.desktop.dev';
const AUDIO_EXTS = new Set(['.mp3','.flac','.m4a','.ogg','.wav','.aac']);
const BACKGROUND_EXTS=new Set(['.mp4','.webm','.png','.jpg','.jpeg','.webp']);
let win, tray, stopRightShift;
let exiting=false;
let idleReleaseTimer=null;
let lastOverlayState;
function updateIdlePower(force=false){
  clearTimeout(idleReleaseTimer);idleReleaseTimer=null;
  if(exiting)return;
  const visible=topPanel.isVisible();
  if(win&&!win.isDestroyed()){
    const key=Number(visible)*2+Number(previewPlaying);
    if(force||lastOverlayState?.contents!==win.webContents||lastOverlayState.key!==key){
      lastOverlayState={contents:win.webContents,key};
      win.webContents.setBackgroundThrottling?.(!(visible||previewPlaying));
      win.webContents.send('overlay:visibility',{visible,playing:previewPlaying});
    }
  }
  if(visible||previewPlaying)return;
  idleReleaseTimer=setTimeout(()=>{
    idleReleaseTimer=null;
    if(topPanel.isVisible()||previewPlaying||activeCliProcesses||downloadQueue.snapshot().active||downloadQueue.snapshot().waiting)return;
    muoniumApi?.suspend();neteaseApiClient?.suspend();floatingLyrics.close();
  },30000);idleReleaseTimer.unref?.();
}
const activeBackendChildren=new Set();
const downloadHistory=new Map();
let historyFlushTimer=null;
let activeCliProcesses = 0;
const favoriteRequests = new Map();
const previewRequests = new Map();
const downloadQueue = createDownloadQueue({limit:3, onState:task => {
  const old=downloadHistory.get(task.key)||{};
  const named={...old,...task,name:task.name||old.name||'',artists:task.artists||old.artists||'',time:Date.now()};
  downloadHistory.set(task.key,named);
  if(downloadHistory.size>500)downloadHistory.delete(downloadHistory.keys().next().value);
  if(win && !win.isDestroyed()) win.webContents.send('download:task',named);
  if(historyFlushTimer)clearTimeout(historyFlushTimer);
  historyFlushTimer=setTimeout(()=>{try{writeJSONAtomic(historyFile(),[...downloadHistory.values()].slice(-300))}catch(e){console.warn('历史保存失败',e.message)}},500);
}});
let cachedPython = null;
let previewPlaying = false;
const grantedMedia = new Map();
const remotePreview = new Map();
const previewSourceCache=new Map();
const previewSourcePending=new Map();
const lyricsPending=new Map();
let neteaseAccount=null,neteaseApiClient=null,officialLogin=null,accountRevision=0,muoniumApi=null,neteaseService=null;
const onlineMedia=createOnlineMedia({getRichLyrics:async id=>{if(config().apiBases.length||process.env.MUSIC_DOWNLOADER_TEST_DISABLE_ORIGINAL==='1')return null;return (await muoniumApi.invoke('lyricNew',[Number(id)])).body;},getBases:()=>effectiveMusicApis(config().apiBases),fetchImpl:(url,options)=>net.fetch(url,options),metingFetchImpl:(url,options)=>globalThis.fetch(url,options),getAuthState:()=>({enabled:!!neteaseAccount?.status().loggedIn,revision:accountRevision}),authLookup:(id,level)=>neteaseAccount.songUrl(id,level)});
let playbackResolveVersion=0;
const lyricAlignment=require('./lyric_alignment').createLyricAlignment({getCacheDir:()=>portableStorage.cache,getRuntimeDir:()=>resources('backend','lyric-aligner'),resolveAudio:async(source,signal)=>{
 if(source?.localFile)return availableLocalTrack(source.localFile);
 const [id]=songIds([source?.id]);if(onlineMedia.currentID()!==id)throw Error('歌曲已切换，请重新打开歌词');
 const url=onlineMedia.currentURL();if(!url)throw Error('音源暂时不可用');
 const response=await onlineMedia.handle(new Request(url,{signal}));if(!response.ok||!response.body)throw Error('无法读取当前歌曲以分析歌词');
 const directory=path.join(portableStorage.cache,'lyric-timing');fs.mkdirSync(directory,{recursive:true});const file=path.join(directory,'audio-'+randomUUID()+'.tmp');
 const reader=response.body.getReader();let size=0,complete=false;const handle=await fs.promises.open(file,'w');
 try{while(true){if(signal.aborted)throw Error('已取消歌词分析');const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>192*1024*1024)throw Error('歌曲过大，暂不分析逐字歌词');await handle.writeFile(part.value);}complete=true;return {path:file,temporary:true};}
 finally{await handle.close();await reader.cancel().catch(()=>{});if(!complete)try{fs.unlinkSync(file);}catch{}}
},onProgress:message=>{if(win&&!win.isDestroyed())win.webContents.send('lyrics:alignment-progress',message);}});
if (protocol?.registerSchemesAsPrivileged) {
  protocol.registerSchemesAsPrivileged([{scheme:'music-media', privileges:{standard:true, secure:true, stream:true, supportFetchAPI:true}},{scheme:'music-preview',privileges:{standard:true,secure:true,stream:true,supportFetchAPI:true}}]);
}

function resources(...p) {
  return app.isPackaged ? path.join(process.resourcesPath, ...p) : path.join(__dirname, ...p);
}
function backendFile() { return resources('skill', 'scripts', 'music_skill.py'); }
function appIcon() { return app.isPackaged ? path.join(process.resourcesPath, 'app.ico') : path.join(__dirname, 'assets', 'app.ico'); }
function configFile() { return portableStorage.persistentFile('settings.json'); }
function getDefaultDir() { return portableStorage.downloadsDir(); }
function cacheDir() { return portableStorage.audioDir(); }
function lyricDir() { return portableStorage.lyricDir(); }
function manifestFile() { return path.join(cacheDir(), 'manifest.json'); }
function favoritesFile() { return portableStorage.playlistFile('favorites.json'); }
function playlistsFile(){return portableStorage.playlistFile('my-playlists.json')}
function playlistCategoriesFile(){return portableStorage.playlistFile('playlist-categories.json')}
function favoritesDir() { return config().favoritesDir; }
function historyFile(){return portableStorage.playlistFile('download-history.json');}
function cacheMaintenanceFile() { return portableStorage.cacheFile('cache-maintenance.json'); }
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
function weeklyCacheCleanup(now=Date.now()) {
  const data = readJSON(cacheMaintenanceFile(), null);
  const previous = Number(data?.lastClear || 0);
  if (previous && now >= previous && now - previous < WEEK_MS) return false;
  // 永不触碰已下载文件、收藏目录和收藏索引。
  fs.rmSync(cacheDir(),{recursive:true,force:true});
  fs.rmSync(lyricDir(),{recursive:true,force:true});
  grantedMedia.clear();
  writeJSONAtomic(cacheMaintenanceFile(),{lastClear:now});
  return true;
}
function readFavorites() {
  const rows = readJSON(favoritesFile(), {});
  return rows && typeof rows==='object' && !Array.isArray(rows) ? rows : {};
}
function validFavorite(row, id) {
  if (!row || !validId(id) || typeof row.audioPath !== 'string') return null;
  const full = path.resolve(row.audioPath);
  // 独立保存收藏路径；旧收藏在用户切换下载目录后也依然有效。
  if (!path.isAbsolute(row.audioPath) || !AUDIO_EXTS.has(path.extname(full).toLowerCase()) || !fs.existsSync(full)) return null;
  const lyric=typeof row.lyricPath==='string' && path.resolve(row.lyricPath)===lrcSidecar(full) ? row.lyricPath : '';
  return {...row,id,audioPath:full,lyricExists:!!(lyric&&fs.existsSync(lyric))};
}
function listFavorites() {return Object.entries(readFavorites()).map(([id,r])=>validFavorite(r,id)).filter(Boolean).sort((a,b)=>(b.addedAt||0)-(a.addedAt||0));}
function lrcSidecar(audioPath) {return path.join(path.dirname(audioPath),path.parse(audioPath).name+'.lrc');}
async function saveFavoriteLyrics(id, audioPath) {
  const text = await fetchLyrics(id, true);
  if (!text.found || !text.lrc?.trim()) return {lyricsAvailable:false,diagnostic:text.diagnostic || []};
  const sidecar=lrcSidecar(audioPath);
  fs.writeFileSync(sidecar,text.lrc, 'utf8');
  return {lyricsAvailable:true,lyricPath:sidecar};
}
async function addFavoriteImpl(track) {
  if (!track || !validId(track.id)) throw new Error('歌曲信息无效');
  const sid=String(track.id);
  const known=validFavorite(readFavorites()[sid],sid);
  if(known) return known;
  const dir=favoritesDir();
  fs.mkdirSync(dir,{recursive:true});
  const result=await downloadTrack(sid, dir, 'lossless', 'favorite');
  const row=result;
  if(!row?.ok || typeof row.path!=='string')throw new Error(row?.error || '该歌曲无法获得真实无损音频');
  const full=path.resolve(row.path);
  if(!inDirectory(dir,full)||!fs.existsSync(full)||!['.flac','.wav'].includes(path.extname(full).toLowerCase()))throw new Error('接口没有返回真实无损音频，已停止收藏');
  const saved={id:sid,name:String(track.name||row.song?.name||'未知歌曲'),artists:String(track.artists||row.song?.artists||''),
               album:String(track.album||''),audioPath:full,addedAt:Date.now(),lyricsAvailable:false};
  try{Object.assign(saved,await saveFavoriteLyrics(sid,full));}
  catch(e){saved.lyricError=String(e.message || e);}
  const index=readFavorites();index[sid]=saved;writeJSONAtomic(favoritesFile(),index);
  return {...saved,lyricExists:!!saved.lyricPath};
}
function addFavorite(track) {
  if (!track || !validId(track.id)) return Promise.reject(new Error('歌曲信息无效'));
  const id=String(track.id);
  if (favoriteRequests.has(id)) return favoriteRequests.get(id);
  const promise=addFavoriteImpl(track).finally(()=>favoriteRequests.delete(id));
  favoriteRequests.set(id,promise);
  return promise;
}

async function refreshFavoriteLyrics(id) {
  const rows=readFavorites();const found=validFavorite(rows[id],id);
  if(!found)throw new Error('未找到收藏中的歌曲');
  const updated=await saveFavoriteLyrics(id,found.audioPath);
  rows[id]={...rows[id],...updated};
  writeJSONAtomic(favoritesFile(),rows);
  return validFavorite(rows[id],id);
}

function validId(id) { return /^\d{1,20}$/.test(String(id || '')); }
function inDirectory(directory, file) {
  const root = path.resolve(directory) + path.sep;
  const full = path.resolve(file);
  return full.startsWith(root);
}
/** A single playlist shares the download directory; [歌单] is a real filename prefix.
 * Legacy multiple-playlist JSON is merged without deleting files. */
const libraryRoots=createLibraryRoots({getFile:()=>portableStorage.playlistFile('library-roots.json'),getCurrent:()=>config().downloadDir,normalize:portableStorage.normalizeLibraryRoots});
const localPlaylist=createPlaylistStore({
  getDir:()=>config().downloadDir,
  getDirs:()=>libraryRoots.list(),
  getIndexFile:()=>playlistsFile(),
  readJSON,writeJSONAtomic
});
function availableLocalTrack(name){return localPlaylist.localFile(name)}
const categoryStore=createCategoryStore({getFile:playlistCategoriesFile,
  getTracks:()=>localPlaylist.list()[0].tracks,readJSON,writeJSONAtomic});
const userPlaylists=require('./user_playlists').createUserPlaylists({getFile:()=>portableStorage.playlistFile('user-playlists.json'),getFiles:()=>libraryRoots.files(),getLegacyCategories:()=>readJSON(playlistCategoriesFile(),{}),getLegacyPlaylists:()=>readJSON(playlistsFile(),[])});
function readPlaylists(){return localPlaylist.list()}
const discovery=createTasteDiscoveryService({
  getFile:()=>portableStorage.cacheFile('discovery-cache.json'),
  getBases:()=>config().apiBases,
  fetchJSON:async(url,options)=>{
    const response=await (net?.fetch?net.fetch(url,options):fetch(url,options));
    if(!response.ok)throw new Error('推荐接口暂不可用');
    if(Number(response.headers.get('content-length'))>3000000)throw new Error('推荐接口响应过大');
    const body=await response.text();if(body.length>3000000)throw new Error('推荐接口响应过大');
    return JSON.parse(body);
  }
});
function assertMainSender(event){
  // Real Electron IPC always supplies an event; omitted only in direct unit tests.
  if(!event)return;
  if(!win||event.sender!==win.webContents||event.senderFrame&&win.webContents.mainFrame&&event.senderFrame!==win.webContents.mainFrame)throw new Error('此操作仅允许主窗口调用');
}
function changeLocalPlaylist(id,name,add){
  return add?localPlaylist.add(id,name):localPlaylist.remove(id,name);
}
function cachedManifest() {
  const rows = readJSON(manifestFile(), {});
  return rows && typeof rows === 'object' && !Array.isArray(rows) ? rows : {};
}
function cacheItem(id) {
  if (!validId(id)) return null;
  const row = cachedManifest()[id];
  if (!row || typeof row.file !== 'string' || path.basename(row.file) !== row.file || !AUDIO_EXTS.has(path.extname(row.file).toLowerCase())) return null;
  const full = path.join(cacheDir(), row.file);
  if (!inDirectory(cacheDir(), full) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  return {...row, full};
}
function grantMedia(file) {
  if (!fs.existsSync(file) || ![...AUDIO_EXTS,...BACKGROUND_EXTS].includes(path.extname(file).toLowerCase())) throw new Error('不是允许的本地媒体文件');
  const token = randomUUID();
  grantedMedia.set(token, file);
  if (grantedMedia.size > 150) grantedMedia.delete(grantedMedia.keys().next().value);
  return `music-media://audio/${token}`;
}
/** Direct local file loading is required for reliable native audio seeking in Electron.
 * The custom protocol.handle Response path can report a song duration but expose zero seekable ranges. */
function localAudioUrl(file) {
  const full=path.resolve(file);
  if(!AUDIO_EXTS.has(path.extname(full).toLowerCase())||!fs.statSync(full).isFile())throw new Error('本地音频不存在或格式不允许');
  return pathToFileURL(full).href;
}
function mimeAudio(file) {
  return ({'.mp3':'audio/mpeg','.flac':'audio/flac','.wav':'audio/wav','.m4a':'audio/mp4','.ogg':'audio/ogg','.aac':'audio/aac','.mp4':'video/mp4','.webm':'video/webm','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp'})[path.extname(file).toLowerCase()] || 'application/octet-stream';
}
async function mediaResponse(request) {
  const parsed = new URL(request.url);
  const token = parsed.hostname === 'audio' ? parsed.pathname.slice(1) : '';
  const file = grantedMedia.get(token);
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return new Response('Not found', {status:404});
  const size = fs.statSync(file).size;
  const value = request.headers.get('range');
  let start = 0, end = size - 1, status = 200;
  if (value) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(value);
    if (!match || (!match[1] && !match[2])) return new Response(null,{status:416,headers:{'Content-Range':`bytes */${size}`}});
    if (!match[1]) {
      const suffix = Number(match[2]);
      if (!Number.isSafeInteger(suffix) || suffix <= 0) return new Response(null,{status:416,headers:{'Content-Range':`bytes */${size}`}});
      start = Math.max(0, size-suffix);
    } else {
      start = Number(match[1]);
      if (match[2]) end = Math.min(size-1, Number(match[2]));
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) {
      return new Response(null, {status:416,headers:{'Content-Range':`bytes */${size}`}});
    }
    status = 206;
  }
  const headers = {'Content-Type':mimeAudio(file),'Accept-Ranges':'bytes','Content-Length':String(end-start+1),'Cache-Control':'no-store'};
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  return new Response(Readable.toWeb(fs.createReadStream(file,{start,end})),{status,headers});
}
function cachedToDownloads(id, targetDir, quality) {
  const item = cacheItem(id);
  if (!item || item.purpose === 'preview') return null;
  const ext = path.extname(item.file).toLowerCase();
  if (quality === 'lossless' && ext !== '.flac') return null;
  if (quality === 'mp3' && ext !== '.mp3') return null;
  const clean = value => String(value || '未知歌曲').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/g, '').slice(0, 120);
  const base = clean(`${item.name} - ${item.artists || '未知歌手'}`);
  const target = path.join(targetDir,`${base} [${id}]${ext}`);
  const state = fs.existsSync(target) ? 'skipped_exists' : 'copied_from_cache';
  if (state !== 'skipped_exists') fs.copyFileSync(item.full,target,fs.constants.COPYFILE_EXCL);
  return {ok:true,status:state,path:target,format:ext.slice(1),song:{id,name:item.name,artists:item.artists}};
}

function statsCache() {
  let count=0,bytes=0;
  try {for(const file of fs.readdirSync(cacheDir(),{withFileTypes:true})) {
    if(file.isFile() && AUDIO_EXTS.has(path.extname(file.name).toLowerCase())) {count++;bytes+=fs.statSync(path.join(cacheDir(),file.name)).size;}
  }} catch {}
  return {count,bytes,cacheDir:cacheDir()};
}
function pruneCache(limitMB=1024, excludeId=null) {
  const rows = cachedManifest();
  const candidates = [];
  for (const [id, entry] of Object.entries(rows)) {
    const item = cacheItem(id);
    if (item && id !== excludeId) candidates.push({id,entry, size:fs.statSync(item.full).size,full:item.full});
    if (!item) delete rows[id];
  }
  let bytes = statsCache().bytes;
  const max = limitMB*1024*1024;
  candidates.sort((a,b)=>(a.entry.accessed || 0)-(b.entry.accessed || 0));
  for(const entry of candidates){
    if(bytes<=max) break;
    fs.rmSync(entry.full,{force:true});bytes-=entry.size;delete rows[entry.id];
  }
  writeJSONAtomic(manifestFile(), rows);
}


function config() {
  const defaultSettings = { downloadDir: getDefaultDir(), favoritesDir:path.join(getDefaultDir(),'收藏'), setupCompleted:false, disclaimerAcceptedVersion:0,desktopLyricsEnabled:true,miniPlayerEnabled:false,floatingLyricsPosition:null,playerBackgroundPath:'', quality: 'best', playbackQuality:'standard', playerTheme:'dark', glassDepth:79, apiBases: [], cacheLimitMB: 1024, parallelDownloads: 3, floatingLyrics:normalizeLyrics() };
  try {
    const stored = portableStorage.normalizeSettings(JSON.parse(fs.readFileSync(configFile(), 'utf8')));
    if (stored && typeof stored === 'object') {
      const dir = (typeof stored.downloadDir === 'string' && stored.downloadDir.trim()) ? stored.downloadDir : defaultSettings.downloadDir;
      const quality = ['best','mp3','lossless'].includes(stored.quality)?stored.quality:'best';
      const bases = Array.isArray(stored.apiBases) ? stored.apiBases.filter(x => typeof x === 'string') : [];
      const cacheLimitMB = [512,1024,2048,5120].includes(stored.cacheLimitMB) ? stored.cacheLimitMB : 1024;
      const parallelDownloads = [1,2,3,4,6].includes(stored.parallelDownloads) ? stored.parallelDownloads : 3;
      return {downloadDir:dir, favoritesDir:typeof stored.favoritesDir==='string'&&path.isAbsolute(stored.favoritesDir)?stored.favoritesDir:path.join(dir,'收藏'),setupCompleted:stored.setupCompleted===true,disclaimerAcceptedVersion:Number(stored.disclaimerAcceptedVersion)===1?1:0,desktopLyricsEnabled:typeof stored.desktopLyricsEnabled==='boolean'?stored.desktopLyricsEnabled:true,miniPlayerEnabled:stored.miniPlayerEnabled===true,floatingLyricsPosition:normalizePosition(stored.floatingLyricsPosition),playerBackgroundPath:typeof stored.playerBackgroundPath==='string'&&path.isAbsolute(stored.playerBackgroundPath)&&BACKGROUND_EXTS.has(path.extname(stored.playerBackgroundPath).toLowerCase())?stored.playerBackgroundPath:'',quality,playerTheme:require('./player_theme').normalizeTheme(stored.playerTheme),glassDepth:require('./player_theme').glassDepth(stored.glassDepth),playbackQuality:['standard','higher','exhigh','lossless','hires'].includes(stored.playbackQuality)?stored.playbackQuality:'standard',apiBases:bases,cacheLimitMB,parallelDownloads,floatingLyrics:normalizeLyrics(stored.floatingLyrics)};
    }
  } catch { /* first run */ }
  return defaultSettings;
}
function ensureData() { fs.mkdirSync(app.getPath('userData'), {recursive:true}); }
/** Window coordinates are updated independently so an old renderer settings
 * snapshot can never undo a freshly dragged lyric position. */
function persistFloatingLyricsPosition(position){
  const next=normalizePosition(position);
  const file=configFile();
  ensureData();
  const existing=readJSON(file,{});
  if(!existing||typeof existing!=='object'||Array.isArray(existing))throw new Error('桌面歌词设置无法读取');
  const prior=normalizePosition(existing.floatingLyricsPosition);
  if(JSON.stringify(prior)===JSON.stringify(next))return next;
  writeJSONAtomic(file,{...existing,floatingLyricsPosition:next});
  return next;
}
function persistDesktopLyricsEnabled(value){
  const enabled=value===true;
  ensureData();
  const stored=readJSON(configFile(),{});
  writeJSONAtomic(configFile(),{...stored,desktopLyricsEnabled:enabled});
  return enabled;
}
function persistMiniPlayerEnabled(value){
  const enabled=value===true;
  ensureData();
  const stored=readJSON(configFile(),{});
  writeJSONAtomic(configFile(),{...stored,miniPlayerEnabled:enabled});
  return enabled;
}
function persistFloatingLyricsLock(value){
  const s=config(),next=!!value;
  s.floatingLyrics.mouseThrough=next;
  ensureData();
  writeJSONAtomic(configFile(),{...readJSON(configFile(),{}),floatingLyrics:s.floatingLyrics});
  return next;
}
function writeConfig(value) {
  if (!value || typeof value !== 'object') throw new Error('设置格式无效');
  const dir = typeof value.downloadDir === 'string' ? value.downloadDir.trim() : '';
  if (!dir || dir.length > 1024 || !path.isAbsolute(dir)) throw new Error('保存目录必须是完整的本地路径');
  const favoritesDir=typeof value.favoritesDir==='string'&&path.isAbsolute(value.favoritesDir)&&value.favoritesDir.length<=1024?value.favoritesDir:path.join(dir,'收藏');
  const setupCompleted=value.setupCompleted===true;
  const quality = ['best','mp3','lossless'].includes(value.quality)?value.quality:config().quality;
  const bases = Array.isArray(value.apiBases) ? value.apiBases : [];
  if (bases.length > 8) throw new Error('接口数量最多 8 个');
  const clean = bases.map(raw => {
    if (typeof raw !== 'string') throw new Error('接口地址格式错误');
    const value = raw.trim().replace(/\/+$/g, '');
    const url = new URL(value);
    if (!['https:','http:'].includes(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash) {
      throw new Error('API 地址必须是 http(s) 根地址，不能带账号、查询参数或锚点');
    }
    return value;
  });
  const cacheLimitMB = [512,1024,2048,5120].includes(value.cacheLimitMB) ? value.cacheLimitMB : 1024;
  const parallelDownloads = [1,2,3,4,6].includes(value.parallelDownloads) ? value.parallelDownloads : 3;
  const result = {downloadDir:dir,favoritesDir,setupCompleted,disclaimerAcceptedVersion:Number(value.disclaimerAcceptedVersion)===1?1:0,desktopLyricsEnabled:typeof value.desktopLyricsEnabled==='boolean'?value.desktopLyricsEnabled:config().desktopLyricsEnabled,miniPlayerEnabled:config().miniPlayerEnabled,floatingLyricsPosition:config().floatingLyricsPosition,playerBackgroundPath:typeof value.playerBackgroundPath==='string'&&path.isAbsolute(value.playerBackgroundPath)&&BACKGROUND_EXTS.has(path.extname(value.playerBackgroundPath).toLowerCase())?value.playerBackgroundPath:'',quality,playerTheme:config().playerTheme,glassDepth:config().glassDepth,playbackQuality:normalizeQuality(value.playbackQuality||config().playbackQuality),apiBases:[...new Set(clean)],cacheLimitMB,parallelDownloads,floatingLyrics:normalizeLyrics({...value.floatingLyrics,mouseThrough:config().floatingLyrics.mouseThrough})};
  ensureData();
  const currentDir=config().downloadDir;
  const changed=path.resolve(currentDir)!==path.resolve(dir);
  if(changed)libraryRoots.remember(currentDir,dir);
  const stored=readJSON(configFile(),{});
  writeJSONAtomic(configFile(),{...stored,...result,downloadDirExplicit:changed||stored.downloadDirExplicit===true});
  downloadQueue.setLimit(parallelDownloads);
  floatingLyrics.applySettings(result.floatingLyrics);
  return result;
}

function invokeProcess(executable, args, timeoutMs, environment = process.env, progress = null, signal = null, input = null) {
  return new Promise((resolve, reject) => {
    if(signal?.aborted)return reject(new Error('任务已取消'));
    const cwd = app.isPackaged ? app.getPath('userData') : path.dirname(backendFile());
    if(app.isPackaged)fs.mkdirSync(cwd,{recursive:true});
    const child = spawn(executable, args, { windowsHide:true, env:environment, cwd });
    if(input!==null){child.stdin?.on('error',()=>{});child.stdin?.end(input);}
    activeBackendChildren.add(child);
    // setEncoding uses StringDecoder to preserve multibyte UTF-8 across chunks.
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    const terminate=()=>{try{child.kill()}catch{}};
    if(signal)signal.addEventListener('abort',terminate,{once:true});
    let stdout = '', stderr = '', settled = false, pendingProgress = '';
    const timeout = setTimeout(() => {
      child.kill();
      finalize(new Error('执行超时。接口可能不可用，请检查网络或稍后重试。'));
    }, timeoutMs);
    function finalize(error, result) {
      if (settled) return;
      settled = true;
      activeBackendChildren.delete(child);
      clearTimeout(timeout);
      if(signal)signal.removeEventListener('abort',terminate);
      if(signal?.aborted)return reject(new Error('任务已取消'));
      if (error) reject(error);
      else resolve(result);
    }
    child.on('error', err => {
      cachedPython=null;
      const message=err.code==='ENOENT'
        ? '内置后端或工作目录已丢失，请完全退出旧进程后重新打开新版 EXE。无需重装 Python。'
        : `后端启动失败：${err.message}`;
      console.error('backend_start_failed',{code:err.code,executable,cwd,executableExists:fs.existsSync(executable),cwdExists:fs.existsSync(cwd)});
      if(win&&!win.isDestroyed())win.webContents.send('backend:status',{ok:false,message});
      finalize(new Error(message));
    });
    child.stdout.on('data', chunk => {
      stdout += chunk;
      if (stdout.length > 8_000_000) { child.kill(); finalize(new Error('接口结果过大')); }
    });
    child.stderr.on('data',chunk=>{
      const line=chunk;stderr+=line;
      if(stderr.length>100_000)stderr=stderr.slice(-100_000);
      pendingProgress+=line;
      while(pendingProgress.includes('\n')){
        const end=pendingProgress.indexOf('\n');const one=pendingProgress.slice(0,end);pendingProgress=pendingProgress.slice(end+1);
        if(progress)progress(one);
      }
    });
    child.on('close',code=>{if(progress&&pendingProgress.trim())progress(pendingProgress);finalize(null,{code,stdout,stderr})});
  });
}
function pythonCandidates() {
  const candidates = [];
  if (process.env.MUSIC_PYTHON_EXE) candidates.push([process.env.MUSIC_PYTHON_EXE, []]);
  if (process.platform === 'win32') {
    candidates.push(['py', ['-3.10']], ['py', ['-3']], ['python', []]);
  } else {
    candidates.push(['python3', []], ['python', []]);
  }
  return candidates;
}
async function findPython() {
  const embedded=embeddedBackend(process.resourcesPath,app.isPackaged);
  if(embedded)return embedded; // Portable resources may disappear; never reuse an unchecked path.
  if (cachedPython) return cachedPython;
  for (const [exe, prefix] of pythonCandidates()) {
    try {
      const result = await invokeProcess(exe, [...prefix,'-c','import sys;print(sys.version_info.major,sys.version_info.minor)'], 7000);
      const match = result.stdout.trim().match(/^(\d+) (\d+)$/);
      if (result.code === 0 && match && (+match[1] > 3 || (+match[1] === 3 && +match[2] >= 10))) {
        cachedPython = {exe, prefix};
        return cachedPython;
      }
    } catch { /* try the next candidate */ }
  }
  throw new Error('没有找到 Python 3.10+。请先安装 Python，并执行「安装依赖.bat」。');
}
async function runCli(cmd, args = [], opts = {}) {
  activeCliProcesses++;
  try {
    const python = await findPython();
    const settings = config();
    const baseArgs = ['--state-dir',portableStorage.ensureCache(),...settings.apiBases.flatMap(b => ['--api-base', b])];
    const env = {...process.env, PYTHONIOENCODING:'utf-8', PYTHONUTF8:'1', PYTHONUNBUFFERED:'1'};
    const result = await invokeProcess(python.exe, [...python.prefix,...(python.standalone?[]:[backendFile()]),...baseArgs,cmd,...args],
      opts.timeoutMs || 90_000, env, line => {
        if (opts.progress && win && !win.isDestroyed()) {
          for(const chunk of line.split('\n')){
            const match=chunk.match(/PROGRESS_JSON:(\{[^\n]*\})/);
            if(match){try{const parsed=JSON.parse(match[1]);win.webContents.send('download:progress',{id:opts.songId||null,progress:parsed});if(opts.onProgress)opts.onProgress(parsed)}catch{}}
            else if(chunk.trim())win.webContents.send('download:progress',{id:opts.songId||null,message:chunk.slice(0,500)});
          }
        }
      }, opts.signal || null,opts.input??null);
    let data;
    try { data = JSON.parse(result.stdout.trim()); }
    catch { throw new Error(`Python 未能返回有效数据：${(result.stderr || result.stdout || '未知错误').slice(-700)}`); }
    if (!data || (data.ok === false && !('results' in data))) {
      throw new Error(data?.error || result.stderr.trim() || '操作失败');
    }
    return data;
  } catch(e) {
    if(/内置.*后端|后端.*启动|ENOENT/.test(e.message||'')){cachedPython=null;if(win&&!win.isDestroyed())win.webContents.send('backend:status',{ok:false,message:e.message});}
    throw e;
  } finally {
    activeCliProcesses--;
  }
}

/** One Python process per track, up to three processes active globally.
 * All file downloads for a given destination/ID/quality are coalesced. */
function downloadTrack(id, targetDir, quality, purpose='download',info={}) {
  const [sid] = songIds([id]);
  const directory=path.resolve(targetDir);
  const key=[directory,quality,sid].join('\0');
  const meta={id:sid,purpose,name:typeof info.name==='string'?info.name.slice(0,300):'',artists:typeof info.artists==='string'?info.artists.slice(0,300):''};
  if(meta.name)meta.song={id:sid,name:meta.name,artists:meta.artists};
  return downloadQueue.enqueue(key,meta,async(signal,reportProgress)=>{
    if(muoniumApi&&!config().apiBases.length&&process.env.MUSIC_DOWNLOADER_TEST_DISABLE_ORIGINAL!=='1'){
      try{
        const detail=(await muoniumApi.invoke('songDetail',[[Number(sid)]])).body?.songs?.[0];
        if(detail){
          const song={id:sid,name:detail.name,artists:(detail.ar||detail.artists||[]).map(x=>x.name).join(' / '),duration_seconds:Number(detail.dt||detail.duration||0)/1000};
          for(const level of quality==='lossless'?['hires','lossless']:quality==='mp3'?['exhigh','higher','standard']:['jymaster','hires','lossless','exhigh','higher','standard']){
            if(signal.aborted)throw Error('已取消');
            const result=neteaseAccount?.status().loggedIn?await neteaseAccount.songUrl(sid,level):(await muoniumApi.invoke('songUrlV1',[Number(sid),level])).body;
            const source=result?.data?.find(x=>String(x.id)===sid);
            if(!source?.url||source.freeTrialInfo||source.trialInfo)continue;
            const data=await runCli('download-source',['--quality',quality,'--out',directory],{progress:true,songId:sid,timeoutMs:240000,signal,onProgress:reportProgress,input:JSON.stringify({song,url:source.url,level:source.level||level})});
            if(data?.results?.[0]?.ok)return data.results[0];
          }
        }
      }catch{if(signal.aborted)throw Error('任务已取消');}
    }
    const data=await runCli('download',['--id',sid,'--quality',quality,'--out',directory],
      {progress:true,songId:sid,timeoutMs:240_000,signal,onProgress:reportProgress});
    const item=data?.results?.[0];
    if(!item || !item.ok) return item || {ok:false,song:{id:sid},error:'下载没有返回结果'};
    return item;
  });
}

function songIds(ids) {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100) throw new Error('请选择 1–100 首歌曲');
  const result = [...new Set(ids.map(String))];
  if (result.some(x => !/^\d{1,20}$/.test(x))) throw new Error('无效歌曲 ID');
  return result;
}

let resolvingHistory=false;
function saveNamedHistory(row,info){
 const current=downloadHistory.get(row.key);if(!current||!info?.name)return;
 const updated={...current,name:String(info.name),artists:String(info.artists||''),song:info};downloadHistory.set(row.key,updated);
 if(win&&!win.isDestroyed())win.webContents.send('download:task',updated);
 if(historyFlushTimer)clearTimeout(historyFlushTimer);
 historyFlushTimer=setTimeout(()=>{try{writeJSONAtomic(historyFile(),[...downloadHistory.values()].slice(-300));}catch{}},500);
}
async function namedDownloadHistory(){
 const unnamed=()=>[...downloadHistory.values()].filter(r=>!r.song?.name&&(!r.name||r.name===String(r.id)));
 if(unnamed().length){
  const files=await libraryRoots.files();
  for(const row of unnamed()){
   const local=files.find(f=>!f.conflict&&new RegExp('\\['+String(row.id).replace(/\D/g,'')+'\\]\\.[^.]+$').test(f.name));
   if(local)saveNamedHistory(row,{name:local.name.replace(/^\[歌单\]\s*/,'').replace(/\s*\[\d+\]\.[^.]+$/,''),artists:''});
   else if(row.song?.name)saveNamedHistory(row,row.song);
  }
 }
 if(!resolvingHistory&&unnamed().length){
  resolvingHistory=true;const pending=unnamed().reverse();
  void Promise.all(Array.from({length:3},async()=>{while(pending.length&&!exiting){const row=pending.shift();if(!validId(row.id))continue;try{const result=await runCli('song',['--id',String(row.id)],{timeoutMs:12000});saveNamedHistory(row,result.song);}catch{}}})).finally(()=>{resolvingHistory=false;});
 }
 return [...downloadHistory.values()].map(row=>({...row,progress:row.status==='running'?row.progress:null})).sort((a,b)=>(b.time||0)-(a.time||0)).slice(0,300);
}
async function prepareAudioImpl(id) {
  const [sid] = songIds([id]);
  let entry = cacheItem(sid);
  // v4 无损试听缓存不能用于 v5 的快速 MP3 试听；自动重新获取一次小文件。
  if (entry && path.extname(entry.file).toLowerCase() !== '.mp3') {
    fs.rmSync(entry.full,{force:true});
    entry = null;
  }
  const fromCache = !!entry;
  if (!entry) {
    fs.mkdirSync(cacheDir(),{recursive:true});
    const result=await runCli('download',['--id',sid,'--quality','preview','--out',cacheDir()],{timeoutMs:180_000});
    const first=result?.results?.[0];
    if(!first?.ok || typeof first.path!=='string') throw new Error(first?.error || '暂时无法获取 MP3 试听音源');
    const full=path.resolve(first.path);
    if(!inDirectory(cacheDir(),full) || !fs.existsSync(full) || path.extname(full).toLowerCase()!=='.mp3')throw new Error('试听必须使用 MP3，接口没有提供有效 MP3');
    entry={file:path.basename(full),name:first.song?.name || sid,artists:first.song?.artists || '',quality:'mp3',purpose:'preview',accessed:Date.now(),full};
  }
  const data=cachedManifest();
  data[sid]={file:entry.file,name:entry.name,artists:entry.artists,quality:'mp3',purpose:'preview',accessed:Date.now()};
  writeJSONAtomic(manifestFile(),data);
  pruneCache(config().cacheLimitMB,sid);
  return {ok:true,id:sid,name:entry.name,artists:entry.artists,quality:'mp3',fromCache,url:grantMedia(entry.full)};
}
function prepareAudio(id) {
  const [sid]=songIds([id]);
  if (previewRequests.has(sid)) return previewRequests.get(sid);
  const request=prepareAudioImpl(sid).finally(()=>previewRequests.delete(sid));
  previewRequests.set(sid,request);
  return request;
}

async function fetchLyrics(id, force=false) {
  const [sid] = songIds([id]);
  if(lyricsPending.has(sid))return lyricsPending.get(sid);
  const task=(async()=>{
    const file=path.join(lyricDir(),sid+'.json');
    let favorite=null;try{favorite=validFavorite(readFavorites()[sid],sid);}catch{console.warn('旧收藏记录不可读，继续获取歌词');}
    if(!force && favorite?.lyricExists){
      const text=fs.readFileSync(favorite.lyricPath,'utf8');
      return {id:sid,found:true,lrc:text,translated_lrc:'',fromFavorite:true};
    }
    let saved=null,cacheWritable=true;try{saved=readJSON(file,null);}catch{cacheWritable=false;console.warn('旧歌词缓存不可读，保留原文件并重新获取');}
    if(!force && saved?.found && saved.schema===2 && Date.now()-saved.checkedAt < (saved.found ? 30*24*3600e3 : 10*60_000)) {
      return {id:sid,found:saved.found,lrc:saved.lrc,yrc:saved.yrc,translated_lrc:saved.translated_lrc,diagnostic:saved.diagnostic||[],fromCache:true};
    }
    let fresh;
    try{fresh=await onlineMedia.lyrics(sid);}catch(e){
      // An explicitly configured legacy provider may use a Meting lyric endpoint.
      if(!config().apiBases.length)throw e;
      fresh=await runCli('lyric',['--id',sid],{timeoutMs:20000});
    }
    const out={schema:2,id:sid,found:!!fresh.found,lrc:fresh.lrc||'',yrc:fresh.yrc||'',translated_lrc:fresh.translated_lrc||'',
               diagnostic:fresh.diagnostic||[],checkedAt:Date.now()};
    if(cacheWritable){try{writeJSONAtomic(file,out);}catch{console.warn('歌词缓存保存失败，仍返回已获取歌词');}}
    return {...out,fromCache:false};
  })();
  lyricsPending.set(sid,task);
  try{return await task;}finally{if(lyricsPending.get(sid)===task)lyricsPending.delete(sid)}
}

const firstPositionPolicy=createFirstPositionPolicy({readState:()=>readJSON(path.join(app.getPath('userData'),'lyric-position-policy.json'),null),writeState:state=>writeJSONAtomic(path.join(app.getPath('userData'),'lyric-position-policy.json'),state),lock:()=>persistFloatingLyricsLock(true)});
const floatingLyrics=createFloatingLyricsController({BrowserWindow,Menu,baseDir:__dirname,getMainWindow:()=>win,getSettings:()=>config().floatingLyrics,getSavedPosition:()=>config().floatingLyricsPosition,onBoundsChanged:persistFloatingLyricsPosition,onCloseRequest:()=>persistDesktopLyricsEnabled(false),onOpenSettings:()=>{topPanel.unfold();if(win&&!win.isDestroyed())win.webContents.send('lyrics:open-settings');},screen:require('electron').screen});
const startupNotice=require('./startup_notice').createStartupNotice({BrowserWindow,screen,shell});
const topPanel=createDesktopOverlay({BrowserWindow,screen,baseDir:__dirname,getWindow:()=>win,ensureWindow:()=>createWindow(),getTheme:()=>config().playerTheme,getSaved:()=>readJSON(path.join(app.getPath('userData'),'overlay-layout.json'),{}),save:prefs=>writeJSONAtomic(path.join(app.getPath('userData'),'overlay-layout.json'),prefs),onVisibility:visible=>{if(visible)startupNotice.close();updateIdlePower();}});
const fullscreenPlayer=require('./fullscreen_player').createFullscreenPlayer({BrowserWindow,screen,baseDir:__dirname,getMainWindow:()=>win,suspendPanel:()=>topPanel.suspend(),onHidden:()=>{if(!config().desktopLyricsEnabled)lyricAlignment.cancel();},restorePanel:()=>topPanel.unfold()});
const recentDiscovery=require('./recent_discovery').createRecentDiscovery({getFile:()=>portableStorage.cacheFile('recent-discovery.json'),getBases:()=>config().apiBases,fetchJSON:async(url,options)=>{const r=await net.fetch(url,options);if(!r.ok)throw Error('HTTP '+r.status);return r.json();}});
const popularPlaylists=require('./popular_playlists').createPopularPlaylists({fetchJSON:async(url,options)=>{const r=await net.fetch(url,options);if(!r.ok)throw Error('HTTP '+r.status);return r.json();}});

// No audio files, Python download subprocesses or full-file fallback on online playback.
async function proxyPreview(req){return onlineMedia.handle(req);}
async function beginStream(id,options){
  const [sid]=songIds([id]),revision=++playbackResolveVersion;
  const files=await libraryRoots.files();
  if(revision!==playbackResolveVersion)throw Error('已切换歌曲');
  const local=files.find(row=>!row.conflict&&new RegExp('\\['+sid+'\\]\\.[^.]+$').test(row.name));
  if(local){onlineMedia.stop();return {ok:true,id:sid,url:localAudioUrl(availableLocalTrack(local.name)),fromLocal:true,localFile:local.name,streaming:false,previewOnly:false};}
  return onlineMedia.open(sid,{allowTrial:options?.allowTrial===true,quality:normalizeQuality(options?.quality||config().playbackQuality)});
}

function createWindow() {
  win = new BrowserWindow({
    ...topPanel.bounds(),resizable:true,maximizable:false,minimizable:true,fullscreenable:false,alwaysOnTop:false,skipTaskbar:true,transparent:true,roundedCorners:false,hasShadow:false,thickFrame:false,
    title:'青春沿岸の音乐播放器',icon:appIcon(),backgroundColor:'#00000000',
    show: false, autoHideMenuBar: true, frame:false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      offscreen:portableStorage.testMode&&process.env.MUSIC_DOWNLOADER_TEST_OFFSCREEN==='1',
      backgroundThrottling:!(portableStorage.testMode&&process.env.MUSIC_DOWNLOADER_TEST_OFFSCREEN==='1')
    }
  });
  if (process.platform === 'win32') {
    win.setIcon(appIcon());
    win.setAppDetails({appId: APPLICATION_ID, appIconPath: appIcon(), appIconIndex:0});
  }
  win.on?.('focus',()=>{floatingLyrics.setMainFocused(true);topPanel.syncStack();});
  win.on?.('blur',()=>{topPanel.finishGesture();floatingLyrics.setMainFocused(false);});
  win.on?.('minimize',()=>topPanel.collapse());
  win.webContents.on('will-navigate', event=>event.preventDefault());
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  // ready-to-show can precede renderer event subscriptions. Publish the final
  // layout again once all scripts have installed their IPC listeners.
  win.webContents.on('did-finish-load',()=>{topPanel.refresh();updateIdlePower(true);});
  wireMainWindow({
    window:win,app,showWindow:false,
    shouldHide:()=>!exiting,
    onHide:()=>topPanel.collapse(),
    onShown:()=>{
      topPanel.init();
      if(neteaseAccount?.status().savedCredential)void neteaseAccount.refreshStatus();
      floatingLyrics.setMainFocused(true);
      try{createLogger(portableStorage.cache).info('window_ready','覆盖层播放器已就绪')}catch{}
    },
    onFailure:(reason,error)=>reportStartupFailure(reason,error),
    closeChildren:()=>{
      fullscreenPlayer.close();
      floatingLyrics.close();
      topPanel.close();
    }
  });
  // Handle both ready-to-show AND did-finish-load, and surface load errors.
  // A failed load must not silently leave a hidden background process.
  const loading=win.loadFile(path.join(__dirname,'app','panel.html'));
  loading?.catch?.(e=>reportStartupFailure('主界面文件加载失败',e));
}
function stopBackendChildren(){
  for(const child of activeBackendChildren){
    try{child.kill()}catch{}
  }
  activeBackendChildren.clear();
}
function reportStartupFailure(stage,error){
  if(exiting)return;
  const details=String(error?.stack||error?.message||error||'未知启动错误').slice(0,2200);
  try{createLogger(portableStorage.cache).error('startup_failure',stage+' '+details)}catch{}
  try{dialog.showErrorBox('青春沿岸の音乐播放器启动失败',stage+'。\\n'+details+'\\n\\n请将程序日志中的 application.log 提供给开发者。')}catch{}
  exiting=true;
  try{fullscreenPlayer.close()}catch{}
  try{floatingLyrics.close()}catch{}
  try{topPanel.close()}catch{}
  stopBackendChildren();
  try{app.quit()}catch{}
}

app.setAppUserModelId(APPLICATION_ID);
const ownsInstance=app.requestSingleInstanceLock?.()!==false;
if(!ownsInstance){
  app.quit();
}else{
function showPlayer(){if(!fullscreenPlayer.show())topPanel.unfold();}
app.on('second-instance',(_event,argv)=>{if(!argv?.includes('--silent'))showPlayer();});
app.whenReady().then(() => {
  portableStorage.persistEncryptionKeys();
  if(nativeTheme)nativeTheme.themeSource='system';
  try{firstPositionPolicy.start()}catch(e){console.warn('桌面歌词首次定位状态不可用：',e.message)}
  neteaseApiClient=createNeteaseApiClient();
  const accountApi=createOriginalAccountApi({getOriginal:()=>process.env.MUSIC_DOWNLOADER_TEST_DISABLE_ORIGINAL==='1'?null:muoniumApi,fallback:(command,args)=>neteaseApiClient.call(command,args)});
  neteaseAccount=createNeteaseAccount({api:accountApi,safeStorage:safeStorage||{isEncryptionAvailable:()=>false},file:path.join(app.getPath('userData'),'netease-account-v3.enc'),onChange:()=>{accountRevision++;onlineMedia.clearAvailability();if(win&&!win.isDestroyed())win.webContents.send('account:status',neteaseAccount.status());}});
  officialLogin=createOfficialLoginWindow({BrowserWindow,session,onToken:(value,isCurrent)=>isCurrent()?neteaseAccount.importWebCookie('MUSIC_U='+value):{status:'cancelled'},onStatus:state=>{if(state.state==='cancelled')neteaseAccount.cancel();if(win&&!win.isDestroyed())win.webContents.send('account:web-status',state);}});
  try{
    muoniumApi=createMuoniumApiClient({directory:path.join(app.isPackaged?process.resourcesPath:__dirname,'backend/muonium')});
    neteaseService=createNeteaseService({client:muoniumApi,accountRequest:(endpoint,params,binding)=>neteaseAccount.requestOriginal(muoniumApi,endpoint,params,binding)});
  }catch{console.warn('网易云原接口运行环境尚未构建');}
  const logger=createLogger(portableStorage.cache);logger.info('start',`version=${require('./package.json').version} packaged=${app.isPackaged}`);
  process.on('uncaughtException',e=>reportStartupFailure('主进程未捕获的异常',e));
  process.on('unhandledRejection',e=>reportStartupFailure('主进程发生异常',e));
  downloadQueue.setLimit(config().parallelDownloads);
  try {weeklyCacheCleanup();} catch(e) {console.warn('试听缓存定期清理失败：',e.message);}
  const oldHistory=readJSON(historyFile(),[]);if(Array.isArray(oldHistory))for(const entry of oldHistory){if(entry&&typeof entry.key==='string'){
    const status=['queued','running'].includes(entry.status)?'failed':entry.status;
    downloadHistory.set(entry.key,{...entry,status,progress:status==='running'?entry.progress:null,error:status==='failed'&&entry.status!==status?'程序上次关闭时任务未完成，可手动重试':entry.error});
  }}
  const maintenanceTimer=setInterval(() => {
    if(activeCliProcesses === 0 && downloadQueue.snapshot().active === 0 && downloadQueue.snapshot().waiting === 0 && previewRequests.size === 0 && !previewPlaying) {
      try{weeklyCacheCleanup();}catch(e){console.warn('试听缓存定期清理失败：',e.message);}
    }
  }, 60*60*1000);
  maintenanceTimer.unref?.();
  if (protocol?.handle){protocol.handle('music-media',mediaResponse);protocol.handle('music-preview',proxyPreview);}
  // The notification-area icon belongs to the app, independently of its windows.
  if(!portableStorage.testMode){
    tray=new Tray(appIcon());
    tray.setToolTip('青春沿岸の音乐播放器 · 右 Shift 显示 / 隐藏');
    tray.on('click',showPlayer);
    tray.setContextMenu(Menu.buildFromTemplate([
      {label:'打开播放器',click:showPlayer},
      {label:'退出播放器',click:()=>app.quit()}
    ]));
  }
  // No renderer, backdrop, login request, or Java process during silent startup.
  stopRightShift=require('./right_shift').startRightShift(
    ()=>{if(!fullscreenPlayer.toggle())topPanel.toggle();},
    message=>logger.warn('right_shift_unavailable',message)
  );
  const startup=createStartupSettings({app});
  ipcMain.handle('startup:get',event=>{assertMainSender(event);return startup.get();});
  ipcMain.handle('startup:set',(event,enabled)=>{assertMainSender(event);return startup.set(enabled);});
  ipcMain.on('panel:action',(event,message)=>topPanel.action(event.sender,message));
  ipcMain.handle('theme:depth',(event,value)=>{
    assertMainSender(event);
    const depth=require('./player_theme').glassDepth(value);
    writeJSONAtomic(configFile(),{...readJSON(configFile(),{}),glassDepth:depth});
    return depth;
  });
  ipcMain.handle('theme:get',()=>config().playerTheme);
  ipcMain.handle('theme:set',(event,value)=>{assertMainSender(event);const theme=require('./player_theme').normalizeTheme(value);writeJSONAtomic(configFile(),{...readJSON(configFile(),{}),playerTheme:theme});topPanel.setTheme(theme);win.webContents.send('theme:changed',theme);return theme;});
  ipcMain.on('fullscreen:open',(event,state)=>{assertMainSender(event);fullscreenPlayer.open(state);});
  ipcMain.on('fullscreen:update',(event,state)=>{assertMainSender(event);fullscreenPlayer.update(state);});
  ipcMain.on('fullscreen:control',(event,message)=>fullscreenPlayer.control(event.sender,message));
  ipcMain.handle('fullscreen:preferences',event=>{
    if(!fullscreenPlayer.owns(event.sender))throw Error('仅全屏窗口可读取播放外观');
    const file=config().playerBackgroundPath;
    const exists=!!file&&BACKGROUND_EXTS.has(path.extname(file).toLowerCase())&&fs.existsSync(file)&&fs.statSync(file).isFile();
    return {lyrics:config().floatingLyrics,background:exists?{kind:['.mp4','.webm'].includes(path.extname(file).toLowerCase())?'video':'image',url:pathToFileURL(file).href}:{kind:file?'missing':'black'}};
  });
  ipcMain.handle('background:choose',async event=>{
    assertMainSender(event);const result=await dialog.showOpenDialog(win,{title:'选择全屏歌词背景',properties:['openFile'],filters:[{name:'图片或视频',extensions:['mp4','webm','png','jpg','jpeg','webp']}]});
    if(result.canceled||!result.filePaths?.length)return null;
    const file=path.resolve(result.filePaths[0]),ext=path.extname(file).toLowerCase(),stat=await fs.promises.stat(file);
    if(!BACKGROUND_EXTS.has(ext)||!stat.isFile()||stat.size>2*1024*1024*1024)throw Error('背景格式不支持或文件超过 2 GB');
    const store=path.join(app.getPath('userData'),'player-backgrounds');await fs.promises.mkdir(store,{recursive:true});
    const installed=path.join(store,randomUUID()+ext);await fs.promises.copyFile(file,installed);writeConfig({...config(),playerBackgroundPath:installed});return {path:installed};
  });
  ipcMain.handle('background:clear',event=>{assertMainSender(event);writeConfig({...config(),playerBackgroundPath:''});return true;});
  ipcMain.on('window:action',(event,action)=>{assertMainSender(event);if(action==='quit')app.quit();else if(action==='close')topPanel.collapse();});
  const notifyLyricLock=locked=>{
    if(win&&!win.isDestroyed())win.webContents.send('lyrics:lock-status',{locked:!!locked});
  };
  const rememberLyricChoice=()=>{try{firstPositionPolicy.userChoice()}catch(e){console.warn('桌面歌词定位状态保存失败：',e.message)}};
  let dragOrigin=null,dragCursor=null;
  floatingLyrics.setLockChange(locked=>{persistFloatingLyricsLock(locked);rememberLyricChoice();notifyLyricLock(locked)});
  ipcMain.on?.('lyrics:drag-begin',(event,frame)=>{if(floatingLyrics.owns(event.sender)){dragOrigin=floatingLyrics.dragBegin(frame)?floatingLyrics.position():null;dragCursor=dragOrigin?screen.getCursorScreenPoint():null;}});
  ipcMain.on?.('lyrics:shape',(event,rects)=>{if(floatingLyrics.owns(event.sender)&&Array.isArray(rects)&&rects.length<=64)floatingLyrics.setLyricShape(rects)});
  ipcMain.on?.('lyrics:drag-move',event=>{if(floatingLyrics.owns(event.sender))floatingLyrics.dragMove()});
  ipcMain.on?.('lyrics:drag-end',event=>{if(floatingLyrics.owns(event.sender)){
    floatingLyrics.dragEnd();const after=floatingLyrics.position(),cursor=screen.getCursorScreenPoint();
    try{if(dragCursor&&(cursor.x!==dragCursor.x||cursor.y!==dragCursor.y)&&firstPositionPolicy.positionChanged(dragOrigin,after)){
      const notice='位置已保存，下次启动自动锁定；需要调整时可在设置解锁。';
      if(win&&!win.isDestroyed())win.webContents.send('lyrics:status',{open:true,notice});
      if(Notification?.isSupported?.())new Notification({title:'桌面歌词',body:notice}).show();
    }}catch(e){console.warn('桌面歌词定位状态保存失败：',e.message)}finally{dragOrigin=dragCursor=null;}
  }});
  ipcMain.on?.('lyrics:context-menu',event=>{if(floatingLyrics.owns(event.sender))floatingLyrics.showMenu()});
  ipcMain.handle('settings:get', () => config());
  ipcMain.handle('settings:set', (_e, value) => {assertMainSender(_e);return writeConfig(value)});
  ipcMain.handle('app:info',(_e)=>{assertMainSender(_e);return {version:require('./package.json').version,...readJSON(path.join(__dirname,'build-info.json'),{commit:'development'})}});
  ipcMain.handle('app:paths',event=>{assertMainSender(event);return {root:portableStorage.root,data:portableStorage.userData,cache:portableStorage.cache,playlists:portableStorage.playlists,downloads:config().downloadDir};});
  ipcMain.handle('account:status',async event=>{assertMainSender(event);const state=neteaseAccount.status();return state.state==='unverified'?neteaseAccount.refreshStatus():state});
  ipcMain.handle('account:liked-snapshot',(event,uid,update)=>{
    assertMainSender(event);
    const account=neteaseAccount?.status();
    if(!account?.loggedIn||!/^\d{1,20}$/.test(uid)||String(account.userId)!==uid)throw Error('网易云账号已切换');
    const file=portableStorage.playlistFile('liked-snapshots.json');
    const snapshots=readJSON(file,{});
    const clean=ids=>[...new Set((Array.isArray(ids)?ids:[]).filter(value=>typeof value==='string'&&/^\d{1,20}$/.test(value)))].slice(0,10000);
    const key='uid:'+uid,old=snapshots[key]||{};
    if(!update)return clean([...clean(old.ids),...clean(old.recovery)]);
    const ids=clean(update.ids),cloud=new Set(ids),confirmedId=String(update.confirmedId||'');
    const recovery=clean([...clean(old.recovery),...(!ids.length?clean(old.ids):[])])
      .filter(id=>!cloud.has(id)&&id!==confirmedId);
    delete snapshots[key];snapshots[key]={ids,recovery};
    writeJSONAtomic(file,Object.fromEntries(Object.entries(snapshots).slice(-8)));
    return recovery;
  });
  ipcMain.handle('netease:request',async(event,operation,args)=>{assertMainSender(event);if(!neteaseService)throw Error('网易云运行环境缺失，请使用完整构建');try{return await neteaseService.request(operation,args);}catch(error){if(neteaseService.operations?.includes(operation))logger.warn('netease_request_failed',operation);throw error;}});
  ipcMain.handle('account:web-login',(event,mode)=>{assertMainSender(event);if(!['qq','phone'].includes(mode))throw Error('请选择登录方式');if(!officialLogin.isOpen()||officialLogin.mode?.()!==mode)neteaseAccount.cancel();return officialLogin.open(mode)});
  ipcMain.handle('account:begin',async event=>{assertMainSender(event);officialLogin.close();const result=await neteaseAccount.startQr();return {...result,expiresIn:Math.max(0,Math.ceil((result.expiresAt-Date.now())/1000))}});
  ipcMain.handle('account:poll',async event=>{assertMainSender(event);const result=await neteaseAccount.pollQr();return {...result,state:result.status==='logged-in'?'authenticated':result.status}});
  ipcMain.handle('account:cancel',event=>{assertMainSender(event);return neteaseAccount.cancel()});
  ipcMain.handle('account:logout',event=>{assertMainSender(event);officialLogin.close();return neteaseAccount.logout()});
  ipcMain.handle('account:import-cookie',async(event,value)=>{assertMainSender(event);if(typeof value!=='string'||value.length>16384)throw Error('Cookie 内容无效');officialLogin.close();return neteaseAccount.importWebCookie(value);});
  ipcMain.handle('app:release-page',async(_e)=>{assertMainSender(_e);await shell.openExternal('https://github.com/qcya/netease-music-downloader/releases/latest');return true});
  ipcMain.handle('music:availability',async(_e,ids,options)=>{
    assertMainSender(_e);if(!Array.isArray(ids)||ids.length>40)throw Error('每次最多检测 40 首歌曲');
    if(!ids.length)return [];const requested=songIds(ids),files=await libraryRoots.files(),local=new Set(files.filter(f=>!f.conflict).map(f=>/\[(\d+)\]\.[^.]+$/.exec(f.name)?.[1]).filter(Boolean));
    const remote=await onlineMedia.availability(requested.filter(id=>!local.has(id)),{force:options?.force===true}),byId=new Map(remote.map(row=>[row.id,row]));
    return requested.map(id=>local.has(id)?{id,state:'available',fromLocal:true,reason:'已下载，可本地播放',checkedAt:Date.now()}:byId.get(id));
  });
  ipcMain.handle('discovery:get',(_e,options)=>{assertMainSender(_e);return options?.category==='recent'?recentDiscovery.get(options):discovery.get(options||{})});
  ipcMain.handle('discovery:playlist',(_e,id)=>{assertMainSender(_e);return discovery.playlist(id)});
  ipcMain.handle('discovery:popular',(_e,options)=>{assertMainSender(_e);return popularPlaylists.get(options||{})});
  ipcMain.handle('discovery:popular-playlist',(_e,id,options)=>{assertMainSender(_e);return popularPlaylists.playlist(id,options||{})});
  ipcMain.handle('system:choose-directory', async event => {
    assertMainSender(event);
    const result=await dialog.showOpenDialog(win,{defaultPath:config().downloadDir,properties:['openDirectory','createDirectory']});
    const dir=result.filePaths?.[0];
    if(result.canceled||!dir)return null;
    if(dir.length>1024||!path.isAbsolute(dir)||!(await fs.promises.stat(dir)).isDirectory())throw Error('请选择有效的音乐保存目录');
    const current=config().downloadDir;
    if(path.resolve(current)!==path.resolve(dir))libraryRoots.remember(current,dir);
    writeJSONAtomic(configFile(),{...readJSON(configFile(),{}),downloadDir:dir,downloadDirExplicit:true});
    return dir;
  });
  ipcMain.handle('playlists:list',()=>readPlaylists());
  ipcMain.handle('playlists:add',(_e,id,name)=>changeLocalPlaylist(id,name,true));
  ipcMain.handle('playlists:remove',(_e,id,name)=>changeLocalPlaylist(id,name,false));
  ipcMain.handle('playlists:reorder',(_e,names)=>localPlaylist.reorder(names));
  ipcMain.handle('playlists:categories-list',()=>categoryStore.list());
  ipcMain.handle('user-playlists:list',e=>{assertMainSender(e);return userPlaylists.list()});
  ipcMain.handle('user-playlists:create',(e,name)=>{assertMainSender(e);return userPlaylists.create(name)});
  ipcMain.handle('user-playlists:rename',(e,id,name)=>{assertMainSender(e);return userPlaylists.rename(id,name)});
  ipcMain.handle('user-playlists:delete',(e,id)=>{assertMainSender(e);return userPlaylists.remove(id)});
  ipcMain.handle('user-playlists:add',(e,id,names)=>{assertMainSender(e);return userPlaylists.add(id,names)});
  ipcMain.handle('user-playlists:remove',(e,id,names)=>{assertMainSender(e);return userPlaylists.removeTracks(id,names)});
  ipcMain.handle('user-playlists:forget-files',(e,names)=>{assertMainSender(e);return userPlaylists.forgetFiles(names)});
  ipcMain.handle('user-playlists:transfer',(e,source,target,names,move)=>{assertMainSender(e);return userPlaylists.transfer(source,target,names,move)});
  ipcMain.handle('user-playlists:merge',(e,ids,name)=>{assertMainSender(e);return userPlaylists.merge(ids,name)});
  ipcMain.handle('user-playlists:reorder',(e,ids)=>{assertMainSender(e);return userPlaylists.reorder(ids)});
  ipcMain.handle('user-playlists:reorder-tracks',(e,id,names)=>{assertMainSender(e);return userPlaylists.reorderTracks(id,names)});
  ipcMain.handle('playlists:categories-create',(_e,name)=>categoryStore.create(name));
  ipcMain.handle('playlists:categories-rename',(_e,id,name)=>categoryStore.rename(id,name));
  ipcMain.handle('playlists:rename-default',(_e,name)=>categoryStore.renameDefault(name));
  ipcMain.handle('playlists:categories-delete',(_e,id)=>categoryStore.remove(id));
  ipcMain.handle('playlists:categories-move',(_e,name,id)=>categoryStore.move(name,id));
  ipcMain.handle('playlists:organize',(_e,order,name,id)=>{assertMainSender(_e);return categoryStore.organize(order,name,id)});

  ipcMain.handle('system:open-directory', async event => {
    assertMainSender(event);
    const dest = config().downloadDir;
    fs.mkdirSync(dest, {recursive:true});
    const result = await shell.openPath(dest);
    if (result) throw new Error(result);
    return true;
  });
  ipcMain.handle('system:python', async () => {
    const item = await findPython();
    const result = item.standalone ? await invokeProcess(item.exe,['--runtime-info'],9000) : await invokeProcess(item.exe, [...item.prefix, '-c', 'import sys,requests;print(sys.version.split()[0])'], 9000);
    if (result.code) throw new Error('已找到 Python，但缺少 requests；请运行「安装依赖.bat」。');
    return {ok:true, version:item.standalone?'内置后端 · 免安装':result.stdout.trim()};
  });
  ipcMain.handle('music:search', async (_e, query, page=1, limit=40) => {
    if (typeof query !== 'string' || !query.trim() || query.length > 120) throw new Error('请输入 1–120 字的歌名或关键词');
    if(!Number.isInteger(page)||page<1||page>500)throw new Error('页码无效');
    if(!Number.isInteger(limit)||limit<1||limit>40)throw new Error('每页数量无效');
    return await runCli('search',['--query',query.trim(),'--limit',String(limit),'--page',String(page)]);
  });
  ipcMain.handle('music:song-info', async (_e, id) => { const [sid] = songIds([id]); return (await runCli('song',['--id',sid],{timeoutMs:25000})).song; });
  ipcMain.handle('music:download', async (_e, ids, metadata=[]) => {
    assertMainSender(_e);
    logger.info('download_batch',`count=${Array.isArray(ids)?ids.length:0}`);
    const valid = songIds(ids);
    const s = config();
    fs.mkdirSync(s.downloadDir, {recursive:true});
    // 任务之间隔离异常：某首失败不取消其余歌曲。
    const results=await Promise.all(valid.map(async id=>{
      try {
        // 下载前先检查可复用缓存，避免抢占下载并发槽位。
        const copied=cachedToDownloads(id,s.downloadDir,s.quality);
        if(copied) return copied;
        const info=Array.isArray(metadata)?metadata.slice(0,100).find(row=>row&&String(row.id)===id)||{}:{};
        return await downloadTrack(id,s.downloadDir,s.quality,'download',info);
      } catch(e) {
        return {ok:false,song:{id},status:'error',error:String(e?.message||e)};
      }
    }));
    const success=results.filter(row=>row.ok).length;logger.info('download_result',`success=${success} failed=${valid.length-success}`);
    return {ok:success===valid.length,requested_count:valid.length,success_count:success,
      failed_count:valid.length-success,results:results.map(row=>({...row,localName:row.ok&&typeof row.path==='string'?path.basename(row.path):null})),output_dir:s.downloadDir};
  });
  ipcMain.handle('download:history',event=>{assertMainSender(event);return namedDownloadHistory();});
  ipcMain.handle('download:cancel',(_e,id)=>{if(!validId(id))throw new Error('无效歌曲 ID');return downloadQueue.cancelSong(id)});
  ipcMain.handle('download:retry',async(_e,id)=>{
    const [sid]=songIds([id]);const s=config();fs.mkdirSync(s.downloadDir,{recursive:true});
    return downloadTrack(sid,s.downloadDir,s.quality,'download');
  });
  ipcMain.handle('music:playlist', async (_e, id) => {
    if (typeof id !== 'string' || id.length > 300 || !id.trim()) throw new Error('歌单链接或 ID 无效');
    return await runCli('playlist', ['--id',id]);
  });
  ipcMain.handle('music:prepare', async (_e, id) => prepareAudio(id));
  ipcMain.handle('music:stream',async(event,id,options)=>{
    if(event?.sender&&event.sender!==win.webContents)throw Error('仅主播放器可播放在线歌曲');
    return beginStream(id,options);
  });
  ipcMain.handle('playback:quality',(_event,value)=>{
    assertMainSender(_event);const level=normalizeQuality(value);
    ensureData();writeJSONAtomic(configFile(),{...readJSON(configFile(),{}),playbackQuality:level});return level;
  });
  ipcMain.handle('playback:session:get',event=>{assertMainSender(event);return playbackSession.read();});
  ipcMain.handle('playback:session:save',(event,value)=>{assertMainSender(event);return playbackSession.save(value);});
  ipcMain.handle('music:stop-stream',(event)=>{
    if(event?.sender&&event.sender!==win.webContents)throw Error('仅主播放器可停止在线歌曲');
    lyricAlignment.cancel();playbackResolveVersion++;onlineMedia.stop();return true;
  });
  ipcMain.handle('lyrics:align',(event,request)=>{assertMainSender(event);if(!fullscreenPlayer.isOpen()&&!config().desktopLyricsEnabled)throw Error('请先打开歌词');const source=request?.source;if(source?.localFile){const file=availableLocalTrack(source.localFile),stat=fs.statSync(file);request={...request,source:{localFile:source.localFile,size:stat.size,mtime:stat.mtimeMs}};}else{const [id]=songIds([source?.id]);if(onlineMedia.currentID()!==id)throw Error('歌曲已切换');request={...request,source:{id}};}return lyricAlignment.align(request);});
  ipcMain.handle('lyrics:align-cancel',event=>{assertMainSender(event);lyricAlignment.cancel();return true;});
  ipcMain.handle('music:lyric-memory',async(event,id)=>{
    if(event?.sender&&event.sender!==win.webContents)throw Error('仅主播放器可读取在线歌词');
    return onlineMedia.lyrics(id);
  });
  ipcMain.handle('music:playback-state',(_e, playing)=>{assertMainSender(_e);previewPlaying=playing===true;updateIdlePower();if(previewPlaying&&config().desktopLyricsEnabled)floatingLyrics.open();return true;});
  ipcMain.handle('music:lyric', async (_e, id) => fetchLyrics(id));
  ipcMain.handle('music:cache-stats', async () => ({...statsCache(),httpCacheBytes:await win?.webContents?.session?.getCacheSize?.()||0}));
  ipcMain.handle('music:cache-clear', () => {
    if(previewRequests.size || previewPlaying) throw new Error('正在试听或准备音频，请暂停试听后清理缓存');
    grantedMedia.clear();
    fs.rmSync(cacheDir(),{recursive:true,force:true});
    fs.rmSync(lyricDir(),{recursive:true,force:true});
    writeJSONAtomic(cacheMaintenanceFile(),{lastClear:Date.now()});
    return statsCache();
  });
  ipcMain.handle('favorites:list',()=>listFavorites());
  ipcMain.handle('lyrics:open',()=>{const state=floatingLyrics.open();persistDesktopLyricsEnabled(true);notifyLyricLock(config().floatingLyrics.mouseThrough);return state});
  ipcMain.handle('lyrics:close',()=>{const state=floatingLyrics.close();persistDesktopLyricsEnabled(false);return state});
  ipcMain.handle('lyrics:reset-position',()=>floatingLyrics.resetPosition());
  ipcMain.handle('lyrics:position',()=>config().floatingLyricsPosition);
  ipcMain.handle('lyrics:lock',(_e,lock)=>{const wanted=persistFloatingLyricsLock(lock);rememberLyricChoice();const state=floatingLyrics.lock(wanted);notifyLyricLock(wanted);return state});
  ipcMain.handle('lyrics:update',(_e,info)=>floatingLyrics.update(info));
  ipcMain.handle('lyrics:status',()=>floatingLyrics.status());
  ipcMain.handle('lyrics:preferences',()=>config().floatingLyrics);
  ipcMain.handle('lyrics:preview-style',(_e,style)=>{floatingLyrics.applySettings(normalizeLyrics({...style,mouseThrough:config().floatingLyrics.mouseThrough}));return true});
  ipcMain.handle('lyrics:resize',(event,height)=>{if(!floatingLyrics.owns(event.sender))throw new Error('仅桌面歌词窗口可调整高度');return floatingLyrics.resizeTo(height)});
  ipcMain.handle('favorites:add',async(_e, track)=>addFavorite(track));
  ipcMain.handle('favorites:retry-lyrics',async(_e, id)=>{
    const [sid]=songIds([id]);return refreshFavoriteLyrics(sid);
  });
  ipcMain.handle('favorites:remove',(_e,id)=>{
    const [sid]=songIds([id]);const rows=readFavorites();delete rows[sid];writeJSONAtomic(favoritesFile(),rows);
    // 移出收藏只删除索引，不主动删除用户已保存的文件。
    return true;
  });
  ipcMain.handle('favorites:play',(_e,id)=>{
    const [sid]=songIds([id]);const item=validFavorite(readFavorites()[sid],sid);
    if(!item)throw new Error('收藏中的文件已丢失');
    return {ok:true,url:localAudioUrl(item.audioPath),id:sid,name:item.name,artists:item.artists,fromCache:true};
  });
  ipcMain.handle('local:import',async(_e,kind)=>{
    if(!['files','folder'].includes(kind))throw new Error('无效导入类型');
    const result=await dialog.showOpenDialog(win,{
      title:kind==='files'?'导入本地音乐文件（将复制到下载目录）':'导入音乐文件夹（将复制到下载目录）',
      properties:kind==='files'?['openFile','multiSelections']:['openDirectory'],
      filters:kind==='files'?[{name:'音乐文件',extensions:[...AUDIO_EXTS].map(e=>e.slice(1))}]:undefined
    });
    if(result.canceled||!result.filePaths?.length)return {canceled:true,imported:0};
    return importMusic({sources:result.filePaths,destination:config().downloadDir});
  });
  ipcMain.handle('local:lyrics',(_e,name)=>{
    const full=availableLocalTrack(name);
    const sidecar=lrcSidecar(full);
    if(!fs.existsSync(sidecar))return {found:false};
    const stat=fs.statSync(sidecar);
    if(!stat.isFile()||stat.size>2*1024*1024)throw new Error('歌词文件过大或无效');
    const lrc=fs.readFileSync(sidecar,'utf8').replace(/^\uFEFF/,'');
    return {found:!!lrc.trim(),lrc,translated_lrc:''};
  });
  ipcMain.handle('local:delete', async (_e,name,confirmed) => {
    if(confirmed!==true)throw new Error('删除歌曲前必须明确确认');
    const full=availableLocalTrack(name);
    const sidecar=full.slice(0,-path.extname(full).length)+'.lrc';
    if(typeof shell.trashItem!=='function')throw new Error('当前系统不支持回收站删除');
    await shell.trashItem(full);
    // Audio must be safely in Recycle Bin before its lyric sidecar is moved.
    if(fs.existsSync(sidecar)){
      try{await shell.trashItem(sidecar)}catch(e){console.warn('歌曲已移入回收站，但歌词文件移动失败：',e.message)}
    }
    // Update the old index without invoking its filename-migration routine:
    // deleting one track must not rename any other tracks.
    try{
      const legacy=readJSON(playlistsFile(),[]);
      if(Array.isArray(legacy)&&legacy.every(p=>p&&Array.isArray(p.tracks))){
        const next=legacy.map(p=>({...p,tracks:p.tracks.filter(n=>n!==name)}));
        if(JSON.stringify(next)!==JSON.stringify(legacy))writeJSONAtomic(playlistsFile(),next);
      }
    }catch(e){console.warn('歌曲已移入回收站，旧歌单索引未更新：',e.message)}
    return {ok:true};
  });
  ipcMain.handle('local:play', (_e, name) => {
    if (typeof name !== 'string' || !name || name !== path.basename(name) || !AUDIO_EXTS.has(path.extname(name).toLowerCase())) throw new Error('无效本地文件名');
    const full=availableLocalTrack(name);
    const id = /\[(\d{1,20})\]\.[^.]+$/.exec(name)?.[1] || null;
    return {ok:true,url:localAudioUrl(full),id,name:localPlaylist.clean(name).replace(/\s*\[\d+\]\.[^.]+$/, ''),artists:'',fromCache:true};
  });
  ipcMain.handle('music:open-song', async (_e, id) => {
    const [sid] = songIds([id]);
    await shell.openExternal(`https://music.163.com/#/song?id=${sid}`);
    return true;
  });
  ipcMain.handle('local:list', async () => {
    // Reading the library must never migrate or rename legacy audio files.
    const legacy=readJSON(playlistsFile(),[]);
    if(!Array.isArray(legacy))throw Error('旧歌单索引格式损坏，原文件已保留');
    const members=new Set(legacy.flatMap(p=>Array.isArray(p?.tracks)?p.tracks:[]));
    const files=await libraryRoots.files();
    return files.map(row=>({...row,inPlaylist:members.has(row.name)||localPlaylist.tagged(row.name)}));
  });
  const localCovers=require('./local_covers').createLocalCovers({
    resolve:availableLocalTrack,
    readEmbedded:async files=>(await runCli('local-covers',files.flatMap(file=>['--file',file]),{timeoutMs:20000})).results,
    fetchDetails:async ids=>{
      const url=new URL('https://music.163.com/api/song/detail/');url.searchParams.set('ids',JSON.stringify(ids));
      const r=await net.fetch(url.href,{signal:AbortSignal.timeout(7000)});if(!r.ok)throw Error('封面服务暂时不可用');
      const data=await r.json(),result={};for(const song of data.songs||[]){const id=String(song.id);if(ids.includes(id))result[id]=song.album?.picUrl||song.al?.picUrl||'';}return result;
    },
    fetchSearch:async(title,artist)=>{
      const url=new URL('https://music.163.com/api/search/get/web');url.searchParams.set('s',title+' '+artist);url.searchParams.set('type','1');url.searchParams.set('limit','30');url.searchParams.set('offset','0');
      const response=await net.fetch(url.href,{signal:AbortSignal.timeout(7000)});if(!response.ok)throw Error('封面搜索暂时不可用');
      const data=await response.json();if(data?.code!==200||!Array.isArray(data?.result?.songs))throw Error('封面搜索结果不可用');return data.result.songs;
    }
  });
  ipcMain.handle('local:covers',(event,names)=>{assertMainSender(event);return localCovers.get(names);});
  app.on('activate', () => topPanel.unfold());
  if(process.argv.includes('--show'))topPanel.unfold();
  else if(!process.env.MUSIC_DOWNLOADER_TEST_USER_DATA)startupNotice.show();
}).catch(e=>reportStartupFailure('Electron 初始化失败',e));
}
app.on('before-quit',()=>{
  tray?.destroy();tray=null;
  startupNotice.close();
  lyricAlignment.cancel();
  clearTimeout(idleReleaseTimer);stopRightShift?.();
  exiting=true;
  try{fullscreenPlayer.close()}catch{}
  try{floatingLyrics.close()}catch{}
  try{topPanel.close()}catch{}
  onlineMedia.close();
  neteaseAccount?.cancel();officialLogin?.close();
  neteaseApiClient?.close();
  muoniumApi?.close();
  stopBackendChildren();
});
app.on('window-all-closed',()=>{if(exiting)app.quit();});
