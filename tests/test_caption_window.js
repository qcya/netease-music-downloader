// 制作：ChatGPT（Codex）｜任务：隔离旧歌词窗口迟到的回调，保留真实错误
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {createFloatingLyricsController}=require('../floating_window');
function fixture(){
 const windows=[],events=[];
 class Caption extends EventEmitter{
  constructor(){
   super();windows.push(this);this.dead=false;
   this.webContents=Object.assign(new EventEmitter(),{id:windows.length,send(){},setWindowOpenHandler(){}});
  }
  isDestroyed(){return this.dead;}
  hide(){}
  showInactive(){}
  setIgnoreMouseEvents(){}
  loadFile(){return new Promise((_ok,reject)=>{this.reject=reject;});}
  close(){this.closing=true;}
  finishClose(){this.dead=true;this.emit('closed');}
 }
 const parent={isDestroyed:()=>false,webContents:{send:(name,event)=>events.push(event)}};
 const ctrl=createFloatingLyricsController({BrowserWindow:Caption,Menu:{},baseDir:'.',getSettings:()=>({width:800}),getMainWindow:()=>parent});
 return {windows,ctrl,events};
}
test('a cancelled floating page cannot fail or close the window that replaced it',async()=>{
 const {windows,ctrl,events}=fixture();
 ctrl.open();const old=windows[0];ctrl.close();old.finishClose();
 ctrl.open();const fresh=windows[1];fresh.webContents.emit('did-finish-load');
 old.reject(Error('ERR_FAILED (-2) loading floating-lyrics.html'));await new Promise(r=>setImmediate(r));
 assert.deepEqual(events.filter(e=>e.error),[]);
 assert.ok(!fresh.closing&&ctrl.status().loaded);
});
test('fast open during asynchronous close owns a distinct window and ignores stale events',()=>{
 const {windows,ctrl,events}=fixture();
 ctrl.open();ctrl.close();ctrl.open();assert.equal(windows.length,2);
 windows[0].webContents.emit('did-finish-load');
 assert.equal(ctrl.status().loaded,false);
 windows[0].webContents.emit('did-fail-load',{},-2,'ERR_FAILED',null,true);
 windows[0].finishClose();windows[1].webContents.emit('did-finish-load');
 assert.equal(ctrl.status().loaded,true);
 assert.ok(ctrl.owns(windows[1].webContents));
 assert.deepEqual(events.filter(e=>e.error),[]);
});
test('a real page load failure is reported once without a raw filesystem path',async()=>{
 const {windows,ctrl,events}=fixture();
 ctrl.open();const w=windows[0];
 w.webContents.emit('did-fail-load',{},-2,'ERR_FAILED','file:///local/path',true);
 w.reject(Error('ERR_FAILED (-2) loading file:///local/path'));await new Promise(r=>setImmediate(r));
 const errors=events.filter(e=>e.error);
 assert.equal(errors.length,1);assert.match(errors[0].error,/歌词/);assert.doesNotMatch(errors[0].error,/file:|local\/path/);
 assert.equal(ctrl.status().open,false);
});
