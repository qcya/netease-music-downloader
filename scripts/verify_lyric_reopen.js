// 制作：ChatGPT（Codex）｜任务：验证歌词页加载中关闭与快速重开
'use strict';
const {app,BrowserWindow,screen,ipcMain}=require('electron');
function fail(error){console.error(error.stack||error);app.exit(1);}
process.on('unhandledRejection',fail);process.on('uncaughtException',fail);
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const root=path.join(__dirname,'..'),base=path.join(root,'.validation');
fs.mkdirSync(base,{recursive:true});
const dir=fs.mkdtempSync(path.join(base,'caption-'));
app.setPath('userData',dir);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
 ipcMain.handle('lyrics:preferences',()=>require('../lyric_preferences').normalizeLyrics({}));
 ipcMain.handle('lyrics:resize',()=>true);
 const windows=[],notifications=[],loads=[];
 class Caption extends BrowserWindow{
  constructor(config){super({...config,alwaysOnTop:false,show:false});windows.push(this);}
  showInactive(){throw Error('A blank caption must not be shown');}
  loadFile(...args){
   const file=super.loadFile(...args);
   file.then(()=>loads.push('ready'),error=>loads.push(error.code||error.message));
   return file;
  }
 }
 const parent={isDestroyed:()=>false,webContents:{send:(channel,msg)=>{if(channel==='lyrics:status')notifications.push(msg);}}};
 const ctrl=require('../floating_window').createFloatingLyricsController({BrowserWindow:Caption,Menu:{},baseDir:root,getMainWindow:()=>parent,getSettings:()=>({width:850}),screen});
 for(const interval of [0,12,30,60,90]){
  ctrl.open();if(interval)await sleep(interval);
  ctrl.close();
  ctrl.open();
  for(let i=0;i<70&&!ctrl.status().loaded;i++)await sleep(30);
  await sleep(70);
  const errors=notifications.filter(n=>n.error);
  console.log(JSON.stringify({interval,loads,errors,loaded:ctrl.status().loaded,alive:windows.filter(w=>!w.isDestroyed()).length}));
  assert.deepEqual(errors,[],'cancelled load must not show an error');
  assert.ok(ctrl.status().loaded,'the replacement window must finish loading');
  assert.equal(windows.filter(w=>!w.isDestroyed()).length,1);
  const w=windows.at(-1);
  assert.ok(!w.isVisible());
  assert.equal(await w.webContents.executeJavaScript("typeof window.floatingBridge"),'object');
  ctrl.close();await sleep(65);
 }
 console.log(JSON.stringify({ok:true,opened:windows.length,cancelled:loads.filter(s=>s!=='ready').length,errors:notifications.filter(n=>n.error).length}));
 app.quit();
}).catch(fail);
