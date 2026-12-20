// Upgrade safety test: create data with the OLD build, then open the same browser profile with the NEW build
// (same origin) and check nothing was lost or changed. Usage:
//   node tests/upgrade.cjs <oldDistDir> <newDistDir>
const { chromium } = require('playwright-core');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const [oldDist, newDist] = process.argv.slice(2);
const PORT = 4180;
const URL = `http://localhost:${PORT}/`;
const profile = fs.mkdtempSync('/tmp/ink-upgrade-');
const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(ok ? 'PASS' : 'FAIL', name, extra);
};
const log = (...a) => console.error('[upgrade]', ...a);
const serve = (dir) =>
  new Promise((res) => {
    const p = spawn('npx', ['vite', 'preview', '--outDir', dir, '--port', String(PORT), '--strictPort'], { cwd: path.resolve(__dirname, '..'), stdio: 'pipe', detached: true });
    p.stdout.on('data', (d) => { log(String(d).trim().slice(0, 80)); if (/Local/.test(String(d))) res(p); });
    p.stderr.on('data', (d) => log('ERR', String(d).trim().slice(0, 200)));
  });
const snapshot = (page) =>
  page.evaluate(async () => {
    const req = indexedDB.open('inkspace');
    const db = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    const all = (store) => new Promise((r) => { const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => r(q.result); });
    const nodes = (await all('nodes')).map((n) => ({ id: n.id, name: n.name, parentId: n.parentId, kind: n.kind, background: n.background, deleted: !!n.deleted })).sort((a, b) => (a.id < b.id ? -1 : 1));
    const elements = (await all('elements')).map((e) => JSON.stringify({ ...e })).sort();
    const assets = (await all('assets')).map((a) => ({ id: a.id, size: a.size })).filter((a) => !a.id.startsWith('pdfr:')).sort((a, b) => (a.id < b.id ? -1 : 1));
    return { nodes, elements, assets };
  });

(async () => {
  // ---------- 1. old app: make real data ----------
  let server = await serve(oldDist);
  let ctx = await chromium.launchPersistentContext(profile, { executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'], viewport: { width: 1400, height: 860 }, serviceWorkers: 'block' });
  let page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto(URL);
  await page.waitForSelector('[data-testid="canvas"]');
  await page.waitForTimeout(600);
  const b = await page.locator('[data-testid="canvas"]').boundingBox();
  const drag = async (x1, y1, x2, y2) => {
    await page.mouse.move(b.x + x1, b.y + y1);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(b.x + x1 + ((x2 - x1) * i) / 10, b.y + y1 + ((y2 - y1) * i) / 10 + Math.sin(i) * 5);
    await page.mouse.up();
  };
  await page.click('[data-testid="tool-pen"]');
  await drag(200, 300, 500, 320);
  await page.click('[data-testid="tool-highlighter"]');
  await drag(200, 360, 500, 360);
  await page.click('[data-testid="tool-rect"]');
  await drag(600, 300, 750, 400);
  await page.click('[data-testid="tool-text"]');
  await page.mouse.click(b.x + 200, b.y + 480);
  await page.waitForSelector('textarea');
  await page.keyboard.type('Old handwriting board');
  await page.keyboard.press('Escape');
  // background change in the old UI (grid icon menu)
  await page.locator('header button[title="Background"]').click();
  await page.getByText('Grid (maths)').click();
  // a second board with an imported PDF (old importer pre-renders page bitmaps)
  await page.evaluate(() => __inkspace.workspace.getState().create('board', null, 'Old PDF board'));
  await page.waitForTimeout(400);
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-testid="import-pdf"]')]);
  await fc.setFiles(__dirname + '/sample.pdf');
  await page.waitForFunction(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'pdfpage').length === 3, null, { timeout: 20000 });
  await page.click('[data-testid="tool-pen"]');
  await drag(300, 250, 600, 260);
  await page.waitForTimeout(800);
  const before = await snapshot(page);
  const oldBoards = await page.evaluate(() => Object.values(__inkspace.workspace.getState().nodes).filter((n) => n.kind === 'board').length);
  await ctx.close();
  process.kill(-server.pid);
  await new Promise((r) => setTimeout(r, 1200));

  // ---------- 2. new app on the same origin + profile ----------
  server = await serve(newDist);
  ctx = await chromium.launchPersistentContext(profile, { executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'], viewport: { width: 1400, height: 860 }, serviceWorkers: 'block' });
  page = ctx.pages()[0] || (await ctx.newPage());
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL);
  await page.waitForSelector('[data-testid="canvas"]');
  await page.waitForTimeout(1200);
  const after = await snapshot(page);

  check('all notebooks/boards kept with same ids, names and backgrounds', JSON.stringify(after.nodes) === JSON.stringify(before.nodes), `${before.nodes.length} items`);
  check('no starter notebooks re-seeded', (await page.evaluate(() => Object.values(__inkspace.workspace.getState().nodes).filter((n) => n.kind === 'board').length)) === oldBoards);
  check('every element (handwriting, shapes, text, PDF pages) byte-identical', JSON.stringify(after.elements) === JSON.stringify(before.elements), `${before.elements.length} elements`);
  check('all stored files (PDF + old page bitmaps) kept', JSON.stringify(after.assets) === JSON.stringify(before.assets), `${before.assets.length} files`);

  // open the old PDF board: old pre-rendered pages must show and appear in the page pane
  const pdfBoard = await page.evaluate(() => Object.values(__inkspace.workspace.getState().nodes).find((n) => n.name === 'Old PDF board').id);
  await page.evaluate((id) => __inkspace.workspace.getState().openBoard(id), pdfBoard);
  await page.waitForTimeout(1500);
  check('old PDF pages listed in the new page pane', (await page.locator('[data-testid="page-item"]').count()) === 3);
  await page.screenshot({ path: __dirname + '/out/upgrade-pdf-board.png' });
  const [dl] = await Promise.all([page.waitForEvent('download'), (async () => { await page.click('[data-testid="export-menu"]'); await page.getByText(/Pages as PDF/).click(); })()]);
  const out = __dirname + '/out/upgrade-export.pdf';
  await dl.saveAs(out);
  check('old PDF + its annotations export from the new app', fs.readFileSync(out).slice(0, 5).toString() === '%PDF-');

  // the handwriting board: background still "grid", unchanged look (no custom settings written)
  const hw = await page.evaluate(() => Object.values(__inkspace.workspace.getState().nodes).find((n) => n.background === 'grid' && n.kind === 'board'));
  await page.evaluate((id) => __inkspace.workspace.getState().openBoard(id), hw.id);
  await page.waitForTimeout(800);
  const bg = await page.evaluate(() => ({ s: __inkspace.board.getState().bg, custom: __inkspace.board.getState().bgCustom, img: getComputedStyle(document.querySelector('[data-testid="canvas"]')).backgroundImage }));
  check('old board background shows unchanged (grid, not rewritten)', bg.s.kind === 'grid' && !bg.custom && /linear-gradient/.test(bg.img) && !hw.bg);
  await page.screenshot({ path: __dirname + '/out/upgrade-handwriting-board.png' });

  // after opening boards, still nothing lost
  await page.waitForTimeout(600);
  const final = await snapshot(page);
  check('opening boards in the new app changes no stored content', JSON.stringify(final.elements) === JSON.stringify(before.elements));
  check('no errors in the new app', errors.length === 0, errors.slice(0, 2).join(' | '));

  // ---------- 3. rollback: new page-anchored ink → "prepare for older version" → old app ----------
  await page.evaluate(() => __inkspace.workspace.getState().create('board', null, 'Rollback test'));
  await page.waitForTimeout(400);
  await page.getByText('Add a page').click();
  await page.waitForTimeout(400);
  const pg = await page.evaluate(() => Object.values(__inkspace.board.getState().elements).find((e) => e.type === 'page'));
  await page.evaluate((p) => __inkspace.board.getState().setCamera({ scale: 1, x: 500 - p.x - p.width / 2, y: 150 - p.y }), pg);
  await page.click('[data-testid="tool-pen"]');
  const cb = await page.locator('[data-testid="canvas"]').boundingBox();
  await page.mouse.move(cb.x + 400, cb.y + 400);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(cb.x + 400 + i * 12, cb.y + 400 + i * 3);
  await page.mouse.up();
  await page.waitForTimeout(600);
  const world = await page.evaluate(() => Object.values(__inkspace.board.getState().elements).find((e) => e.type === 'stroke'));
  const storedRel = await page.evaluate(async () => {
    const req = indexedDB.open('inkspace');
    const db = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    const all = await new Promise((r) => { const q = db.transaction('elements').objectStore('elements').getAll(); q.onsuccess = () => r(q.result); });
    return all.find((e) => e.type === 'stroke' && e.rel === 1) || null;
  });
  check('new ink is stored page-anchored (relative to its page)', !!storedRel && storedRel.pageId === pg.id && Math.abs(storedRel.x + pg.x - world.x) < 0.01);
  await page.locator('header').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByText('Pen, stylus & cursor').click();
  await page.click('[data-testid="tab-storage"]');
  await page.getByRole('button', { name: 'Prepare data for an older version' }).click();
  await page.waitForTimeout(1200);
  await ctx.close();
  process.kill(-server.pid);
  await new Promise((r) => setTimeout(r, 1200));
  server = await serve(oldDist);
  ctx = await chromium.launchPersistentContext(profile, { executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'], viewport: { width: 1400, height: 860 }, serviceWorkers: 'block' });
  page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto(URL);
  await page.waitForSelector('[data-testid="canvas"]');
  await page.waitForTimeout(800);
  const rb = await page.evaluate(() => Object.values(__inkspace.workspace.getState().nodes).find((n) => n.name === 'Rollback test').id);
  await page.evaluate((id) => __inkspace.workspace.getState().openBoard(id), rb);
  await page.waitForTimeout(800);
  const oldView = await page.evaluate(() => Object.values(__inkspace.board.getState().elements).find((e) => e.type === 'stroke'));
  check('rollback: after "prepare data for an older version" the previous build shows the ink in the same place', !!oldView && Math.abs(oldView.x - world.x) < 0.01 && Math.abs(oldView.y - world.y) < 0.01, oldView ? `old app: (${oldView.x.toFixed(1)}, ${oldView.y.toFixed(1)}) vs new: (${world.x.toFixed(1)}, ${world.y.toFixed(1)})` : 'missing');
  const oldBoardsFinal = await page.evaluate(() => Object.values(__inkspace.workspace.getState().nodes).filter((n) => n.kind === 'board').length);
  check('rollback: previous build still opens every board', oldBoardsFinal === oldBoards + 1);
  await ctx.close();
  process.kill(-server.pid);
  const fails = results.filter((r) => !r).length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
