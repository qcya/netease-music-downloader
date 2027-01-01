// 制作：ChatGPT（Codex）｜任务：本机红心和旧记录迁移
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createLocalLikes}=require('../local_likes');
const memory=()=>{
 let data=null;
 const open=()=>createLocalLikes({read:()=>data,write:v=>{data=JSON.parse(JSON.stringify(v));},legacy:()=>({'uid:1':{ids:[],recovery:['11','12','13','11','bad']}})});
 return open;
};
test('restore three recovered tracks once, persist metadata, unlikes and empty list across restarts',()=>{
 const open=memory();
 assert.deepEqual(open().list().map(t=>t.id),['11','12','13']);
 open().update({details:[{id:'11',name:'第一首',artists:'作者'},{id:'99',name:'extra'}]});
 assert.equal(open().list()[0].name,'第一首');
 open().update({track:{id:'12'},liked:false});
 open().update({details:[{id:'12',name:'迟到的详情'}]});
 assert.deepEqual(open().list().map(t=>t.id),['11','13']);
 for(const id of ['11','13'])open().update({track:{id},liked:false});
 assert.deepEqual(open().list(),[]);
 const update={track:{id:13,name:'新歌',url:'private',artists:'歌手'},liked:true};
 open().update(update);open().update(update);
 assert.equal(open().list().length,1);assert.equal(open().list()[0].url,undefined);
});
test('bad data and failed writes cannot silently erase or confirm a like',()=>{
 const store=createLocalLikes({read:()=>[],write:()=>{throw Error('disk full')}});
 assert.throws(()=>store.update({track:{id:'11'},liked:true}),/disk full/);
 assert.throws(()=>store.update({track:{id:'x'},liked:true}));
 assert.throws(()=>createLocalLikes({read:()=>({})}).list());
});
test('multiple account records do not silently combine private libraries',()=>{
 const store=createLocalLikes({read:()=>null,write(){},legacy:()=>({'uid:1':{ids:['11']},'uid:2':{ids:['22']}}),user:()=> '2'});
 assert.deepEqual(store.list().map(t=>t.id),['22']);
});
