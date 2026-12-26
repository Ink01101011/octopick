import {DeltaIndex,route} from 'octopick';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
const repo=path.resolve(process.argv[2]||'bantamkit');
const files=execFileSync('git',['-C',repo,'ls-files','-z','runtime-ts/src','docs'],{encoding:'utf8'}).split('\0').filter(x=>x.endsWith('.ts')||x.endsWith('.md')).sort();
const text=id=>fs.readFileSync(path.join(repo,id),'utf8');
function doc(id){const body=text(id),terms=new Map();for(const w of (id+' '+body).toLowerCase().match(/[\p{L}\p{N}_]+/gu)||[])terms.set(w,(terms.get(w)||0)+1);return{id,terms,refs:[]};}
const time=f=>{let t=performance.now(),v=f();return[performance.now()-t,v]};
const [buildMs,docs]=time(()=>files.map(doc));
const [indexMs,idx]=time(()=>{let d=new DeltaIndex();for(let v of docs)d.upsert(v);return d;});
function scan(docs,q,k=3){
 const df=new Map(q.map(t=>[t,0]));let total=0;const rows=docs.map(v=>{let len=0;for(let w of v.terms.values())len+=w;total+=len;for(let t of q)if(v.terms.has(t))df.set(t,df.get(t)+1);return{v,len};});
 const avg=total/docs.length||1;let scores=[];for(let {v,len} of rows){let s=0;for(let t of q){let tf=v.terms.get(t)||0;if(tf)s+=Math.log(1+(docs.length-df.get(t)+.5)/(df.get(t)+.5))*(tf*2.2)/(tf+1.2*(1-.75+.75*len/avg));}if(s>0)scores.push({id:v.id,score:s});}return scores.sort((a,b)=>b.score-a.score||(a.id<b.id?-1:a.id>b.id?1:0)).slice(0,k);
}
const queries=['hotindex','memory','usage','rollback','provider','tokenize','graph','conformance','yaml','pysem','cache','index','invalid','mutex','ไม่พบ','__proto__','scorer','dupe','hooks','ts2py','search','budget','python','mtime','agent','xyzzyabsent'];
const times=[[],[],[]];for(let i=-3;i<queries.length;i++){let q=[queries[(i+queries.length)%queries.length]],result=[];for(let j=0;j<3;j++){let v=(i+3+j)%3,fn=()=>{let hits=v===0?scan(files.map(doc),q):v===1?scan(docs,q):route({kind:'lexical',query:q[0],k:3},{lexical:r=>idx.lexical([r.query],r.k)}).value;return hits.map(h=>({...h,body:text(h.id)}));};let [elapsed,r]=time(fn);if(i>=0)times[v].push(elapsed);result[v]=r;}assert.deepEqual(result[1],result[0]);assert.deepEqual(result[2],result[0]);}
const stat=a=>{a.sort((a,b)=>a-b);return {p50:+a[Math.floor(a.length*.5)].toFixed(4),p95:+a[Math.floor(a.length*.95)].toFixed(4)}};
console.log(JSON.stringify({files:files.length,bytes:files.reduce((a,id)=>a+fs.statSync(path.join(repo,id)).size,0),queries:queries.length,readTokenizeMs:+buildMs.toFixed(2),indexMs:+indexMs.toFixed(2),scanRead:stat(times[0]),scanCached:stat(times[1]),indexed:stat(times[2]),exact:idx.exact('runtime-ts/src/memory/store.ts')}));
