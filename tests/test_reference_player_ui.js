'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../app/netease-hub.js'),'utf8');
class Element{
 constructor(tag='',cls='',text=''){this.tag=tag;this.children=[];this.parent=null;this.className=cls;this.textContent=text;this.dataset={};this.hidden=false;this.style={};this.classList={add:(...names)=>{this.className+=' '+names.join(' ');},remove:(...names)=>{this.className=this.className.split(' ').filter(c=>!names.includes(c)).join(' ');},toggle:(c,on)=>{this.classList.remove(c);if(on)this.classList.add(c);}};}
 append(...nodes){for(const n of nodes){n.remove();n.parent=this;this.children.push(n);}}
 prepend(...nodes){for(const n of [...nodes].reverse()){n.remove();n.parent=this;this.children.unshift(n);}}
 before(n){this.parent.append(n);}
 insertBefore(n,b){if(!b)return this.append(n);n.parent=this;this.children.splice(this.children.indexOf(b),0,n);}
 remove(){if(this.parent){this.parent.children=this.parent.children.filter(n=>n!==this);this.parent=null;}}
 replaceChildren(...nodes){this.children.forEach(n=>{n.parent=null;});this.children=[];this.append(...nodes);}
 setAttribute(k,v){this[k]=v;}addEventListener(k,v){(this.listeners??={})[k]=v;}
 querySelectorAll(selector){const out=[];for(const n of this.children){if(selector==='button'&&n.tag==='button'||selector.startsWith('.')&&n.className.split(' ').includes(selector.slice(1)))out.push(n);out.push(...n.querySelectorAll(selector));}return out;}
 querySelector(s){if(s==='.sheet-heading h2')return this.querySelector('.sheet-heading')?.children.find(c=>c.tag==='h2');return this.querySelectorAll(s)[0]||null;}
 showModal(){this.open=true;}close(){this.open=false;this.listeners?.close?.();}click(){return this.onclick?.();}
}
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
function setup(respond,initialStatus=async()=>({loggedIn:false})){const panel=new Element('main'),tabs=new Element('nav'),account=new Element('button'),volume=new Element('div'),player=new Element('div'),seek=new Element('input'),body=new Element('body');panel.append(tabs,account,volume,player,seek);body.append(panel);const calls=[];let changed,play=null,track=null;
 const listeners={};player.append(new Element('div','hero'));
 function setTrack(value){track=value;listeners['music:state']?.({detail:{track}});}
 const local=new Map();
 const bridge={localLikes:async change=>{
   if(host.changeLikes)return host.changeLikes(change);
   if(change?.track){const t=change.track;if(change.liked)local.set(t.id,t);else local.delete(t.id);}
   return [...local.values()];
 },checkRecommendations:async rows=>host.checkRows?host.checkRows(rows):rows.map(t=>t.id),
 neteaseRequest:async(op,args)=>{calls.push([op,args]);return respond(op,args);},accountStatus:initialStatus,onAccountStatus:cb=>{changed=cb;},panelAction(){}};
 const host={state:()=>({track}),cover:u=>u||'../assets/avatar.png',status(){},show(){},play:(...args)=>{play=args;},download:async()=>({ok:true}),next(){}};
 const document={addEventListener:(name,fn)=>{listeners[name]=fn;},createElement:t=>new Element(t),body,getElementById:id=>id==='account-entry'?account:id==='seek'?seek:body.querySelectorAll('#'+id)[0],querySelector:s=>({'.panel':panel,'.tabs':tabs,'.volume':volume,'.player':player}[s]||body.querySelector(s))};
 const context={window:{NeteaseDesktopHost:host,musicBridge:bridge},document,console,Promise,Set,Map,Error,String,Number,Math,Date,setTimeout,clearTimeout};vm.runInNewContext(source,context);const cloud=tabs.querySelector('.mu-cloud-playlists');return {host,cloud,calls,local,setTrack,change:v=>changed(v),body,sheet:panel.querySelector('.netease-hub'),views:context.window.NeteaseViews,get play(){return play;}};
}
const list=(id,owner)=>({id,name:'歌单'+id,creator:{userId:owner},coverImgUrl:'https://p.music.126.net/'+id});
test('guest keeps cloud login invitation; stale account playlists cannot replace current user or logout',async()=>{
 let release;const ui=setup((op,a)=>op==='userPlaylists'&&a.uid==='1'?new Promise(r=>{release=r;}):{playlist:[list('b','2')]});await flush();assert.match(ui.cloud.children[0].textContent,/登录/);
 ui.change({loggedIn:true,userId:'1'});await flush();ui.change({loggedIn:true,userId:'2'});await flush();assert.equal(ui.cloud.children[0].title,'歌单b');release({playlist:[list('a','1')]});await flush();assert.equal(ui.cloud.children[0].title,'歌单b');
 ui.change({loggedIn:false});await flush();assert.match(ui.cloud.children[0].textContent,/登录/);assert.equal(ui.calls.filter(([op])=>op==='playlistTracks').length,0);
});
test('online add presents only own writable playlists and writes only after explicit selection',async()=>{
 const ui=setup((op)=>op==='userPlaylists'?{playlist:[list('own','7'),list('subscribed','8')]}:op==='search'?{result:{songs:[{id:42,name:'测试',ar:[],al:{}}]}}:{});await flush();ui.change({loggedIn:true,userId:'7'});await flush();await ui.views.search('测试');
 const row=ui.sheet.querySelector('.track-row');assert.ok(row);const add=row.children.find(n=>n.title==='加入网易云歌单');await add.click();await flush();const picker=ui.body.querySelector('.mu-cloud-picker');assert.ok(picker);const choices=picker.querySelectorAll('.mu-cloud-choice');assert.equal(choices.length,1);assert.equal(choices[0].children[1].textContent,'歌单own');assert.equal(ui.calls.filter(([op])=>op==='playlistTracks').length,0);
 await choices[0].click();assert.deepEqual(JSON.parse(JSON.stringify(ui.calls.filter(([op])=>op==='playlistTracks'))),[['playlistTracks',{id:'own',ids:['42'],remove:false}]]);assert.ok(row.children.some(n=>n.textContent==='下载'));
});
test('changing account revokes an already open cloud picker',async()=>{
 const ui=setup(op=>op==='userPlaylists'?{playlist:[list('own','7')]}:op==='search'?{result:{songs:[{id:42,name:'测试'}]}}:{});await flush();ui.change({loggedIn:true,userId:'7'});await flush();await ui.views.search('测试');await ui.sheet.querySelector('.track-row').children.find(n=>n.title==='加入网易云歌单').click();const oldChoice=ui.body.querySelector('.mu-cloud-choice');ui.change({loggedIn:false});await oldChoice.click();assert.equal(ui.calls.filter(([op])=>op==='playlistTracks').length,0);
});

test('downloaded rows preserve local objects and remain playable through account changes',async()=>{
 let release;const tracks=[{key:'local:test.mp3',file:'test.mp3',local:true,name:'本地测试',artists:'歌手',duration_seconds:123}];const ui=setup(()=>{throw Error('Local page must not call NetEase');});let played=null;ui.host.downloadedTracks=()=>new Promise(r=>{release=r;});ui.host.openDownloads=()=>{};ui.host.playRow=(row,pool)=>{played={row,pool};};await flush();const loading=ui.views.downloads();await flush();ui.change({loggedIn:false});release(tracks);await loading;
 const row=ui.sheet.querySelector('.track-row');assert.ok(row);await row.children[0].click();assert.equal(played.row,tracks[0]);assert.equal(played.pool,tracks);assert.equal(played.row.local,true);assert.equal(ui.calls.length,0);
});
test('empty downloads explains folder placement without requesting login or network',async()=>{
 const ui=setup(()=>{throw Error('No network expected');});ui.host.downloadedTracks=async()=>[];ui.host.openDownloads=()=>{};await flush();await ui.views.downloads();assert.match(ui.sheet.querySelector('.empty').textContent,/将音乐放入下载目录/);assert.equal(ui.calls.length,0);
});
test('unconfirmed daily songs never flash, approved IDs alone are rendered and queued',async()=>{
 let release;
 const ui=setup(op=>op==='userPlaylists'?{playlist:[]}:{data:[
  {id:1,name:'only a trial',dt:178000,freeTrialInfo:{start:0,end:27}},
  {id:2,name:'short response',dt:160000},{id:3,name:'full',dt:159000}
 ]});
 ui.host.checkRows=rows=>new Promise(r=>{assert.equal(rows.length,2);release=r;});
 await flush();ui.change({loggedIn:true,userId:'7'});await flush();
 const page=ui.views.open('私人 FM');await flush();
 assert.equal(ui.sheet.querySelector('.track-row'),null);
 release(['3']);await page;
 assert.equal(ui.sheet.querySelectorAll('.track-row').length,1);
 await ui.sheet.querySelector('.row-play').click();assert.deepEqual(Array.from(ui.play[0],s=>s.id),['3']);
});
test('an entire unavailable batch fails closed and still offers refresh',async()=>{
 const ui=setup(op=>op==='userPlaylists'?{playlist:[]}:{data:[{id:9,name:'unknown',dt:150000}]});
 ui.host.checkRows=async()=>{throw Error('offline')};
 await flush();ui.change({loggedIn:true,userId:'7'});await flush();await ui.views.open('私人 FM');
 assert.equal(ui.sheet.querySelector('.track-row'),null);
 assert.equal(ui.sheet.querySelector('.mu-daily-actions').children[0].disabled,true);
 assert.equal(ui.sheet.querySelector('.mu-daily-actions').children[1].textContent,'换一批');
});
test('an old recommendation approval cannot populate the page after logout',async()=>{
 let release;
 const ui=setup(op=>op==='userPlaylists'?{playlist:[]}:{data:[{id:9,name:'old',dt:150000}]});
 ui.host.checkRows=()=>new Promise(r=>{release=r;});
 await flush();ui.change({loggedIn:true,userId:'7'});await flush();const page=ui.views.open('私人 FM');await flush();
 ui.change({loggedIn:false});release(['9']);await page;await flush();
 assert.equal(ui.sheet.querySelector('.track-row'),null);
});
test('official FM fills twelve unique recommendations, extends the playback queue and discards extension after logout',async()=>{
 let page=0;const ui=setup(op=>op==='userPlaylists'?{playlist:[]}:op==='fm'?{data:[{id:page||1,name:'Duplicate',dt:120000},...Array.from({length:2},()=>({id:++page,name:'FM '+page,dt:120000}))]}:{});await flush();ui.change({loggedIn:true,userId:'7'});await flush();await ui.views.open('私人 FM');await ui.sheet.querySelector('.row-play').click();assert.deepEqual(Array.from(ui.play[0],s=>s.id),Array.from({length:12},(_,i)=>String(i+1)));const extend=ui.play[2].extendQueue;let queued=null;await extend({direction:1,isCurrent:()=>true,updateQueue:pool=>{queued=pool;return true;}});assert.deepEqual(Array.from(queued,s=>s.id),Array.from({length:24},(_,i)=>String(i+1)));assert.equal(queued[1].key,'online:2');ui.change({loggedIn:false});const calls=ui.calls.length;assert.equal(await extend({direction:1,isCurrent:()=>true,updateQueue:()=>{throw Error('Must not update');}}),false);assert.equal(ui.calls.length,calls);
});
test('account notification does not strand a pending public home',async()=>{
 const releases=[];const ui=setup(op=>['popular','personalized'].includes(op)?new Promise(r=>releases.push(r)):{playlist:[]});await flush();const opening=ui.views.home();assert.ok(ui.sheet.querySelector('.netease-loading'));ui.change({loggedIn:false});for(const release of releases)release({playlists:[list('public','99')]});await opening;assert.equal(ui.sheet.querySelector('.netease-loading'),null);assert.equal(ui.sheet.querySelectorAll('.netease-card').length,1);
});
test('account notification preserves a pending public playlist',async()=>{
 let release;const ui=setup(op=>op==='popular'?{playlists:[list('public','99')]}:op==='personalized'?{result:[]}:op==='playlist'?new Promise(r=>{release=r;}):{playlist:[]});await flush();await ui.views.home();const opening=ui.sheet.querySelector('.netease-card').click();await flush();ui.change({loggedIn:true,userId:'7'});release({playlist:{name:'公开歌单',tracks:[{id:9,name:'公开歌曲'}],trackCount:1}});await opening;assert.equal(ui.sheet.querySelector('.netease-loading'),null);assert.equal(ui.sheet.querySelectorAll('.track-row').length,1);
});
test('current FM refreshes on login/account switch/logout and rejects old account songs',async()=>{
 let release,owner='1';const ui=setup(op=>op==='userPlaylists'?{playlist:[]}:op==='fm'&&owner==='1'?new Promise(r=>{release=r;}):{data:[{id:2,name:'账号二的FM',dt:120000}]});ui.host.show=()=>{ui.sheet.hidden=false;};await flush();await ui.views.open('私人 FM');assert.match(ui.sheet.querySelector('.empty').textContent,/登录/);ui.change({loggedIn:true,userId:'1'});await flush();assert.ok(release,'login must start official FM');owner='2';ui.change({loggedIn:true,userId:'2'});await flush();assert.equal(ui.sheet.querySelectorAll('.track-row').length,1);assert.equal(ui.sheet.querySelector('.track-row').dataset.key,'online:2');release({data:[{id:1,name:'旧账号的FM',dt:120000}]});await flush();assert.equal(ui.sheet.querySelector('.track-row').dataset.key,'online:2');ui.change({loggedIn:false});await flush();assert.equal(ui.sheet.querySelectorAll('.track-row').length,0);assert.equal(ui.sheet.querySelector('.netease-loading'),null);assert.match(ui.sheet.querySelector('.empty').textContent,/登录/);
});
test('background FM logout refreshes its content without stealing the visible settings page',async()=>{
 const ui=setup(op=>op==='userPlaylists'?{playlist:[]}:{data:[{id:7,name:'私人歌曲'}]});let reveals=0;ui.host.show=()=>{reveals++;ui.sheet.hidden=false;};await flush();ui.change({loggedIn:true,userId:'7'});await flush();await ui.views.open('私人 FM');const count=reveals;ui.sheet.hidden=true;ui.change({loggedIn:false});await flush();assert.equal(ui.sheet.hidden,true);assert.equal(reveals,count);assert.equal(ui.sheet.querySelectorAll('.track-row').length,0);assert.match(ui.sheet.querySelector('.empty').textContent,/登录/);
});
test('logout leaves a private cloud playlist and ignores its late failed request',async()=>{
 let reject;const ui=setup(op=>op==='userPlaylists'?{playlist:[list('private','7')]}:op==='playlist'?new Promise((_r,j)=>{reject=j;}):{result:[],playlists:[list('public','99')]});ui.host.show=()=>{ui.sheet.hidden=false;};await flush();ui.change({loggedIn:true,userId:'7'});await flush();const opening=ui.cloud.children[0].click();await flush();assert.ok(reject);ui.change({loggedIn:false});await flush();reject(Error('旧账号请求失效'));await opening;assert.equal(ui.sheet.querySelector('.netease-loading'),null);assert.equal(ui.sheet.querySelectorAll('.netease-card').length,1);assert.equal(ui.sheet.querySelectorAll('.netease-error').length,0);
});
test('a late initial signed-in status refreshes an already opened guest FM page',async()=>{
 let release;const ui=setup(op=>op==='userPlaylists'?{playlist:[]}:{data:[{id:8,name:'恢复账号FM',dt:120000}]},()=>new Promise(r=>{release=r;}));ui.host.show=()=>{ui.sheet.hidden=false;};await ui.views.open('私人 FM');assert.match(ui.sheet.querySelector('.empty').textContent,/登录/);release({loggedIn:true,userId:'8'});await flush();assert.equal(ui.sheet.querySelector('.track-row').dataset.key,'online:8');assert.equal(ui.sheet.querySelector('.netease-loading'),null);
});
test('local likes sit outside the cloud section, never import the special playlist and survive logout',async()=>{
 const ui=setup(op=>op==='userPlaylists'?{playlist:[{...list('10','7'),specialType:5},list('11','7')]}:{});
 await flush();ui.setTrack({id:'42',name:'本机测试',artists:'歌手'});
 const heart=ui.body.querySelector('.mu-now-like');
 await heart.click();assert.equal(heart['aria-pressed'],'true');
 ui.change({loggedIn:true,userId:'7'});await flush();
 assert.deepEqual(ui.cloud.children.map(b=>b.dataset.cloudId),['11']);
 const local=ui.body.querySelector('.mu-local-likes');
 assert.notEqual(local.parent,ui.cloud);
 assert.equal(ui.body.querySelector('.mu-cloud-create').parent.id,'mu-cloud-heading');
 ui.change({loggedIn:false});await flush();
 await local.click();assert.equal(ui.sheet.querySelector('.mu-playlist-meta').textContent,'1 首歌曲');
 assert.equal(ui.sheet.querySelector('.mu-playlist-creator').textContent,'仅保存在本机');
 assert.equal(ui.sheet.querySelector('.track-row').dataset.key,'online:42');
 assert.deepEqual(ui.calls.map(([op])=>op),['userPlaylists']);
 await heart.click();assert.equal(heart['aria-pressed'],'false');assert.equal(ui.local.size,0);
});
test('the sidebar creates a cloud playlist and adds it to the account list',async()=>{
 const ui=setup((op,args)=>{
  if(op==='userPlaylists')return {playlist:[list('existing','7')]};
  if(op==='likes')return {ids:[]};
  if(op==='createPlaylist')return {playlist:{id:'100',name:args.name}};
  throw Error(op);
 });
 ui.host.prompt=async()=> '夜间听歌';
 await flush();ui.change({loggedIn:true,userId:'7'});await flush();
 await ui.body.querySelector('.mu-cloud-create').click();
 assert.deepEqual(ui.cloud.children.map(n=>n.title),['歌单existing','夜间听歌']);
});
test('home has only recommendations and an adjacent SVG refresh that requests fresh playlists',async()=>{
 let generation=0;const ui=setup(op=>op==='personalized'?{result:[]}:op==='popular'?{playlists:[list('fresh'+(++generation),'99')]}:{playlist:[]});await flush();await ui.views.home();assert.equal(ui.sheet.querySelector('.sheet-heading').children[0].textContent,'推荐歌单');assert.equal(ui.sheet.querySelector('.home-intro'),null);const refresh=ui.sheet.querySelector('.mu-home-refresh');assert.ok(refresh.innerHTML.includes('<svg'));assert.equal(refresh.textContent,'');assert.equal(ui.sheet.querySelector('.netease-card').children[1].textContent,'歌单fresh1');await refresh.click();assert.equal(ui.sheet.querySelector('.netease-card').children[1].textContent,'歌单fresh2');assert.equal(ui.calls.filter(([op])=>op==='popular').length,2);assert.equal(ui.calls.filter(([op])=>op==='personalized').length,2);
});

test('guest heart follows late local IDs and never guesses a title match',async()=>{
 const ui=setup(()=>{});await flush();
 const heart=ui.body.querySelector('.mu-now-like');
 assert.ok(heart.hidden);
 const track={key:'local:test.wav',file:'test.wav',local:true,name:'示例'};
 ui.setTrack(track);assert.ok(!heart.hidden&&heart.disabled);
 ui.setTrack({...track,id:'42'});await heart.click();
 assert.equal(heart['aria-pressed'],'true');assert.equal(ui.local.get('42').name,'示例');
 ui.setTrack({...track,id:'42-other'});assert.ok(heart.disabled);
 ui.setTrack(null);assert.ok(heart.hidden);assert.equal(ui.calls.length,0);
});
test('rapid clicks, progress events and track changes cannot double save or target the wrong song',async()=>{
 const ui=setup(()=>{});await flush();let release,requests=[];
 ui.host.changeLikes=change=>new Promise(resolve=>{requests.push(change.track.id);release=resolve;});
 const heart=ui.body.querySelector('.mu-now-like');
 ui.setTrack({id:'42',name:'A'});const first=heart.click();const second=heart.click();await flush();
 for(let i=0;i<50;i++)ui.setTrack({id:'43',name:'B'});
 release([{id:'42',name:'A'}]);await Promise.all([first,second]);
 assert.deepEqual(requests,['42']);assert.equal(heart['aria-pressed'],'false');
 ui.setTrack({id:'42'});assert.equal(heart['aria-pressed'],'true');
 assert.equal(ui.calls.length,0);
});
test('write failure leaves previous heart and reports a local error',async()=>{
 const ui=setup(()=>{});await flush();let message;
 ui.host.changeLikes=async()=>{throw Error('disk full')};ui.host.status=t=>message=t;
 const heart=ui.body.querySelector('.mu-now-like');ui.setTrack({id:'42'});
 await heart.click();assert.equal(heart['aria-pressed'],'false');assert.ok(!heart.disabled);
 assert.match(message,/本机收藏未能保存/);
});
