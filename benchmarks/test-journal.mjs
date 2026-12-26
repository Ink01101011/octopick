import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DeltaIndex} from 'octopick';
import {performance} from 'node:perf_hooks';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'adaptive-journal-'));
function syncDir(dir){let f=fs.openSync(dir,'r');try{fs.fsyncSync(f)}finally{fs.closeSync(f)}}
function writeAtomic(file,buf){let tmp=file+'.tmp',f=fs.openSync(tmp,'w');try{fs.writeFileSync(f,buf);fs.fsyncSync(f)}finally{fs.closeSync(f)}fs.renameSync(tmp,file);syncDir(path.dirname(file));}
function append(file,record){let f=fs.openSync(file,'a');try{fs.writeFileSync(f,JSON.stringify(record)+'\n');fs.fsyncSync(f)}finally{fs.closeSync(f)}}
const gen=(i,r=0)=>({id:'id'+i,terms:[['common',1],['group'+i%100,2],['unique'+i+'r'+r,1]],refs:['file'+i%200]});
const build=docs=>{let idx=new DeltaIndex();for(let d of docs.values())idx.upsert({...d,terms:new Map(d.terms)});return idx;};
const measure=f=>{let t=performance.now(),v=f();return[performance.now()-t,v]};
const stat=a=>{a.sort((a,b)=>a-b);return {p50:+a[Math.floor(a.length*.5)].toFixed(4),p95:+a[Math.floor(a.length*.95)].toFixed(4)}};
for(let n of [1000,10000,50000]){
 let base=new Map(Array.from({length:n},(_,i)=>['id'+i,gen(i)])),initial=JSON.stringify([...base.values()]),full=path.join(root,'full-'+n+'.json'),snapshot=path.join(root,'snap-'+n+'.json'),log=path.join(root,'log-'+n+'.jsonl');
 writeAtomic(full,initial);writeAtomic(snapshot,initial);writeAtomic(log,'');
 let deltaIndex=build(base),fullTimes=[],deltaTimes=[];
 for(let r=-3;r<30;r++){
  let d=gen(((r+3)*137)%n,r+4),record=r%3===0?{op:'delete',id:d.id}:{op:'upsert',doc:d};
  const a=()=>{if(record.op==='delete')base.delete(d.id);else base.set(d.id,d);writeAtomic(full,JSON.stringify([...base.values()]));return build(base);};
  const b=()=>{append(log,record);if(record.op==='delete')deltaIndex.delete(d.id);else deltaIndex.upsert({...d,terms:new Map(d.terms)});};
  let ta,tb,rebuilt;if(r%2===0){[ta,rebuilt]=measure(a);[tb]=measure(b)}else{[tb]=measure(b);[ta,rebuilt]=measure(a)}
  assert.deepEqual(deltaIndex.lexical(['group'+((r+3)*137)%n%100]),rebuilt.lexical(['group'+((r+3)*137)%n%100]));assert.equal(deltaIndex.size,rebuilt.size);if(r>=0){fullTimes.push(ta);deltaTimes.push(tb);}
 }
 function open(file){return new Map(JSON.parse(fs.readFileSync(file,'utf8')).map(d=>[d.id,d]));}
 let [fullOpen,loaded]=measure(()=>build(open(full)));
 let [deltaOpen,reopened]=measure(()=>{let d=build(open(snapshot));for(let line of fs.readFileSync(log,'utf8').trim().split('\n')){if(!line)continue;let r=JSON.parse(line);if(r.op==='delete')d.delete(r.id);else d.upsert({...r.doc,terms:new Map(r.doc.terms)});}return d;});
 assert.equal(reopened.size,loaded.size);assert.equal(reopened.totalLength,loaded.totalLength);for(let i=0;i<100;i++){assert.deepEqual(reopened.lexical(['group'+i]),loaded.lexical(['group'+i]));assert.deepEqual(reopened.related('file'+i),loaded.related('file'+i));}
 console.log(JSON.stringify({n,full:stat(fullTimes),journal:stat(deltaTimes),fullOpenMs:+fullOpen.toFixed(2),replayOpenMs:+deltaOpen.toFixed(2),snapshotBytes:fs.statSync(snapshot).size,logBytes:fs.statSync(log).size,fullBytes:fs.statSync(full).size}));
}
fs.rmSync(root,{recursive:true,force:true});
