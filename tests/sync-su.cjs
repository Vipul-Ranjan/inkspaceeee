// Regression test: a second device must load every notebook and board even when some online records
// carry their upload time (`su`) as a plain number or a {seconds, nanoseconds} map instead of a
// Firestore Timestamp. (Board ink is fetched with `su > last-seen`, which in Firestore only matches
// real Timestamps, so odd values there are skipped rather than crashing; only the notebook list reads
// every record.) Before the fix, one such record crashed the loader ("su?.toMillis is not a
// function") and the second device showed an empty sidebar.
// Usage: npm run build:fake, then  node tests/sync-su.cjs dist-fake
const { chromium } = require('playwright-core');
const { spawn, execFileSync } = require('child_process');
const path = require('path');
const DIST = process.argv[2] || 'dist-fake';
const PORT = 4195;
const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(ok ? 'PASS' : 'FAIL', name, extra);
};

// ---- fake Firestore backend (same wire format as tests/sync.cjs) ----
const fsDocs = new Map();
let clock = Date.now();
const tick = () => (clock = Math.max(Date.now(), clock + 1));
function replaceSt(v, now) {
  if (Array.isArray(v)) return v.map((x) => replaceSt(x, now));
  if (v && typeof v === 'object') {
    if (v.__st) return { __ts: now };
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, replaceSt(x, now)]));
  }
  return v;
}
const val = (v) => (v && typeof v === 'object' && '__ts' in v ? v.__ts : v);
function runQuery(q) {
  let docs = [];
  for (const [p, data] of fsDocs) if (p.slice(0, p.lastIndexOf('/')) === q.coll) docs.push({ id: p.split('/').pop(), path: p, data });
  for (const [field, op, value] of q.wheres || []) {
    docs = docs.filter((d) => {
      const a = val(d.data[field]), b = val(value);
      return op === '>' ? a > b : op === '==' ? a === b : op === '>=' ? a >= b : true;
    });
  }
  if (q.order) docs.sort((a, b) => val(a.data[q.order]) - val(b.data[q.order]));
  if (q.lim) docs = docs.slice(0, q.lim);
  return docs;
}
async function firestoreRoute(route) {
  const body = JSON.parse(route.request().postData() || '{}');
  let out = {};
  if (body.op === 'commit') {
    const now = tick();
    for (const w of body.writes) fsDocs.set(w.path, replaceSt(w.data, now));
  } else if (body.op === 'get') {
    const d = fsDocs.get(body.path);
    out = { doc: d ? { id: body.path.split('/').pop(), path: body.path, data: d } : null };
  } else if (body.op === 'query') out = { docs: runQuery(body.q) };
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) });
}

const root = path.resolve(__dirname, '..');
let server;
const serve = () =>
  new Promise((res, rej) => {
    server = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--outDir', path.resolve(root, DIST), '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'pipe', detached: process.platform !== 'win32' });
    server.stdout.on('data', (d) => /Local/.test(String(d)) && res());
    server.on('error', rej);
  });
const stop = () => {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-server.pid);
  } catch {
    /* already stopped */
  }
};

(async () => {
  await serve();
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : 'chrome', args: ['--no-sandbox'] });
  const errors = [];
  const device = async (name) => {
    const ctx = await browser.newContext({ viewport: { width: 1300, height: 850 }, serviceWorkers: 'block' });
    await ctx.route('https://fake-firestore.test/**', (r) => firestoreRoute(r));
    await ctx.route('https://www.googleapis.com/**', (r) => r.fulfill({ status: 404, body: '' }));
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    await page.goto(`http://localhost:${PORT}/`);
    await page.waitForFunction(() => window.__inkspace?.sync, null, { timeout: 30000 });
    await page.waitForTimeout(600);
    await page.click('[data-testid="sync-chip"]');
    await page.getByRole('button', { name: /Sign in with Google/ }).click();
    await page.waitForTimeout(500);
    await page.keyboard.press('Escape');
    return { ctx, page, S: (fn, arg) => page.evaluate(fn, arg) };
  };
  const liveNodes = (d) => d.S(() => Object.values(__inkspace.workspace.getState().nodes).filter((n) => !n.deleted).map((n) => n.id));

  // device A ("Chrome"): starter notebooks + a board with ink, all uploaded
  const A = await device('chrome');
  await A.page.waitForFunction(() => __inkspace.sync.getState().state === 'synced' && __inkspace.sync.getState().pending === 0, null, { timeout: 20000 });
  const boardId = await A.S(async () => (await __inkspace.workspace.getState().create('board', null, 'Physics notes')).id);
  await A.page.waitForTimeout(400);
  await A.S(() => __inkspace.board.getState().commit([{ id: 'ink-1', boardId: __inkspace.board.getState().boardId, type: 'stroke', kind: 'pen', x: 100, y: 100, width: 50, height: 10, rotation: 0, scaleX: 1, scaleY: 1, z: 1, updatedAt: 0, color: '#111827', size: 3, points: [0, 0, 0.5, 50, 10, 0.5] }]));
  await A.page.waitForFunction(() => __inkspace.sync.getState().pending === 0, null, { timeout: 20000 });
  await A.page.waitForTimeout(1500);
  const aNodes = (await liveNodes(A)).sort();
  check('(setup) device A uploaded its notebooks and ink', aNodes.length > 5 && [...fsDocs.keys()].some((k) => k.endsWith('/elements/ink-1')), `${aNodes.length} items`);

  // make some online records carry su in other shapes, as an older write or a copy could leave them
  const nodeKeys = [...fsDocs.keys()].filter((k) => /\/nodes\/[^/]+$/.test(k));
  fsDocs.get(nodeKeys[0]).su = Date.now(); // plain number
  fsDocs.get(nodeKeys[1]).su = { seconds: Math.floor(Date.now() / 1000), nanoseconds: 0 }; // plain map

  // device B ("Edge"): fresh browser, same account
  const B = await device('edge');
  await B.page.waitForTimeout(4000);
  const bNodes = (await liveNodes(B)).sort();
  check('device B loads every notebook and board from the account', aNodes.every((id) => bNodes.includes(id)), `A ${aNodes.length} / B has ${aNodes.filter((id) => bNodes.includes(id)).length}`);
  check('device B sidebar is not empty', !(await B.page.getByText('No notebooks yet').isVisible().catch(() => false)));
  await B.S((id) => __inkspace.workspace.getState().openBoard(id), boardId);
  await B.page.waitForTimeout(3000);
  check('device B loads the board ink', await B.S(() => !!__inkspace.board.getState().elements['ink-1']));

  // a later change on A still reaches B (incremental loading keeps working)
  await A.S((id) => __inkspace.workspace.getState().rename(id, 'Physics notes v2'), boardId);
  await B.page.waitForFunction((id) => __inkspace.workspace.getState().nodes[id]?.name === 'Physics notes v2', boardId, { timeout: 15000 }).then(() => true, () => false).then((ok) => check('a later rename on A reaches B', ok));
  check('no "toMillis is not a function" errors', !errors.some((e) => /toMillis/.test(e)), errors.slice(0, 2).join(' | '));

  await browser.close();
  stop();
  const fails = results.filter((r) => !r).length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  stop();
  process.exit(2);
});
