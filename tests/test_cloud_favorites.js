// 制作：ChatGPT（Codex）｜任务：红心写入必须走当前登录账号的喜欢接口
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createNeteaseService}=require('../netease_service');
test('add and remove favorite use authenticated NetEase like, never generic playlist mutation',async()=>{
 const sent=[];
 const service=createNeteaseService({client:{invoke(){throw Error('anonymous write');}},accountRequest:async(...msg)=>{sent.push(msg);return {body:{code:200}};}});
 for(const like of [true,false]){
  await service.request('like',{like,id:'70014',playlistId:'61002'});
  const [endpoint,params,binding]=sent.at(-1);
  assert.equal(endpoint,'/weapi/radio/like');
  assert.deepEqual(binding,['like',[70014,like]]);
  assert.equal(String(params.trackId),'70014');assert.equal(params.like,like);
 }
 assert.equal(sent.length,2);
 await assert.rejects(service.request('like',{id:'0.5',like:true}));
 await assert.rejects(service.request('like',{id:'70014',like:'false'}));
 assert.equal(sent.length,2);
});
test('reading likes and writing a normal user playlist keep separate authenticated contracts',async()=>{
 const sent=[],service=createNeteaseService({client:{invoke(){throw Error('anonymous request');}},accountRequest:async(...msg)=>{sent.push(msg);return {body:{code:200,ids:['5']}};}});
 const likes=await service.request('likes',{uid:'7'});
 assert.deepEqual(likes.ids,['5']);assert.deepEqual(sent.at(-1)[2],['likeList',[7]]);
 await service.request('playlistTracks',{id:'61002',ids:['70014'],remove:false});
 assert.deepEqual(sent.at(-1)[2],['playlistTracks',['add',61002,'70014']]);
});
