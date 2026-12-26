import assert from 'node:assert/strict';
import {DeltaIndex,projectRuns,route} from 'octopick';
import {performance} from 'node:perf_hooks';
const idx=new DeltaIndex();
idx.upsert({id:'abc',terms:new Map([['order',2],['refund',1]]),refs:['billing']});
idx.upsert({id:'def',terms:new Map([['order',1],['shipping',2]]),refs:['shipping']});
assert.equal(route({kind:'exact',query:'abc'},{exact:r=>idx.exact(r.query)}).value,true);
assert.deepEqual(route({kind:'related',query:'billing'},{related:r=>idx.related(r.query)}).value,['abc']);
assert.equal(route({kind:'semantic',query:'order',fallback:'lexical'},{lexical:r=>idx.lexical([r.query])}).route,'lexical');
assert.equal(route({kind:'semantic',query:'order'},{semantic:r=>[r.query]}).route,'semantic');
assert.throws(()=>route({kind:'semantic',query:'order'},{}),/unsupported/);
assert.throws(()=>route({kind:'__proto__',query:'x'},{}),/invalid route/);
assert.throws(()=>route({kind:'exact',query:'abc'},{exact:()=>{throw new Error('I/O')}}),/I\/O/);
assert.equal(route({kind:'exact',query:'notreal'},{exact:r=>idx.exact(r.query)}).value,false);
assert.equal(projectRuns(new Map([['x',[1,1,2,4,1,3]],['y',[4,1,1]]]),10).ids.join(),'1,4');
assert.equal(projectRuns(new Map([['x',[1,9,2]]]),10),null);
assert.equal(projectRuns(new Map([['x',[5,8,2]]]),10),null);
assert.equal(projectRuns(new Map([['x',[2,1,2,1,1,3]]]),10),null);
assert.equal(projectRuns(new Map(),10).ids.length,0);
assert.throws(()=>idx.upsert({id:'abc',terms:new Map([['order',-1]])}),/invalid/);
assert.equal(idx.df('order'),2);
assert.deepEqual(idx.related('billing'),['abc']);
idx.upsert({id:'abc',terms:new Map([['pay',1]]),refs:['payments']});
assert.equal(idx.df('order'),1);assert.deepEqual(idx.related('billing'),[]);assert.deepEqual(idx.related('payments'),['abc']);assert.equal(idx.totalLength,4);
assert.equal(idx.delete('abc'),true);assert.equal(idx.delete('abc'),false);assert.equal(idx.totalLength,3);
function stat(a){a.sort((x,y)=>x-y);return {p50:+a[Math.floor(a.length*.5)].toFixed(4),p95:+a[Math.floor(a.length*.95)].toFixed(4)}}
const measure=f=>{let t=performance.now();let v=f();return [performance.now()-t,v]};
const gen=(i,r=0)=>({id:'id'+i,terms:new Map([['common',1],['group'+i%100,2],['unique'+i+'r'+r,1]]),refs:['file'+i%200,'rev'+r]});
const build=docs=>{let x=new DeltaIndex();for(let v of docs.values())x.upsert(v);return x;};
for(let n of [100,1000,10000,50000]){
 const corpus=new Map(Array.from({length:n},(_,i)=>['id'+i,gen(i)]));let [buildMs,d]=measure(()=>build(corpus)),full=[],delta=[],baselineQuery=[],deltaQuery=[];
 // Against independent exhaustive scan/sort using same stated BM25 formula.
 function scan(q,k=10){let df=new Map(q.map(t=>[t,0])),total=0;for(let v of corpus.values()){for(let w of v.terms.values())total+=w;for(let t of q)if(v.terms.has(t))df.set(t,df.get(t)+1);}
 let avg=total/corpus.size||1,a=[];for(let v of corpus.values()){let len=[...v.terms.values()].reduce((a,b)=>a+b,0),s=0;for(let t of q){let tf=v.terms.get(t)||0;if(tf)s+=Math.log(1+(corpus.size-df.get(t)+.5)/(df.get(t)+.5))*(tf*2.2)/(tf+1.2*(1-.75+.75*len/avg));}if(s>0)a.push({id:v.id,score:s});}return a.sort((a,b)=>b.score-a.score||(a.id<b.id?-1:a.id>b.id?1:0)).slice(0,k);}
 for(let r=-5;r<30;r++){
  let i=((r+5)*137)%n,v=gen(i,r+6);let op=r%3===0?'delete':'upsert';if(op==='delete')corpus.delete(v.id);else corpus.set(v.id,v);
  let [a,rebuilt]=measure(()=>build(corpus));let [b]=measure(()=>op==='delete'?d.delete(v.id):d.upsert(v));
  assert.equal(d.size,rebuilt.size);assert.equal(d.totalLength,rebuilt.totalLength);assert.equal(d.exact(v.id),corpus.has(v.id));assert.deepEqual(d.related('file'+i%200),rebuilt.related('file'+i%200));assert.deepEqual(d.related('rev'+(r+6)),rebuilt.related('rev'+(r+6)));
  let q=['group'+i%100,'unique'+i+'r'+(r+6)];let [x,expected]=measure(()=>scan(q));let [y,actual]=measure(()=>d.lexical(q,10));assert.deepEqual(actual,expected);assert.deepEqual(actual,rebuilt.lexical(q,10));assert.equal(d.df(q[0]),rebuilt.df(q[0]));
  if(r>=0){full.push(a);delta.push(b);baselineQuery.push(x);deltaQuery.push(y);}
 }
 console.log(JSON.stringify({n,buildMs:+buildMs.toFixed(2),fullRebuild:stat(full),deltaUpdate:stat(delta),exhaustive:stat(baselineQuery),deltaQuery:stat(deltaQuery)}));
}
