import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {registerHooks} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {projectRuns,route} from 'octopick';
const repo=path.resolve(process.argv[2]||'bantamkit');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'bantam-perf-'));
process.env.HOME=path.join(tmp,'home'); fs.mkdirSync(process.env.HOME);
process.env.BANTAMKIT_INDEX_DIR=path.join(tmp,'indexes');
registerHooks({resolve(s,c,next){try{return next(s,c)}catch(e){if(s.endsWith('.js')&&c.parentURL?.startsWith('file:')){const u=new URL(s,c.parentURL);u.pathname=u.pathname.replace(/\.js$/,'.ts');if(fs.existsSync(fileURLToPath(u)))return next(u.href,c);}throw e;}}});
const load=p=>import(pathToFileURL(path.join(repo,'runtime-ts/src',p)).href);
const {MemoryStore}=await load('memory/store.ts');
const {formatFact}=await load('memory/factfile.ts');
const {buildWeak}=await load('touch/graph.ts');
const {cmpCodepoint}=await load('pysem.ts');
const opts={create:false,indexBudget:50_000_000,today:()=> '2026-01-01',now:()=> '2026-01-01T00:00:00Z'};
const ms=f=>{const t=performance.now();const val=f();return [performance.now()-t,val]};
function stat(a){a.sort((x,y)=>x-y);return {p50:+a[Math.floor(a.length*.5)].toFixed(4),p95:+a[Math.floor(a.length*.95)].toFixed(4)}}
function bench(f,n=45){for(let i=0;i<5;i++)f(i);return stat(Array.from({length:n},(_,i)=>ms(()=>f(i))[0]));}
const output=(kind,data)=>console.log(JSON.stringify({kind,...data}));
const names=i=>'fact-'+String(i).padStart(6,'0');
const sig=p=>{let s=fs.lstatSync(p,{bigint:true});return [s.dev,s.ino,s.mtimeNs,s.ctimeNs,s.size].join(':')};
function createStore(n,tag=''){const root=path.join(tmp,'store-'+n+tag);fs.mkdirSync(path.join(root,'facts'),{recursive:true});for(let i=0;i<n;i++){let name=names(i);fs.writeFileSync(path.join(root,'facts',name+'.md'),formatFact({name,type:'reference',description:'module'+i+' service'+(i%50)+' component'+(i%300)+' commonword',body:'details for '+name,links:[names((i+1)%n)],keywords:['topic'+(i%100)],created:'2026-01-01',last_recalled:null}));}return root;}
function shard(s){return createHash('sha256').update(s).digest()[0] & 63;}
function sidecar(s){const idx=s.index();idx.refresh('full'); const d=path.join(tmp,'side-'+path.basename(s.root));fs.mkdirSync(d);let maps=Array.from({length:64},()=>Object.create(null)); assert.equal(idx.skipped.size,0);assert.equal(idx.loose.length,0);idx.cols().name.forEach((n,i)=>maps[shard(n)][n]=idx.cols().file[i]||n+'.md');maps.forEach((m,i)=>fs.writeFileSync(path.join(d,i+'.json'),JSON.stringify(m)));const header=JSON.parse(fs.readFileSync(idx.path,'utf8'));const manifest={head:idx.path,headSig:sig(idx.path),dir:idx.dir,dirSig:sig(idx.dir),expires:Date.parse(header.full_at)+600000};fs.writeFileSync(path.join(d,'manifest.json'),JSON.stringify(manifest));return {d,maps,manifest};}
function guarded(s,m){return s.probeFacts() && Date.now()<m.expires && sig(m.head)===m.headSig && sig(m.dir)===m.dirSig;}
function sideRead(s,d,n){try{let m=JSON.parse(fs.readFileSync(path.join(d,'manifest.json'),'utf8'));if(guarded(s,m)){let map=JSON.parse(fs.readFileSync(path.join(d,shard(n)+'.json'),'utf8'));if(!Object.hasOwn(map,n))return null;let f=s.factNamed(map[n],n);if(f!==null)return f;}}catch{}return s.lookup(n,false);}
function optimized(s){const base=s.pool.bind(s);s.pool=(q,skipped,everyRow)=>{let p=base(q,skipped,everyRow);if(!p.indexed||everyRow)return p;let count=0;for(let seg of p.segs.values())for(let j=0;j<seg.length;j+=3)count+=seg[j+1];if(count>p.names.length*.3)return p;let set=new Set();for(let seg of p.segs.values())for(let j=0;j<seg.length;j+=3)for(let i=seg[j];i<seg[j]+seg[j+1];i++)set.add(i);let ids=[...set].sort((a,b)=>a-b),map=new Map(ids.map((id,i)=>[id,i])),stale=new Set(p.stale);let segs=new Map();for(let [t,seg] of p.segs){let a=[];for(let j=0;j<seg.length;j+=3)a.push(map.get(seg[j]),seg[j+1],seg[j+2]);segs.set(t,a);}return {...p,names:ids.map(i=>p.names[i]),lengths:ids.map(i=>p.lengths[i]),types:ids.map(i=>p.types[i]),stale:ids.flatMap((id,i)=>stale.has(id)?[i]:[]),files:ids.map(i=>p.files[i]),segs};};return s;}
function external(s){
 const base=s.pool.bind(s);s.pool=(q,skipped,everyRow)=>{let p=base(q,skipped,everyRow);if(!p.indexed||everyRow)return p;
  let projection=projectRuns(p.segs,p.names.length);if(!projection)return p;
  const {ids,runs}=projection,stale=new Set(p.stale);
  return {...p,names:ids.map(i=>p.names[i]),lengths:ids.map(i=>p.lengths[i]),types:ids.map(i=>p.types[i]),stale:ids.flatMap((id,i)=>stale.has(id)?[i]:[]),files:ids.map(i=>p.files[i]),segs:runs};
 };return s;
}
for(let n of [100,1000,10000]){
 let root=createStore(n),warm=new MemoryStore(root,opts);warm.index().refresh('full');let [build,side]=ms(()=>sidecar(warm));let inline=optimized(new MemoryStore(root,opts)),packaged=external(new MemoryStore(root,opts));inline.index().refresh('fast');packaged.index().refresh('fast');assert.equal(warm.recall('commonword',3,false).length,3);
 const qs=Array.from({length:100},(_,i)=>{let r=i%10;return r<3?['exact',r===0?'miss-'+i:names((i*227)%n)]:r<6?['lexical','module'+((i*227)%n)]:r<8?['lexical','topic'+i%100+' service'+i%50]:r===8?['lexical','commonword']:['lexical','nothingfound'+i];});
 function run(v,[kind,q]){
    let s=v===0?new MemoryStore(root,opts):v===1?optimized(new MemoryStore(root,opts)):v===2?external(new MemoryStore(root,opts)):v===3?warm:v===4?inline:packaged;
    let exact=()=>v===1||v===2?sideRead(s,side.d,q):s.lookup(q,false),lexical=()=>s.recall(q,3,false);
    return v===2||v===5?route({kind,query:q,k:3},{exact,lexical}).value:kind==='exact'?exact():lexical();
 }
 let groups=[[],[],[],[],[],[]],byClass={exact:[],rare:[],medium:[],broad:[],miss:[]};
 for(let i=-10;i<100;i++){let q=qs[(i+100)%100],results=[],lat=[];for(let j=0;j<6;j++){let v=(i+12+j)%6;let [t,ans]=ms(()=>run(v,q));if(i>=0)groups[v].push(t);results[v]=ans;lat[v]=t;}for(let j=1;j<6;j++)assert.deepEqual(results[j],results[0]);if(i>=0){let r=i%10,name=r<3?'exact':r<6?'rare':r<8?'medium':r===8?'broad':'miss';byClass[name].push(lat);}}
 const keys=['freshBase','freshInline','freshPackage','warmBase','warmInline','warmPackage'];output('standalone',{n,buildMs:+build.toFixed(2),stats:Object.fromEntries(keys.map((k,i)=>[k,stat(groups[i].slice())])),totalMs:Object.fromEntries(keys.map((k,i)=>[k,+groups[i].reduce((a,b)=>a+b,0).toFixed(2)])),classes:Object.fromEntries(Object.entries(byClass).map(([name,rows])=>[name,Object.fromEntries(keys.map((k,i)=>[k,stat(rows.map(x=>x[i]))]))]))});
 // External edits, alias rename, malformed fallback: compare new stores against baseline.
 const target=path.join(root,'facts',names(0)+'.md');fs.renameSync(target,path.join(root,'facts','alias.md'));assert.deepEqual(run(2,['exact',names(0)]),run(0,['exact',names(0)]));
 fs.writeFileSync(path.join(root,'facts','broken.md'),'invalid');const x=external(new MemoryStore(root,opts)),y=new MemoryStore(root,opts),sx=[],sy=[];assert.deepEqual(x.recall('commonword',3,false,0,sx),y.recall('commonword',3,false,0,sy));assert.deepEqual(sx,sy);
}
fs.rmSync(tmp,{recursive:true,force:true});
