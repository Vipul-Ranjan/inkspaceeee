// TEST-ONLY stand-in for firebase/firestore. Implements the subset Inkspace uses and talks to a fake
// server (https://fake-firestore.test) that the Playwright test answers. Listeners poll every 300 ms.
const ENDPOINT = 'https://fake-firestore.test/';

export class Timestamp {
  constructor(public ms: number) {}
  static fromMillis(ms: number) {
    return new Timestamp(ms);
  }
  toMillis() {
    return this.ms;
  }
  get seconds() {
    return Math.floor(this.ms / 1000);
  }
}
const ST = { __st: 1 };
export const serverTimestamp = () => ST;

type Ref = { path: string; kind: 'doc' | 'coll' };
type Q = { coll: string; wheres: [string, string, unknown][]; order?: string; lim?: number };
const join = (base: string, segs: string[]) => [base, ...segs].join('/').replace(/\/+/g, '/');
export function getFirestore() {
  return { fake: true };
}
export function collection(_db: unknown, path: string, ...segs: string[]): Ref {
  return { path: join(path, segs), kind: 'coll' };
}
export function doc(_db: unknown, path: string, ...segs: string[]): Ref & { id: string } {
  const p = join(path, segs);
  return { path: p, kind: 'doc', id: p.split('/').pop()! };
}
export const where = (field: string, op: string, value: unknown) => ({ w: [field, op, value] as [string, string, unknown] });
export const orderBy = (field: string) => ({ o: field });
export const limit = (n: number) => ({ l: n });
export function query(coll: Ref, ...cs: ({ w?: [string, string, unknown]; o?: string; l?: number })[]): Q {
  return { coll: coll.path, wheres: cs.filter((c) => c.w).map((c) => c.w!), order: cs.find((c) => c.o)?.o, lim: cs.find((c) => c.l)?.l };
}
const toQ = (q: Q | Ref): Q => ('coll' in q ? q : { coll: q.path, wheres: [] });

function enc(v: unknown): unknown {
  if (v instanceof Timestamp) return { __ts: v.ms };
  if (v === ST) return { __st: 1 };
  if (Array.isArray(v)) return v.map(enc);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)]));
  return v;
}
function dec(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(dec);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('__ts' in o) return new Timestamp(o.__ts as number);
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, dec(x)]));
  }
  return v;
}
async function call(body: unknown) {
  const res = await fetch(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error('unavailable: fake firestore ' + res.status);
  return res.json();
}
type Doc = { id: string; path: string; data: Record<string, unknown> };
const snapDoc = (d: Doc) => ({ id: d.id, data: () => dec(d.data) as Record<string, unknown>, metadata: { hasPendingWrites: false }, exists: () => true });

export function writeBatch() {
  const writes: { path: string; data: unknown }[] = [];
  return {
    set(ref: Ref, data: unknown) {
      writes.push({ path: ref.path, data: enc(data) });
    },
    async commit() {
      await call({ op: 'commit', writes });
    },
  };
}
export async function getDoc(ref: Ref) {
  const r = await call({ op: 'get', path: ref.path });
  return r.doc ? snapDoc(r.doc) : { exists: () => false, data: () => undefined };
}
export async function getDocs(q: Q | Ref) {
  const r = await call({ op: 'query', q: enc(toQ(q)) });
  const docs = (r.docs as Doc[]).map(snapDoc);
  return { docs, empty: !docs.length, size: docs.length };
}
export function onSnapshot(q: Q | Ref, a: unknown, b?: unknown, c?: unknown) {
  const next = (typeof a === 'function' ? a : b) as (s: unknown) => void;
  const qq = toQ(q);
  void c;
  const seen = new Map<string, string>();
  let stopped = false;
  let first = true;
  const tick = async () => {
    if (stopped) return;
    try {
      const r = await call({ op: 'query', q: enc(qq) });
      const changes: { type: string; doc: ReturnType<typeof snapDoc> }[] = [];
      for (const d of r.docs as Doc[]) {
        const sig = JSON.stringify(d.data);
        if (seen.get(d.path) !== sig) {
          changes.push({ type: seen.has(d.path) ? 'modified' : 'added', doc: snapDoc(d) });
          seen.set(d.path, sig);
        }
      }
      if (changes.length || first) next({ docChanges: () => changes, docs: changes.map((x) => x.doc), empty: !changes.length });
      first = false;
    } catch {
      /* offline: keep listening, like Firestore does */
    }
    if (!stopped) setTimeout(tick, 300);
  };
  void tick();
  return () => {
    stopped = true;
  };
}
export type Unsubscribe = () => void;
