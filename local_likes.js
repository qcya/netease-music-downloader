// 制作：ChatGPT（Codex）｜任务：纯本机收藏与一次性迁移
'use strict';
const valid=id=>/^\d{1,20}$/.test(id);
function clean(t){
 const id=String(t?.id??'');
 if(!valid(id))throw Error('缺少歌曲编号');
 const text=(value,max)=>typeof value==='string'?value.trim().slice(0,max):'';
 const cover=text(t.cover_url,2048);
 return {id,name:text(t.name,512),artists:text(t.artists,512),
  cover_url:/^https?:\/\/[^/]+\.music\.126\.net\//i.test(cover)?cover:'',
  duration_seconds:Number.isFinite(t.duration_seconds)?Math.max(0,t.duration_seconds):0};
}
function createLocalLikes({read,write,legacy=()=>({}),user=()=>null}){
 function list(){
  const saved=read();
  if(saved!==null){
   if(!Array.isArray(saved))throw Error('本机喜欢列表格式错误，原文件已保留');
   return saved.map(clean);
  }
  // Only a missing file triggers migration. An empty array is a real deletion.
  const prior=legacy(),keys=Object.keys(prior).filter(k=>/^uid:\d+$/.test(k));
  const entry=prior['uid:'+user()]??(keys.length===1?prior[keys[0]]:null);
  if(!entry)return [];
  const ids=new Set([...(entry.ids||[]),...(entry.recovery||[])].map(String).filter(valid));
  const rows=[...ids].map(id=>clean({id}));
  write(rows);return rows;
 }
 function update(change){
  let rows=list();
  if(Array.isArray(change?.details)){
   // A delayed metadata reply may fill blanks, never restore removed songs.
   const byId=new Map(change.details.slice(0,100).map(t=>{const row=clean(t);return [row.id,row];}));
   rows=rows.map(t=>!t.name&&byId.get(t.id)?.name?byId.get(t.id):t);
  }else{
   const row=clean(change?.track);
   if(typeof change.liked!=='boolean')throw Error('请选择喜欢或取消喜欢');
   if(change.liked){
    if(!rows.some(t=>t.id===row.id))rows.unshift(row);
   }else rows=rows.filter(t=>t.id!==row.id);
  }
  write(rows);
  return rows;
 }
 return {list,update};
}
module.exports={createLocalLikes};
