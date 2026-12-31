'use strict';
(()=>{
 const mounted=new WeakMap();
 // A provider can time syllables, isolated combining marks or even half an emoji.
 // Retain the intervals unchanged, grouping only the visible characters.
 const graphemes=new Intl.Segmenter(undefined,{granularity:'grapheme'});
 const tokens=new Intl.Segmenter(undefined,{granularity:'word'});
 const perCharacter=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
 function captionUnits(words){
  const units=[],pieces=words.map(w=>w.text.replace(/\s*\n\s*/g,' ')),line=pieces.join('');
  const breaks=new Set();
  for(const {index} of graphemes.segment(line))breaks.add(index);
  for(const {index,segment,isWordLike} of tokens.segment(line)){
   if(!isWordLike||perCharacter.test(segment))continue;
   for(let j=1;j<segment.length;j++)breaks.delete(index+j);
  }
  let offset=0;
  for(const [i,word] of words.entries()){
   const text=pieces[i],last=units.at(-1);
   const join=last&&!breaks.has(offset);
   offset+=text.length;
   const unit=join?last:{text:'',intervals:[]};
   if(!join)units.push(unit);
   unit.text+=text;
   // Punctuation, whitespace and missing timings must not create a vocal cue.
   if(word.duration>0&&/[\p{L}\p{N}\p{M}\p{Extended_Pictographic}]/u.test(text))
    unit.intervals.push({start:word.time,end:word.time+word.duration});
  }
  return units;
 }
 function activeUnit(units,time){
  let current=-1,latest=-Infinity;
  for(let i=0;i<units.length;i++)for(const interval of units[i].intervals){
   if(interval.start<=time&&interval.start>=latest&&time<interval.end){current=i;latest=interval.start;}
  }
  return current;
 }
 function paintTranslation(node,line){
  // A translation is not a word alignment. Keep the complete sentence steady.
  const text=line?.translation||'';
  if(node.textContent!==text)node.textContent=text;
 }
 function paint(node,line,time){
  const words=line?.words,text=(line?.text||'').replace(/\s*\n\s*/g,' ');
  let entry=mounted.get(node);
  if(!words?.length){
   if(entry!==text){node.textContent=text;mounted.set(node,text);}
   return;
  }
  if(!entry||entry.words!==words||entry.text!==text){
   const units=captionUnits(words);
   if(units.map(u=>u.text).join('').trim()!==text.trim()||!units.some(u=>u.intervals.length)){
    node.textContent=text;entry={text,words,units:[],active:-1};
   }else{
    const spans=units.map(unit=>{
     const span=document.createElement('span');
     span.className='timed-word';span.textContent=unit.text;return span;
    });
    node.replaceChildren(...spans);entry={text,words,units,spans,active:-1};
   }
   mounted.set(node,entry);
  }
  const index=activeUnit(entry.units,time);
  if(index!==entry.active){
   entry.spans[entry.active]?.classList.remove('is-singing');
   entry.spans[index]?.classList.add('is-singing');
   entry.active=index;
  }
 }
 // Only runs while this caption is visible and its song is playing; a hidden or
 // paused caption owns no animation loop. New clock samples also handle seeks.
 function clock(paintFrame){let raf=0,base=0,at=0,playing=false;function stop(){cancelAnimationFrame(raf);raf=0;}function draw(){paintFrame(base+(playing?(performance.now()-at)/1000:0));if(playing&&!document.hidden)raf=requestAnimationFrame(draw);}return {sample(time,run){stop();base=Number(time)||0;at=performance.now();playing=!!run;draw();},stop};}
 window.MusicWords=Object.freeze({paint,paintTranslation,captionUnits,activeUnit,clock});
})();
