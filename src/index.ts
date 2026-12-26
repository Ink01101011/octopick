// Domain-neutral, synchronous, no storage or model dependency.
export type Runs = ReadonlyMap<string, readonly number[]>;
export type Projection = { ids: number[]; runs: Map<string, number[]> };
/** A null projection means use the original dense path. Global corpus statistics
 * must stay with the caller. Invalid runs are NOT interpreted as an empty result. */
export function projectRuns(runs: Runs, rowCount: number, threshold = .3): Projection | null {
  if (!Number.isSafeInteger(rowCount) || rowCount < 0 || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) return null;
  let count = 0;
  for (const run of runs.values()) {
    if (run.length % 3 !== 0) return null;
    let end = 0;
    for (let j = 0; j < run.length; j += 3) {
      const a = run[j]!, c = run[j+1]!, w = run[j+2]!;
      if (!Number.isSafeInteger(a) || !Number.isSafeInteger(c) || a < end || c < 1 || a+c > rowCount || !Number.isFinite(w) || w < 0) return null;
      end = a+c;
      if (w > 0) count += c;
      if (count > rowCount * threshold) return null;
    }
  }
  const set = new Set<number>();
  for (const run of runs.values()) for (let j = 0; j < run.length; j += 3) if (run[j+2]! > 0) {
    for (let i=run[j]!;i<run[j]!+run[j+1]!;i++) set.add(i);
  }
  const ids = [...set].sort((a,b)=>a-b);
  const map = new Map(ids.map((id,i)=>[id,i]));
  const result = new Map<string, number[]>();
  for (const [t, run] of runs) {
    const a: number[] = [];
    for (let j=0;j<run.length;j+=3) if (run[j+2]! > 0) a.push(map.get(run[j]!)!,run[j+1]!,run[j+2]!);
    result.set(t,a);
  }
  return {ids,runs:result};
}
export type Route = 'exact' | 'lexical' | 'related' | 'semantic';
export type Request = { kind: Route; query: string; k?: number; fallback?: 'lexical' };
export type Backend<R> = (request: Request) => R;
export type Backends<R> = Partial<Record<Route, Backend<R>>>;
export type Routed<R> = { route: Route; value: R };
/** Missing route is unsupported, not a legitimate no-hit response. Only explicit
 * semantic fallback is allowed. Backend errors propagate, not converted to misses. */
export function route<R>(request: Request, backends: Backends<R>): Routed<R> {
  if (!['exact','lexical','related','semantic'].includes(request.kind)) throw new Error('invalid route');
  const fn = Object.hasOwn(backends,request.kind) ? backends[request.kind] : undefined;
  if (fn) return { route: request.kind, value: fn(request) };
  if (request.kind === 'semantic' && request.fallback === 'lexical' && Object.hasOwn(backends,'lexical') && backends.lexical)
    return { route:'lexical',value:backends.lexical({...request,kind:'lexical'}) };
  throw new Error('unsupported route: '+request.kind);
}

export type DocumentInput = { id: string; terms: ReadonlyMap<string, number>; refs?: readonly string[] };
type StoredDocument = { terms: Map<string, number>; refs: Set<string>; length: number };
export type Hit = { id: string; score: number };
/** A second independent POC backend: stable string IDs and incremental inverted
 * postings, exact adjacency. Consumers decide tokenization and persistence. */
export class DeltaIndex {
  private docs = new Map<string, StoredDocument>();
  private postings = new Map<string, Map<string, number>>();
  private edges = new Map<string, Set<string>>();
  private total = 0;
  get size(): number { return this.docs.size; }
  get totalLength(): number { return this.total; }
  exact(id: string): boolean { return this.docs.has(id); }
  related(ref: string): string[] { return [...(this.edges.get(ref) ?? [])].sort(); }
  df(term: string): number { return this.postings.get(term)?.size ?? 0; }
  upsert(input: DocumentInput): void {
    if (typeof input.id !== 'string' || !input.id) throw new TypeError('invalid id');
    const terms = new Map<string, number>(); let length = 0;
    for (const [t,w] of input.terms) {
      if (typeof t !== 'string' || !t || !Number.isSafeInteger(w) || w <= 0) throw new TypeError('invalid term weight');
      terms.set(t,w); length += w;
    }
    if (!Number.isSafeInteger(length)) throw new TypeError('invalid length');
    const refs = new Set(input.refs ?? []);
    for (const ref of refs) if (typeof ref !== 'string' || !ref) throw new TypeError('invalid ref');
    const old = this.docs.get(input.id);
    if (!Number.isSafeInteger(this.total-(old?.length ?? 0)+length)) throw new TypeError('invalid total length');
    this.delete(input.id);
    this.docs.set(input.id,{terms,refs,length}); this.total += length;
    for (const [t,w] of terms) { let bucket=this.postings.get(t); if(!bucket) this.postings.set(t,bucket=new Map());bucket.set(input.id,w); }
    for (const ref of refs) { let bucket=this.edges.get(ref); if(!bucket) this.edges.set(ref,bucket=new Set());bucket.add(input.id); }
  }
  delete(id: string): boolean {
    const old=this.docs.get(id); if(!old)return false;
    this.total -= old.length; this.docs.delete(id);
    for (const t of old.terms.keys()) { const bucket=this.postings.get(t)!;bucket.delete(id);if(!bucket.size)this.postings.delete(t); }
    for (const ref of old.refs) {const bucket=this.edges.get(ref)!;bucket.delete(id);if(!bucket.size)this.edges.delete(ref);}
    return true;
  }
  lexical(terms: readonly string[], k=10): Hit[] {
    if (!Number.isSafeInteger(k) || k<0) throw new TypeError('invalid k');
    if (!k || !this.size) return [];
    const avg=this.total/this.size || 1, scores=new Map<string,number>();
    for (const t of new Set(terms)) {
      const bucket=this.postings.get(t);if(!bucket)continue;
      const idf=Math.log(1+(this.size-bucket.size+.5)/(bucket.size+.5));
      for (const [id,tf] of bucket) {
        const norm=1.2*(1-.75+.75*this.docs.get(id)!.length/avg);
        const score=idf*(tf*2.2)/(tf+norm);
        scores.set(id,(scores.get(id)??0)+score);
      }
    }
    return [...scores].map(([id,score])=>({id,score})).sort((a,b)=>b.score-a.score||(a.id<b.id?-1:a.id>b.id?1:0)).slice(0,k);
  }
}
