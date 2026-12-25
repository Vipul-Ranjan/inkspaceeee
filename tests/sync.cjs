// Cross-device sync + Drive storage acceptance tests.
// The app's own sync.ts / drive.ts run unchanged; only the Firebase SDK is replaced by the stand-ins in
// tests/fake-firebase (build with INK_FAKE_FIREBASE=1), and Google Drive's REST API is answered here.
// Usage: node tests/sync.cjs <newFakeDist> <oldFakeDist>
const { chromium } = require('playwright-core');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const [NEW_DIST, OLD_DIST] = process.argv.slice(2);
const OUT = __dirname + '/out';
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(ok ? 'PASS' : 'FAIL', name, extra);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------- fake Google backend (shared by all devices) ----------------
const fsDocs = new Map(); // path -> data
const writeLog = []; // paths written, in order
let clock = Date.now();
const tick = () => (clock = Math.max(Date.now(), clock + 1));
const drive = { files: new Map(), uploads: [], downloads: 0, deletes: 0, patches: 0, nextId: 1 };
// Drive path of a file, e.g. "Inkspace Files/Lecture PDF"
const drivePath = (id) => {
  const out = [];
  for (let f = drive.files.get(drive.files.get(id)?.parents?.[0]); f; f = drive.files.get(f.parents?.[0])) out.unshift(f.name);
  return out.join('/');
};
const offline = new Set();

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
async function firestoreRoute(route, ctxName) {
  if (offline.has(ctxName)) return route.abort('internetdisconnected');
  const body = JSON.parse(route.request().postData() || '{}');
  let out = {};
  if (body.op === 'commit') {
    const now = tick();
    for (const w of body.writes) {
      fsDocs.set(w.path, replaceSt(w.data, now));
      writeLog.push(w.path);
    }
  } else if (body.op === 'get') {
    const d = fsDocs.get(body.path);
    out = { doc: d ? { id: body.path.split('/').pop(), path: body.path, data: d } : null };
  } else if (body.op === 'query') out = { docs: runQuery(body.q) };
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) });
}
function parseMultipart(buf, contentType) {
  const boundary = '--' + /boundary=([^;]+)/.exec(contentType)[1];
  const parts = [];
  let i = buf.indexOf(boundary);
  while (i >= 0) {
    const start = i + boundary.length + 2;
    const next = buf.indexOf(boundary, start);
    if (next < 0) break;
    const part = buf.subarray(start, next - 2);
    const sep = part.indexOf('\r\n\r\n');
    parts.push({ headers: part.subarray(0, sep).toString(), body: part.subarray(sep + 4) });
    i = next;
  }
  return parts;
}
async function driveRoute(route, ctxName) {
  if (offline.has(ctxName)) return route.abort('internetdisconnected');
  const req = route.request();
  if (req.headers()['authorization'] !== 'Bearer fake-drive-token') return route.fulfill({ status: 401, body: 'auth' });
  const url = new URL(req.url());
  const json = (o) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
  if (req.method() === 'DELETE') {
    drive.deletes++;
    return json({});
  }
  if (url.pathname.startsWith('/upload/drive/v3/files')) {
    const parts = parseMultipart(req.postDataBuffer(), req.headers()['content-type']);
    const meta = JSON.parse(parts[0].body.toString());
    const mime = /content-type:\s*([^\r\n]+)/i.exec(parts[1].headers)?.[1] ?? 'application/octet-stream';
    const id = 'drive' + drive.nextId++;
    drive.files.set(id, { id, name: meta.name, mime, bytes: parts[1].body, appProperties: meta.appProperties || {}, parents: meta.parents || ['root'] });
    drive.uploads.push({ id, name: meta.name, mime, size: parts[1].body.length });
    return json({ id });
  }
  const m = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
  if (m && req.method() === 'PATCH') {
    const f = drive.files.get(decodeURIComponent(m[1]));
    if (!f) return route.fulfill({ status: 404, body: 'nf' });
    const meta = JSON.parse(req.postData() || '{}');
    if (meta.name) f.name = meta.name;
    if (meta.trashed) f.trashed = true;
    const add = url.searchParams.get('addParents'), remove = url.searchParams.get('removeParents');
    if (remove) f.parents = f.parents.filter((x) => x !== remove);
    if (add) f.parents.push(add);
    drive.patches++;
    return json({ id: f.id });
  }
  if (m && req.method() === 'GET' && url.searchParams.get('fields') === 'parents') {
    const f = drive.files.get(decodeURIComponent(m[1]));
    return f ? json({ parents: f.parents }) : route.fulfill({ status: 404, body: 'nf' });
  }
  if (m && url.searchParams.get('alt') === 'media') {
    const f = drive.files.get(decodeURIComponent(m[1]));
    if (!f) return route.fulfill({ status: 404, body: 'nf' });
    drive.downloads++;
    return route.fulfill({ status: 200, contentType: f.mime, body: f.bytes });
  }
  if (url.pathname === '/drive/v3/files' && req.method() === 'GET') {
    const q = url.searchParams.get('q') || '';
    let files = [...drive.files.values()];
    const sha = /key='inkspaceSha256' and value='([0-9a-f]+)'/.exec(q)?.[1];
    const board = /key='inkspace(?:Node|Board)Id' and value='([^']+)'/.exec(q)?.[1];
    const name = /name='([^']+)'/.exec(q)?.[1];
    const inParent = /'([^']+)' in parents/.exec(q)?.[1];
    if (/trashed=false/.test(q)) files = files.filter((f) => !f.trashed);
    if (inParent) files = files.filter((f) => f.parents?.includes(inParent));
    else if (sha) files = files.filter((f) => f.appProperties.inkspaceSha256 === sha);
    else if (/vnd\.google-apps\.folder/.test(q)) files = files.filter((f) => f.mime === 'application/vnd.google-apps.folder' && (!board || (f.appProperties.inkspaceNodeId ?? f.appProperties.inkspaceBoardId) === board) && (!name || f.name === name));
    return json({ files: files.map((f) => ({ id: f.id, name: f.name, appProperties: f.appProperties, parents: f.parents })) });
  }
  if (url.pathname === '/drive/v3/files' && req.method() === 'POST') {
    const meta = JSON.parse(req.postData() || '{}');
    const id = 'drive' + drive.nextId++;
    drive.files.set(id, { id, name: meta.name, mime: meta.mimeType, bytes: Buffer.alloc(0), appProperties: meta.appProperties || {}, parents: meta.parents || ['root'] });
    return json({ id });
  }
  return route.fulfill({ status: 400, body: 'unhandled ' + url.pathname });
}

// ---------------- servers & devices ----------------


const servers = [];

const serve = (dir, port) =>
  new Promise((res, rej) => {
    const root = path.resolve(__dirname, '..');

    const viteBin = path.join(
      root,
      'node_modules',
      'vite',
      'bin',
      'vite.js'
    );

    const p = spawn(
      process.execPath,
      [
        viteBin,
        'preview',
        '--outDir',
        path.resolve(root, dir),
        '--port',
        String(port),
        '--strictPort',
      ],
      {
        cwd: root,
        stdio: 'pipe',
        detached: false,
        shell: false,
      }
    );

    servers.push(p);

    p.stdout.on('data', (d) => {
      if (/Local/.test(String(d))) res(p);
    });

    p.stderr.on('data', (d) => process.stderr.write(d));

    p.on('error', rej);
  });




const stop = (p) => {
  if (!p?.pid) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(-p.pid);
    }
  } catch {
    // Process already stopped.
  }
};
let browser;
const errors = [];
async function wire(ctx, name) {
  await ctx.route('https://fake-firestore.test/**', (r) => firestoreRoute(r, name));
  await ctx.route('https://www.googleapis.com/**', (r) => driveRoute(r, name));
}
async function device(name, port, persistentDir) {
  const opts = { viewport: { width: 1440, height: 900 }, acceptDownloads: true, serviceWorkers: 'block' };
  const ctx = persistentDir ? await chromium.launchPersistentContext(persistentDir, { ...opts, executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] }) : await browser.newContext(opts);
  await wire(ctx, name);
  const page = ctx.pages()[0] || (await ctx.newPage());
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction(() => document.querySelector('[data-testid="canvas"]') || document.body.innerText.includes('Pick a board'), null, { timeout: 30000 });
  await page.waitForTimeout(600);
  return { name, ctx, page, S: (fn, arg) => page.evaluate(fn, arg) };
}
async function signIn(d) {
  await d.page.click('[data-testid="sync-chip"]');
  await d.page.getByRole('button', { name: /Sign in with Google/ }).click();
  await d.page.waitForTimeout(500);
  await d.page.keyboard.press('Escape');
}
const hasSync = (d) => d.page.evaluate(() => !!window.__inkspace?.sync);
async function settle(d, ms = 20000) {
  // wait until this device has pushed everything and its listeners had time to deliver
  if (await hasSync(d)) {
    await d.page.waitForFunction(() => __inkspace.sync.getState().pending === 0 && ['synced'].includes(__inkspace.sync.getState().state), null, { timeout: ms }).catch(() => {});
  } else await d.page.waitForTimeout(4000);
  await d.page.waitForTimeout(900);
}
const pagesOf = (d) =>
  d.S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'page' || e.type === 'pdfpage').sort((a, b) => a.y - b.y));
const openBoard = async (d, name) => {
  await d.page.waitForFunction((n) => Object.values(__inkspace.workspace.getState().nodes).some((x) => x.name === n && !x.deleted), name, { timeout: 20000 });
  await d.S((n) => __inkspace.workspace.getState().openBoard(Object.values(__inkspace.workspace.getState().nodes).find((x) => x.name === n && !x.deleted).id), name);
  await d.page.waitForTimeout(800);
};
async function drawOn(d, pg, color) {
  await d.S((p) => __inkspace.board.getState().setCamera({ scale: 0.8, x: 560 - (p.x + p.width / 2) * 0.8, y: 160 - p.y * 0.8 }), pg);
  await d.S((c) => __inkspace.board.getState().setStyle('pen', { color: c }), color);
  await d.page.click('[data-testid="tool-pen"]');
  const b = await d.page.locator('[data-testid="canvas"]').boundingBox();
  const cam = await d.S(() => __inkspace.board.getState().camera);
  const sx = b.x + cam.x + (pg.x + 200) * cam.scale, sy = b.y + cam.y + (pg.y + 300) * cam.scale;
  await d.page.mouse.move(sx, sy);
  await d.page.mouse.down();
  for (let i = 1; i <= 10; i++) await d.page.mouse.move(sx + i * 12, sy + Math.sin(i) * 6);
  await d.page.mouse.up();
  await d.page.waitForTimeout(400);
}
const onPage = (s, p) => s.x >= p.x && s.x <= p.x + p.width && s.y >= p.y && s.y <= p.y + p.height;
const idbKeys = (d, prefix) =>
  d.S(async (pre) => {
    const req = indexedDB.open('inkspace');
    const db = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    return new Promise((r) => {
      const q = db.transaction('assets').objectStore('assets').getAllKeys(IDBKeyRange.bound(pre, pre + '\uffff'));
      q.onsuccess = () => r(q.result.length);
    });
  }, prefix);

(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  await serve(NEW_DIST, 4190);
  await serve(OLD_DIST, 4191);

  // ===== old Inkspace version (before this optimisation) creates data the old way =====
  const O = await device('old-version', 4191);
  await signIn(O);
  await O.S(() => __inkspace.workspace.getState().create('board', null, 'Old import'));
  await O.page.waitForTimeout(400);
  const [fco] = await Promise.all([O.page.waitForEvent('filechooser'), O.page.click('[data-testid="import-pdf"]')]);
  await fco.setFiles(__dirname + '/sample.pdf');
  await O.page.waitForFunction(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'pdfpage').length === 3, null, { timeout: 20000 });
  await O.page.waitForTimeout(6000);
  const oldUploads = drive.uploads.map((u) => u.mime);
  check('(setup) old version uploads 1 PDF + 3 JPG page previews, as before', oldUploads.filter((m) => m === 'application/pdf').length === 1 && oldUploads.filter((m) => m === 'image/jpeg').length === 3, oldUploads.join(', '));
  await O.ctx.close();

  // ===== Test 1: laptop imports a 100-page PDF =====
  const L = await device('laptop', 4190);
  await signIn(L);
  await settle(L);
  await L.S(() => __inkspace.workspace.getState().create('board', null, 'Lecture PDF'));
  await L.page.waitForTimeout(400);
  const before1 = drive.uploads.length;
  const [fc] = await Promise.all([L.page.waitForEvent('filechooser'), L.page.click('[data-testid="import-pdf"]')]);
  await fc.setFiles(__dirname + '/lecture100.pdf');
  await L.page.waitForFunction(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'pdfpage').length === 100, null, { timeout: 30000 });
  await settle(L);
  const newUploads = drive.uploads.slice(before1);
  const assetDocs = [...fsDocs.entries()].filter(([p]) => /\/assets\//.test(p));
  const pdfDoc = assetDocs.find(([, d]) => d.mime === 'application/pdf' && d.name === 'lecture100.pdf');
  check('T1: 100-page import uploads exactly ONE file (the original PDF), no JPGs', newUploads.length === 1 && newUploads[0].mime === 'application/pdf', newUploads.map((u) => `${u.name} (${u.mime})`).join(', '));
  check('T1: the PDF is in the board\'s own folder "Inkspace Files/Lecture PDF"', drivePath(newUploads[0]?.id) === 'Inkspace Files/Lecture PDF', drivePath(newUploads[0]?.id));
  check('T1: Drive file id + fingerprint stored in Firestore', !!pdfDoc && /^drive\d+$/.test(pdfDoc[1].driveFileId) && /^[0-9a-f]{64}$/.test(pdfDoc[1].sha256));
  const pageDocs = [...fsDocs.entries()].filter(([p, d]) => /\/elements\//.test(p) && d.type === 'pdfpage' && d.title === 'lecture100');
  check('T1: page arrangement stored as 100 small Firestore records', pageDocs.length === 100 && pageDocs.every(([, d]) => d.assetId === '' && JSON.stringify(d).length < 600), `largest ${Math.max(...pageDocs.map(([, d]) => JSON.stringify(d).length))} bytes`);

  // ===== Test 2: tablet opens the same PDF =====
  const T = await device('tablet', 4190);
  await signIn(T);
  await settle(T);
  const tBoards = await T.S(() => Object.values(__inkspace.workspace.getState().nodes).filter((n) => n.name === 'UGC NET Preparation' && !n.deleted).length);
  await openBoard(T, 'Lecture PDF');
  await T.page.waitForFunction(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'pdfpage').length === 100, null, { timeout: 20000 });
  await T.page.waitForTimeout(3500);
  const tRendered = await idbKeys(T, 'pdfr:');
  const tThumbs = await idbKeys(T, 'thumb:');
  check('T2: tablet gets the PDF via its Drive id and renders pages itself', tRendered >= 1 && drive.downloads >= 1, `${tRendered} pages rendered, ${drive.downloads} Drive download(s)`);
  check('T2: thumbnails generated and cached locally on the tablet (IndexedDB)', tThumbs >= 3, `${tThumbs} cached thumbnails`);
  check('(no duplicate notebooks after signing in on a 2nd device)', tBoards === 1);
  await T.page.screenshot({ path: OUT + '/sync-tablet.png' });

  // ===== Test 3: annotate page 5 on the laptop =====
  let LP = await pagesOf(L);
  const p5 = LP[4];
  await drawOn(L, p5, '#ef4444');
  await settle(L);
  await T.page.waitForFunction((id) => Object.values(__inkspace.board.getState().elements).some((e) => e.type === 'stroke' && e.pageId === id), p5.id, { timeout: 20000 }).catch(() => {});
  let TP = await pagesOf(T);
  let tStroke = (await T.S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'stroke')))[0];
  const strokeDoc = [...fsDocs.values()].find((d) => d.type === 'stroke');
  check('T3: laptop annotation on page 5 appears on page 5 on the tablet', !!tStroke && tStroke.pageId === p5.id && onPage(tStroke, TP.find((p) => p.id === p5.id)));
  check('T3: stored with board id + document id + stable page id', !!strokeDoc && strokeDoc.boardId && strokeDoc.docId === pdfDoc[0].split('/').pop() && strokeDoc.pageId === p5.id && strokeDoc.rel === 1);

  // ===== Test 4: tablet deletes page 3 =====
  const p3 = TP[2];
  await T.page.locator('[data-testid="page-item"]').nth(2).hover();
  await T.page.locator('[data-testid="page-item"]').nth(2).locator('[data-testid="page-menu"]').click();
  await T.page.getByText('Delete page…', { exact: true }).click();
  await T.page.click('[data-testid="confirm-delete-page"]');
  await settle(T);
  await L.page.waitForFunction(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'pdfpage').length === 99, null, { timeout: 20000 }).catch(() => {});
  LP = await pagesOf(L);
  const pdfStill = drive.files.has(pdfDoc[1].driveFileId);
  check('T4: page 3 removed from the arrangement on the laptop too', LP.length === 99 && !LP.some((p) => p.id === p3.id) && fsDocs.get([...fsDocs.keys()].find((k) => k.endsWith('/' + p3.id))).hidden === true);
  check('T4: original PDF untouched in Drive (no deletes)', pdfStill && drive.deletes === 0);

  // ===== Test 5: laptop reorders pages =====
  const writesBefore = writeLog.length;
  const idx5 = LP.findIndex((p) => p.id === p5.id);
  for (let i = idx5; i > 0; i--) {
    await L.page.locator('[data-testid="page-item"]').nth(i).hover();
    await L.page.locator('[data-testid="page-item"]').nth(i).locator('[data-testid="page-menu"]').click();
    await L.page.getByText('Move up', { exact: true }).click();
    await L.page.waitForTimeout(150);
  }
  await settle(L);
  const reorderWrites = writeLog.slice(writesBefore).map((p) => fsDocs.get(p)?.type);
  LP = await pagesOf(L);
  await T.page.waitForFunction((id) => {
    const ps = Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'pdfpage').sort((a, b) => a.y - b.y);
    return ps[0]?.id === id;
  }, p5.id, { timeout: 20000 }).catch(() => {});
  TP = await pagesOf(T);
  tStroke = (await T.S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'stroke')))[0];
  const lStroke = (await L.S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'stroke')))[0];
  check('T5: reorder shows on both devices; annotation stays on page 5 on both', LP[0].id === p5.id && TP[0].id === p5.id && onPage(lStroke, LP[0]) && onPage(tStroke, TP[0]));
  check('T5: reordering writes only page records (no annotation rewrites)', reorderWrites.length > 0 && reorderWrites.every((t) => t === 'pdfpage'), `${reorderWrites.length} writes: ${[...new Set(reorderWrites)].join(',')}`);

  // ===== Test 6: tablet offline, annotate, reconnect =====
  offline.add('tablet');
  await T.ctx.setOffline(true);
  await T.page.waitForTimeout(300);
  await drawOn(T, TP[0], '#3b82f6');
  await drawOn(T, TP[1], '#3b82f6');
  await T.page.waitForTimeout(3500);
  const pendingOffline = await T.S(() => __inkspace.sync.getState().pending);
  // meanwhile the laptop reorders: page 5 moves down one place
  await L.page.locator('[data-testid="page-item"]').nth(0).hover();
  await L.page.locator('[data-testid="page-item"]').nth(0).locator('[data-testid="page-menu"]').click();
  await L.page.getByText('Move down', { exact: true }).click();
  await settle(L);
  const strokesInCloudOffline = [...fsDocs.values()].filter((d) => d.type === 'stroke').length;
  offline.delete('tablet');
  await T.ctx.setOffline(false);
  await settle(T, 30000);
  await L.page.waitForFunction(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'stroke').length >= 3, null, { timeout: 20000 }).catch(() => {});
  await L.page.waitForTimeout(1500);
  const lStrokes = await L.S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'stroke'));
  const cloudStrokes = [...fsDocs.values()].filter((d) => d.type === 'stroke' && !d.deleted);
  LP = await pagesOf(L);
  check('T6: offline annotations queued, then synced without duplicates', pendingOffline >= 2 && strokesInCloudOffline === 1 && lStrokes.length === 3 && cloudStrokes.length === 3 && new Set(lStrokes.map((s) => s.id)).size === 3, `queued ${pendingOffline}; cloud ${strokesInCloudOffline}→${cloudStrokes.length}; laptop ${lStrokes.length}`);
  await T.page.waitForFunction((id) => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'pdfpage').sort((a, b) => a.y - b.y)[1]?.id === id, p5.id, { timeout: 20000 }).catch(() => {});
  const TP6 = await pagesOf(T);
  const tStrokes6 = await T.S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'stroke'));
  const blue = lStrokes.filter((s) => s.color === '#3b82f6');
  check('T6: ink written offline lands on the right pages on BOTH devices, even though the laptop reordered meanwhile', LP[1].id === p5.id && TP6[1].id === p5.id && blue.length === 2 && blue.every((s) => onPage(s, LP.find((p) => p.id === s.pageId))) && tStrokes6.every((s) => onPage(s, TP6.find((p) => p.id === s.pageId))) && blue.some((s) => s.pageId === p5.id));

  // ===== Test 7: PDFs imported by the old version still work =====
  await openBoard(L, 'Old import');
  await L.page.waitForFunction(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'pdfpage').length === 3, null, { timeout: 20000 }).catch(() => {});
  await L.page.waitForTimeout(3000);
  const oldPages = await pagesOf(L);
  const jpgLocal = await L.S(async (ids) => {
    const req = indexedDB.open('inkspace');
    const db = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    const got = await Promise.all(ids.map((id) => new Promise((r) => { const q = db.transaction('assets').objectStore('assets').get(id); q.onsuccess = () => r(!!q.result); })));
    return got.filter(Boolean).length;
  }, oldPages.map((p) => p.assetId));
  check('T7: old PDF opens; its JPG pages still display (fetched from Drive)', oldPages.length === 3 && oldPages.every((p) => p.assetId) && jpgLocal >= 1, `${jpgLocal} old JPG page(s) loaded on this device`);
  {
    const old = drive.uploads.slice(0, 4).map((u) => drivePath(u.id));
    check('T7: files uploaded by the old version move into "Inkspace Files/Old import" when the board is opened (nothing deleted)', old.length === 4 && old.every((p) => p === 'Inkspace Files/Old import') && drive.deletes === 0, old.join(', '));
  }
  await L.page.screenshot({ path: OUT + '/sync-old-pdf.png' });
  await L.page.locator('header').getByRole('button', { name: 'More', exact: true }).click();
  await L.page.getByText('Pen, stylus & cursor').click();
  await L.page.click('[data-testid="tab-storage"]');
  await L.page.click('[data-testid="switch-legacy"]');
  await L.page.waitForTimeout(2500);
  const switched = await pagesOf(L);
  const renderedOld = await idbKeys(L, 'pdfr:' + switched[0].pdfAssetId);
  await L.page.getByText('Switch back to JPG previews').click();
  await L.page.waitForTimeout(800);
  const back = await pagesOf(L);
  await L.page.keyboard.press('Escape');
  check('T7: optional switch of old pages to on-device rendering works and is reversible', switched.every((p) => !p.assetId && p.legacyAssetId) && renderedOld >= 1 && back.every((p) => p.assetId && !p.legacyAssetId) && drive.deletes === 0);

  // ===== Test 8: export the modified document =====
  await openBoard(T, 'Lecture PDF');
  await T.page.waitForTimeout(800);
  const upBefore = drive.uploads.length;
  const [dl] = await Promise.all([T.page.waitForEvent('download'), T.page.getByRole('button', { name: /Export PDF/ }).click()]);
  await dl.saveAs(OUT + '/sync-export.pdf');
  const info = execFileSync('pdfinfo', [OUT + '/sync-export.pdf']).toString();
  const npages = +/Pages:\s+(\d+)/.exec(info)[1];
  const text = execFileSync('pdftotext', [OUT + '/sync-export.pdf', '-']).toString().split('\f');
  const imgs = execFileSync('pdfimages', ['-list', '-f', '1', '-l', '2', OUT + '/sync-export.pdf']).toString().trim().split('\n').length - 2;
  check('T8: export has the right pages in the right order', npages === 99 && /Lecture page 1\b/.test(text[0]) && /Lecture page 5\b/.test(text[1]) && /Lecture page 2\b/.test(text[2]) && /Lecture page 4\b/.test(text[3]) && !text.some((t) => /Lecture page 3\b/.test(t)), `${npages} pages; order: ${text.slice(0, 4).map((t) => t.match(/Lecture page \d+/)?.[0].replace('Lecture page ', 'p')).join(', ')}`);
  check('T8: export carries the annotations (ink overlay on pages 1–2)', imgs >= 2, `${imgs} ink overlay image(s)`);
  check('T8: exporting does not upload anything by itself', drive.uploads.length === upBefore, `${drive.uploads.length - upBefore} uploads during export`);
  await T.page.click('[data-testid="export-drive"]');
  await T.page.waitForFunction(() => document.body.innerText.includes('Saved a copy to Google Drive'), null, { timeout: 20000 }).catch(() => {});
  const exp = drive.uploads.slice(upBefore);
  check('T8: "Save a copy to Google Drive" uploads exactly one exported PDF, only when clicked', exp.length === 1 && exp[0].mime === 'application/pdf' && /exported/.test(exp[0].name), exp.map((u) => u.name).join(', '));
  check('T8: the exported copy goes into the same board folder (no second folder made by the tablet)', drivePath(exp[0]?.id) === 'Inkspace Files/Lecture PDF' && [...drive.files.values()].filter((f) => f.appProperties.inkspaceNodeId && f.name === 'Lecture PDF').length === 1, drivePath(exp[0]?.id));
  // renaming the board renames its folder on the next sync
  await T.S(() => __inkspace.workspace.getState().rename(__inkspace.workspace.getState().currentBoardId, 'Lecture PDF (week 1)'));
  await T.page.waitForFunction(() => __inkspace.sync.getState().pending === 0, null, { timeout: 20000 }).catch(() => {});
  await T.page.waitForTimeout(1500);
  check('T8: renaming the board renames its Drive folder', drivePath(exp[0]?.id) === 'Inkspace Files/Lecture PDF (week 1)', drivePath(exp[0]?.id));

  // ===== Test 10: Drive folders follow the sidebar tree (notebook → folder → board) =====
  {
    const ids = await L.S(async () => {
      const ws = __inkspace.workspace.getState();
      const nb = await ws.create('notebook', null, 'Physics');
      const fo = await ws.create('folder', nb.id, 'Week 1');
      const bd = await ws.create('board', fo.id, 'Optics');
      const other = await ws.create('notebook', null, 'Chemistry');
      return { nb: nb.id, fo: fo.id, bd: bd.id, other: other.id };
    });
    await L.S((id) => __inkspace.workspace.getState().openBoard(id), ids.bd);
    await L.page.waitForTimeout(600);
    // a picture nobody uploaded before (random colour, so it isn't reused from Drive)
    const png = await L.S(() => {
      const c = document.createElement('canvas');
      c.width = c.height = 40;
      const g = c.getContext('2d');
      g.fillStyle = `rgb(${(Math.random() * 255) | 0},${(Math.random() * 255) | 0},120)`;
      g.fillRect(0, 0, 40, 40);
      return c.toDataURL('image/png').split(',')[1];
    });
    fs.writeFileSync(OUT + '/drive-tree.png', Buffer.from(png, 'base64'));
    const up0 = drive.uploads.length;
    const [ic] = await Promise.all([L.page.waitForEvent('filechooser'), L.page.locator('button[title^="Insert image"]').click()]);
    await ic.setFiles(OUT + '/drive-tree.png');
    await L.page.waitForTimeout(800);
    await settle(L);
    const img = drive.uploads.slice(up0).find((u) => u.mime === 'image/png');
    check('T10: a picture on a board inside notebook › folder goes to "Inkspace Files/Physics/Week 1/Optics"', drivePath(img?.id) === 'Inkspace Files/Physics/Week 1/Optics', drivePath(img?.id));
    await L.S((id) => __inkspace.workspace.getState().rename(id, 'Physics 101'), ids.nb);
    await settle(L);
    await L.page.waitForTimeout(1200);
    check('T10: renaming the notebook renames its Drive folder', drivePath(img?.id) === 'Inkspace Files/Physics 101/Week 1/Optics', drivePath(img?.id));
    await L.S((a) => __inkspace.workspace.getState().move(a.bd, a.other), ids);
    await settle(L);
    await L.page.waitForTimeout(1200);
    check('T10: moving the board to another notebook moves its Drive folder too', drivePath(img?.id) === 'Inkspace Files/Chemistry/Optics', drivePath(img?.id));
    const optics = [...drive.files.values()].filter((f) => f.mime === 'application/vnd.google-apps.folder' && f.name === 'Optics');
    check('T10: still one folder per item (moved, not copied)', optics.length === 1 && drive.deletes === 0);
  }

  // ===== Test 11: a messy Drive gets put in order (folders left at the top by the previous version,
  // duplicate folders for one item, a second "Inkspace Files") =====
  {
    const F = 'application/vnd.google-apps.folder';
    const mk = (props) => {
      const id = 'drive' + drive.nextId++;
      drive.files.set(id, { id, mime: F, bytes: Buffer.alloc(0), appProperties: {}, parents: ['root'], ...props });
      return id;
    };
    const file = (name, parent) => {
      const id = 'drive' + drive.nextId++;
      drive.files.set(id, { id, name, mime: 'image/png', bytes: Buffer.from('x'), appProperties: {}, parents: [parent] });
      return id;
    };
    const root = [...drive.files.values()].find((f) => f.mime === F && f.name === 'Inkspace Files' && !f.appProperties.inkspaceNodeId).id;
    const ids = await L.S(async () => {
      const ws = __inkspace.workspace.getState();
      const nb = await ws.create('notebook', null, 'Maths');
      const bd = await ws.create('board', nb.id, 'Algebra');
      return { nb: nb.id, bd: bd.id };
    });
    await settle(L);
    // previous version: board folder directly in "Inkspace Files", tagged inkspaceBoardId
    const old = mk({ name: 'Algebra', parents: [root], appProperties: { inkspaceBoardId: ids.bd } });
    const f1 = file('a.png', old);
    // a duplicate folder for the same board, made by two uploads at once
    const dup = mk({ name: 'Algebra', parents: [root], appProperties: { inkspaceNodeId: ids.bd } });
    const f2 = file('b.png', dup);
    // a second "Inkspace Files" with a file in it
    const root2 = mk({ name: 'Inkspace Files' });
    const f3 = file('c.png', root2);
    // a fresh device (no remembered folders) signs in: it arranges Drive like the sidebar
    const P = await device('phone', 4190);
    await signIn(P);
    await settle(P);
    await P.page.waitForTimeout(2500);
    const keep = [old, dup].find((id) => !drive.files.get(id).trashed);
    check('T11: board folder left at the top moves under its notebook "Inkspace Files/Maths/Algebra"', drivePath(f1) === 'Inkspace Files/Maths/Algebra', drivePath(f1));
    check('T11: duplicate folders for one board are merged (files kept, empty duplicate binned)', drivePath(f2) === 'Inkspace Files/Maths/Algebra' && [old, dup].filter((id) => drive.files.get(id).trashed).length === 1 && !!keep, drivePath(f2));
    check('T11: a second "Inkspace Files" is merged into the first', drivePath(f3) === 'Inkspace Files' && drive.files.get(f3).parents[0] === root && drive.files.get(root2).trashed === true, drivePath(f3));
    check('T11: no files deleted', drive.deletes === 0 && [f1, f2, f3].every((id) => !drive.files.get(id).trashed));
    const before = drive.patches;
    await P.ctx.close();
    const P2 = await device('phone-2', 4190);
    await signIn(P2);
    await settle(P2);
    await P2.page.waitForTimeout(2000);
    check('T11: once in order, nothing more is changed', drive.patches === before, `${drive.patches - before} change(s)`);
    const per = {};
    for (const f of drive.files.values()) {
      const nid = f.appProperties.inkspaceNodeId ?? f.appProperties.inkspaceBoardId;
      if (nid && !f.trashed) per[nid] = (per[nid] || 0) + 1;
    }
    const roots = [...drive.files.values()].filter((f) => f.name === 'Inkspace Files' && !f.trashed && !f.appProperties.inkspaceNodeId).length;
    check('T11: across the whole run, every item has exactly one Drive folder and there is one "Inkspace Files"', Object.values(per).every((n) => n === 1) && roots === 1, JSON.stringify(Object.values(per)) + ` roots=${roots}`);
    await P2.ctx.close();
  }

  // ===== Test 9 + duplicates: what's in Drive =====
  const upB = drive.uploads.length;
  await L.S(() => __inkspace.workspace.getState().create('board', null, 'Same PDF again'));
  await L.page.waitForTimeout(400);
  const [fc2] = await Promise.all([L.page.waitForEvent('filechooser'), L.page.click('[data-testid="import-pdf"]')]);
  await fc2.setFiles(__dirname + '/lecture100.pdf');
  await L.page.waitForFunction(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'pdfpage').length === 100, null, { timeout: 30000 });
  await settle(L);
  const reusedL = await L.S(() => Object.values(__inkspace.board.getState().elements).find((e) => e.type === 'pdfpage').pdfAssetId);
  await T.S(() => __inkspace.workspace.getState().create('board', null, 'Tablet re-import'));
  await T.page.waitForTimeout(400);
  const [fc3] = await Promise.all([T.page.waitForEvent('filechooser'), T.page.click('[data-testid="import-pdf"]')]);
  await fc3.setFiles(__dirname + '/lecture100.pdf');
  await T.page.waitForFunction(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'pdfpage').length === 100, null, { timeout: 30000 });
  await settle(T);
  const reusedT = await T.S(() => Object.values(__inkspace.board.getState().elements).find((e) => e.type === 'pdfpage').pdfAssetId);
  const origId = pdfDoc[0].split('/').pop();
  check('re-importing the same PDF (either device) uploads nothing and reuses the stored original', drive.uploads.length === upB && reusedL === origId && reusedT === origId);
  const byMime = {};
  for (const u of drive.uploads) byMime[u.mime] = (byMime[u.mime] || 0) + 1;
  const newJpgs = drive.uploads.slice(4).filter((u) => u.mime === 'image/jpeg').length;
  check('T9: Drive holds originals only – no JPG page files from new imports', newJpgs === 0 && drive.deletes === 0, `uploads by type: ${JSON.stringify(byMime)} (3 JPGs are from the old version, kept, not deleted)`);

  // ===== old JPG previews still waiting to upload are not uploaded by the new version =====
  const prof = fs.mkdtempSync(path.join(require('os').tmpdir(), 'ink-oldqueue-'));
  await serve(OLD_DIST, 4192);
  let Q = await device('old-queued', 4192, prof);
  await Q.S(() => __inkspace.workspace.getState().create('board', null, 'Imported while signed out'));
  await Q.page.waitForTimeout(400);
  const [fcq] = await Promise.all([Q.page.waitForEvent('filechooser'), Q.page.click('[data-testid="import-pdf"]')]);
  await fcq.setFiles(__dirname + '/big60.pdf');
  await Q.page.waitForFunction(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'pdfpage').length === 60, null, { timeout: 60000 });
  await Q.page.waitForTimeout(1000);
  await Q.ctx.close();
  stop(servers[servers.length - 1]);
  await sleep(1200);
  await serve(NEW_DIST, 4192);
  Q = await device('new-on-old-data', 4192, prof);
  const upQ = drive.uploads.length;
  await signIn(Q);
  await settle(Q, 40000);
  const qUploads = drive.uploads.slice(upQ);
  check('old JPG previews still queued are skipped by the new version (60 pages → 1 upload)', qUploads.length === 1 && qUploads[0].mime === 'application/pdf', qUploads.map((u) => u.mime).join(', '));
  await openBoard(L, 'Imported while signed out');
  await L.page.waitForTimeout(3500);
  const lq = await pagesOf(L);
  const lqRendered = await idbKeys(L, 'pdfr:' + lq[0]?.pdfAssetId);
  check('…and those pages still render on other devices (from the original PDF)', lq.length === 60 && lqRendered >= 1);
  await Q.ctx.close();

  const relevant = errors.filter((x) => !/favicon|Failed to load resource|ERR_INTERNET_DISCONNECTED|net::/.test(x));
  check('no page errors on any device', relevant.length === 0, relevant.slice(0, 3).join(' | '));
  await browser.close();
  servers.forEach(stop);
  const fails = results.filter((r) => !r).length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  servers.forEach(stop);
  process.exit(2);
});
