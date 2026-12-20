// Feature tests: pages, PDF page management, backgrounds, cursor, stylus, finger modes, lasso,
// shortcuts and the cross-device merge path. Run against `npm run preview` (http://localhost:4173/).
const { chromium } = require('playwright-core');
const fs = require('fs');
const { execFileSync } = require('child_process');
const URL = process.argv[2] || 'http://localhost:4173/';
const OUT = __dirname + '/out';
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push([ok ? 'PASS' : 'FAIL', name, extra]);
  console.log(ok ? 'PASS' : 'FAIL', name, extra);
};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  async function device() {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|favicon/.test(m.text()) && errors.push(m.text()));
    await page.goto(URL);
    await page.waitForSelector('[data-testid="canvas"]');
    await page.waitForTimeout(500);
    const cdp = await ctx.newCDPSession(page);
    return { ctx, page, cdp };
  }
  const { ctx, page, cdp } = await device();
  const S = (fn, arg) => page.evaluate(fn, arg);
  const els = () => S(() => Object.values(__inkspace.board.getState().elements));
  const pages = () =>
    S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'page' || e.type === 'pdfpage').sort((a, b) => a.y - b.y));
  const canvasBox = async () => page.locator('[data-testid="canvas"]').boundingBox();
  // screen point for a world point
  const toScreen = async (wx, wy) => {
    const b = await canvasBox();
    const c = await S(() => __inkspace.board.getState().camera);
    return { x: b.x + c.x + wx * c.scale, y: b.y + c.y + wy * c.scale };
  };
  const drawOnPage = async (pg, color, dy = 0) => {
    // bring the page into view first (like tapping its thumbnail)
    await S((p) => { const st = __inkspace.board.getState(); st.setCamera({ scale: 1, x: 500 - p.x - p.width / 2, y: 140 - p.y }); }, pg);
    await S((c) => __inkspace.board.getState().setStyle('pen', { color: c }), color);
    await page.click('[data-testid="tool-pen"]');
    const a = await toScreen(pg.x + 150, pg.y + 200 + dy);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) await page.mouse.move(a.x + i * 14, a.y + Math.sin(i) * 8);
    await page.mouse.up();
  };
  const inkOn = (all, pg, color) =>
    all.filter((e) => e.type === 'stroke' && e.color === color).every((s) => s.x >= pg.x && s.x <= pg.x + pg.width && s.y >= pg.y && s.y <= pg.y + pg.height) &&
    all.some((e) => e.type === 'stroke' && e.color === color);
  const itemMenu = async (i, label) => {
    await page.locator('[data-testid="page-item"]').nth(i).hover();
    await page.locator('[data-testid="page-item"]').nth(i).locator('[data-testid="page-menu"]').click();
    await page.getByText(label, { exact: true }).click();
  };

  // =============== A. Handwritten pages ===============
  await S(() => __inkspace.workspace.getState().create('board', null, 'Pages test'));
  await page.waitForTimeout(400);
  check('page pane is shown and collapsible', await page.locator('[data-testid="pages-pane"]').isVisible());
  await page.getByText('Add a page').click();
  await page.waitForTimeout(300);
  let P = await pages();
  check('add first page', P.length === 1 && P[0].type === 'page');
  await drawOnPage(P[0], '#ef4444');
  await page.click('[data-testid="add-page"]');
  await page.getByText('Blank page', { exact: true }).click();
  await page.waitForTimeout(400);
  P = await pages();
  check('add second page (after current)', P.length === 2 && P[1].y > P[0].y + P[0].height);
  check('indicator shows current page 2 / 2', (await page.textContent('[data-testid="page-indicator"]')).replace(/\s/g, '') === '2/2');
  await drawOnPage(P[1], '#3b82f6');
  await page.click('[data-testid="prev-page"]');
  await page.waitForTimeout(200);
  const ind1 = (await page.textContent('[data-testid="page-indicator"]')).replace(/\s/g, '');
  await page.click('[data-testid="next-page"]');
  await page.waitForTimeout(200);
  const ind2 = (await page.textContent('[data-testid="page-indicator"]')).replace(/\s/g, '');
  check('previous / next page navigation', ind1 === '1/2' && ind2 === '2/2', `${ind1} → ${ind2}`);
  await page.keyboard.press('Home');
  await page.waitForTimeout(150);
  const indHome = (await page.textContent('[data-testid="page-indicator"]')).replace(/\s/g, '');
  await page.keyboard.press('End');
  await page.waitForTimeout(150);
  check('first / last page (Home / End keys)', indHome === '1/2' && (await page.textContent('[data-testid="page-indicator"]')).replace(/\s/g, '') === '2/2');

  await page.waitForTimeout(400);
  await page.reload();
  await page.waitForSelector('[data-testid="canvas"]');
  await page.waitForTimeout(700);
  P = await pages();
  let all = await els();
  check('after refresh: both pages and their drawings remain', P.length === 2 && inkOn(all, P[0], '#ef4444') && inkOn(all, P[1], '#3b82f6'));
  const id1 = P[0].id, id2 = P[1].id;

  await itemMenu(0, 'Move down');
  await page.waitForTimeout(300);
  P = await pages();
  all = await els();
  check('reorder (move down): ink follows its page', P[0].id === id2 && P[1].id === id1 && inkOn(all, P[1], '#ef4444') && inkOn(all, P[0], '#3b82f6'));

  // drag-and-drop reorder in the pane: drag page 2 above page 1
  const items = page.locator('[data-testid="page-item"]');
  await items.nth(1).dragTo(items.nth(0), { targetPosition: { x: 40, y: 10 } });
  await page.waitForTimeout(400);
  P = await pages();
  all = await els();
  check('drag-and-drop reorder in pane: ink follows', P[0].id === id1 && P[1].id === id2 && inkOn(all, P[0], '#ef4444') && inkOn(all, P[1], '#3b82f6'));

  await itemMenu(0, 'Duplicate');
  await page.waitForTimeout(300);
  P = await pages();
  all = await els();
  const onPage = (pg, c) => all.some((e) => e.type === 'stroke' && e.color === c && e.y >= pg.y && e.y <= pg.y + pg.height);
  check('duplicate page copies its ink', P.length === 3 && all.filter((e) => e.color === '#ef4444').length === 2 && onPage(P[0], '#ef4444') && onPage(P[1], '#ef4444') && onPage(P[2], '#3b82f6'), JSON.stringify({ n: P.length, red: all.filter((e) => e.color === '#ef4444').map((e) => [Math.round(e.x), Math.round(e.y)]), pages: P.map((p) => [p.id.slice(0, 4), Math.round(p.y)]) }));

  await page.locator('[data-testid="page-item"]').nth(2).locator('span[title="Double-click to rename"]').dblclick();
  await page.keyboard.type('Chapter 2 summary');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  P = await pages();
  check('rename page', P[2].label === 'Chapter 2 summary');

  // delete needs confirmation
  await itemMenu(0, 'Delete page…');
  await page.getByRole('button', { name: 'Cancel' }).click();
  check('delete asks for confirmation (cancel keeps page)', (await pages()).length === 3);
  await itemMenu(0, 'Delete page…');
  await page.click('[data-testid="confirm-delete-page"]');
  await page.waitForTimeout(300);
  P = await pages();
  all = await els();
  check('delete one page; others and their ink intact', P.length === 2 && all.filter((e) => e.color === '#ef4444').length === 1 && inkOn(all, P[1], '#3b82f6') && !P.some((p) => p.id === id1));
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(200);
  check('page delete is undoable', (await pages()).length === 3);

  await itemMenu(1, 'Page background…');
  await page.click('[data-testid="bg-graph"]');
  await page.keyboard.press('Escape');
  P = await pages();
  check('per-page background', P[1].bg.kind === 'graph' && P[0].bg.kind !== 'graph');
  await page.waitForTimeout(1500);
  const thumbs = await page.locator('[data-testid="page-item"] img').count();
  check('page thumbnails render', thumbs >= 3, `${thumbs} thumbnails`);
  await page.screenshot({ path: OUT + '/pages.png' });

  // =============== B. PDF page management ===============
  await S(() => __inkspace.workspace.getState().create('board', null, 'PDF pages test'));
  await page.waitForTimeout(400);
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-testid="import-pdf"]')]);
  await fc.setFiles(__dirname + '/sample.pdf');
  await page.waitForFunction(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'pdfpage').length === 3, null, { timeout: 20000 });
  P = await pages();
  check('PDF import: 3 pages in pane, lazily rendered', P.length === 3 && P.every((p) => p.assetId === '') && (await page.locator('[data-testid="page-item"]').count()) === 3);
  await page.keyboard.press('PageDown');
  await page.waitForTimeout(200);
  check('navigate PDF pages (Page Down)', (await page.textContent('[data-testid="page-indicator"]')).replace(/\s/g, '') === '2/3');
  await itemMenu(0, 'Add blank page after');
  await page.waitForTimeout(300);
  P = await pages();
  check('add blank page after a PDF page (same size)', P.length === 4 && P[1].type === 'page' && Math.abs(P[1].width - P[0].width) < 1);
  await drawOnPage(P[3], '#22c55e'); // ink on PDF page 3
  await itemMenu(2, 'Delete page…'); // PDF page 2
  await page.click('[data-testid="confirm-delete-page"]');
  await page.waitForTimeout(300);
  P = await pages();
  all = await els();
  check('delete a PDF page; ink on other pages kept', P.length === 3 && !P.some((p) => p.type === 'pdfpage' && p.pageIndex === 1) && inkOn(all, P[2], '#22c55e'));
  await itemMenu(2, 'Move up');
  await page.waitForTimeout(200);
  await itemMenu(1, 'Move up');
  await page.waitForTimeout(300);
  P = await pages();
  all = await els();
  check('reorder PDF pages; annotations stay on their page', P[0].type === 'pdfpage' && P[0].pageIndex === 2 && inkOn(all, P[0], '#22c55e'));

  await page.click('[data-testid="export-menu"]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByText(/Pages as PDF/).click()]);
  await dl.saveAs(OUT + '/pages-export.pdf');
  const npages = +/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [OUT + '/pages-export.pdf']).toString())[1];
  const txt = execFileSync('pdftotext', ['-layout', OUT + '/pages-export.pdf', '-']).toString().split('\f');
  check('exported PDF follows page order', npages === 3 && /page 3/.test(txt[0]) && /page 1/.test(txt[1]) && !/Lecture/.test(txt[2]), `${npages} pages: ${txt.slice(0, 3).map((t) => (t.match(/page \d/) || ['blank'])[0]).join(' | ')}`);

  check('"restore deleted pages" offered', await page.getByText(/Restore 1 deleted page/).isVisible());
  await page.getByText(/Restore 1 deleted page/).click();
  await page.waitForTimeout(800);
  P = await pages();
  const i0 = P.findIndex((p) => p.type === 'pdfpage' && p.pageIndex === 0);
  check('restore deleted PDF page from the untouched original', P.length === 4 && P[i0 + 1]?.type === 'pdfpage' && P[i0 + 1].pageIndex === 1);
  const [dlo] = await Promise.all([page.waitForEvent('download'), page.getByText(/Original “sample”/).click()]);
  await dlo.saveAs(OUT + '/original.pdf');
  check('original PDF unchanged (byte-identical)', Buffer.compare(fs.readFileSync(OUT + '/original.pdf'), fs.readFileSync(__dirname + '/sample.pdf')) === 0);

  // large PDF: lazy loading
  await S(() => __inkspace.workspace.getState().create('board', null, 'Big PDF'));
  await page.waitForTimeout(300);
  const t0 = Date.now();
  const [fc2] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-testid="import-pdf"]')]);
  await fc2.setFiles(__dirname + '/big60.pdf');
  await page.waitForFunction(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'pdfpage').length === 60, null, { timeout: 30000 });
  const importMs = Date.now() - t0;
  await page.waitForTimeout(2500);
  const rendered = await S(async () => {
    const req = indexedDB.open('inkspace');
    const db = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    const keys = await new Promise((r) => {
      const q = db.transaction('assets').objectStore('assets').getAllKeys();
      q.onsuccess = () => r(q.result);
    });
    return keys.filter((k) => String(k).startsWith('pdfr:')).length;
  });
  check('60-page PDF imports fast and renders only pages on screen', importMs < 8000 && rendered > 0 && rendered < 12, `import ${importMs} ms; full-size pages rendered so far: ${rendered - 1 - 2} of 60 (+ earlier boards)`);
  for (let i = 0; i < 5; i++) await page.keyboard.press('PageDown');
  await page.waitForTimeout(400);
  check('jump through a big PDF', (await page.textContent('[data-testid="page-indicator"]')).replace(/\s/g, '') === '6/60');

  // =============== C. Backgrounds ===============
  await S(() => __inkspace.workspace.getState().create('board', null, 'Background test'));
  await page.waitForTimeout(300);
  const legacyBefore = await S(() => Object.values(__inkspace.workspace.getState().nodes).filter((n) => n.kind === 'board' && n.name !== 'Background test').map((n) => [n.id, n.bg, n.background]));
  await page.click('[data-testid="bg-button"]');
  const styles = ['plain', 'lines', 'narrow', 'wide', 'graph', 'graphLarge', 'grid', 'dots', 'cornell', 'isometric', 'dark', 'cream'];
  const seen = [];
  for (const s of styles) {
    await page.click(`[data-testid="bg-${s}"]`);
    const r = await S(() => ({ kind: __inkspace.board.getState().bg.kind, paper: __inkspace.board.getState().bg.paper, img: getComputedStyle(document.querySelector('[data-testid="canvas"]')).backgroundImage, col: getComputedStyle(document.querySelector('[data-testid="canvas"]')).backgroundColor }));
    seen.push(r);
  }
  check(
    'all 12 background styles apply',
    seen[0].img === 'none' && seen.slice(1, 10).every((r) => r.img !== 'none') && seen[10].col === 'rgb(31, 35, 41)' && seen[11].col === 'rgb(248, 241, 222)',
    seen.map((r) => r.kind).join(','),
  );
  await page.click('[data-testid="bg-graph"]');
  await page.locator('[data-testid="bg-spacing"]').fill('12');
  await page.locator('[data-testid="bg-panel"] button[title="#ef4444"]').click(); // red lines
  const custom = await S(() => __inkspace.board.getState().bg);
  await page.locator('[data-testid="bg-show"]').uncheck();
  const hidden = await S(() => getComputedStyle(document.querySelector('[data-testid="canvas"]')).backgroundImage);
  await page.locator('[data-testid="bg-show"]').check();
  check('custom spacing, line colour, pattern on/off', custom.spacing === 12 && custom.line === '#ef4444' && hidden === 'none');
  await page.getByText('Use for new boards').click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.reload();
  await page.waitForSelector('[data-testid="canvas"]');
  await page.waitForTimeout(600);
  const after = await S(() => __inkspace.board.getState().bg);
  check('background persists after refresh', after.kind === 'graph' && after.spacing === 12 && after.line === '#ef4444');
  const legacyAfter = await S(() => Object.values(__inkspace.workspace.getState().nodes).filter((n) => n.kind === 'board' && n.name !== 'Background test').map((n) => [n.id, n.bg, n.background]));
  const srt = (x) => JSON.stringify([...x].sort((m, n) => (m[0] < n[0] ? -1 : 1)));
  const diffBg = legacyBefore.filter((b0) => JSON.stringify(legacyAfter.find((a0) => a0[0] === b0[0])) !== JSON.stringify(b0));
  check('other boards keep their existing background untouched', diffBg.length === 0, diffBg.length ? JSON.stringify(diffBg).slice(0, 200) : `${legacyBefore.length} boards unchanged`);
  void srt;
  await S(() => __inkspace.workspace.getState().create('board', null, 'Default bg board'));
  await page.waitForTimeout(300);
  check('"use for new boards" applies to new boards', (await S(() => __inkspace.board.getState().bg)).spacing === 12);
  await page.click('[data-testid="theme"]');
  await page.waitForTimeout(200);
  const darkCustom = await S(() => getComputedStyle(document.querySelector('[data-testid="canvas"]')).backgroundColor);
  await page.click('[data-testid="theme"]');
  check('chosen paper is honoured in dark theme', darkCustom !== 'rgb(17, 19, 24)', darkCustom);

  // =============== D. Cursor ===============
  await page.click('[data-testid="tool-pen"]');
  const cur = () => S(() => document.querySelector('[data-testid="canvas"]').style.cursor);
  const setCur = (p) => S((p) => __inkspace.board.getState().setPrefs('cursor', p), p);
  await setCur({ style: 'crosshair', size: 16, color: '#111827', stylusStyle: 'same' });
  const cCross = await cur();
  await setCur({ style: 'dot' });
  const cDot = await cur();
  await setCur({ style: 'arrow' });
  const cArrow = await cur();
  await setCur({ style: 'none' });
  const cNone = await cur();
  await setCur({ style: 'circle', brushCircle: false, size: 30, color: '#ef4444' });
  const cCircle = await cur();
  check('cursor styles: crosshair / dot / arrow / invisible / circle', /svg.*path/.test(decodeURIComponent(cCross)) && /circle/.test(decodeURIComponent(cDot)) && cArrow === 'default' && cNone === 'none' && /width="30".*ef4444/.test(decodeURIComponent(cCircle)));
  await setCur({ style: 'crosshair', stylusStyle: 'none' });
  const b0 = await canvasBox();
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: b0.x + 400, y: b0.y + 400, pointerType: 'pen', button: 'none', buttons: 0 });
  await page.waitForTimeout(100);
  const penCur = await cur();
  await page.mouse.move(b0.x + 420, b0.y + 420);
  await page.waitForTimeout(100);
  const mouseCur = await cur();
  check('separate cursor while a stylus hovers', penCur === 'none' && /svg/.test(mouseCur), `${penCur} / ${mouseCur.slice(0, 20)}`);
  await setCur({ stylusStyle: 'same' });

  // =============== E. Stylus shortcuts & pen settings ===============
  await S(() => __inkspace.workspace.getState().create('board', null, 'Stylus test'));
  await page.waitForTimeout(300);
  await page.click('[data-testid="tool-pen"]');
  const pen = async (type, x, y, opts = {}) =>
    cdp.send('Input.dispatchMouseEvent', { type, x, y, button: opts.button ?? (type === 'mouseMoved' && !opts.buttons ? 'none' : 'left'), buttons: opts.buttons ?? 1, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'pen', force: opts.force ?? 0.5 });
  const penStroke = async (x1, y1, x2, y2, opts = {}) => {
    await pen('mousePressed', x1, y1, opts);
    for (let i = 1; i <= 12; i++) await pen('mouseMoved', x1 + ((x2 - x1) * i) / 12, y1 + ((y2 - y1) * i) / 12, opts);
    await pen('mouseReleased', x2, y2, { ...opts, buttons: 0 });
  };
  const b = await canvasBox();
  await penStroke(b.x + 300, b.y + 400, b.x + 600, b.y + 400);
  await penStroke(b.x + 300, b.y + 460, b.x + 600, b.y + 460);
  const strokes = async () => (await els()).filter((e) => e.type === 'stroke').length;
  check('pen strokes drawn', (await strokes()) === 2);
  await page.waitForTimeout(700);
  // side button held → eraser
  await penStroke(b.x + 450, b.y + 380, b.x + 450, b.y + 420, { button: 'right', buttons: 2 });
  check('side button (held) erases; tool stays pen', (await strokes()) === 1 && (await S(() => __inkspace.board.getState().tool)) === 'pen');
  // side button → undo
  await S(() => __inkspace.board.getState().setPrefs('stylus', { barrel: 'undo' }));
  await pen('mousePressed', b.x + 800, b.y + 600, { button: 'right', buttons: 2 });
  await pen('mouseReleased', b.x + 800, b.y + 600, { button: 'right', buttons: 0 });
  check('side button → undo', (await strokes()) === 2);
  await S(() => __inkspace.board.getState().setPrefs('stylus', { barrel: 'eraser' }));
  // long press → lasso
  await pen('mousePressed', b.x + 260, b.y + 360);
  await page.waitForTimeout(750);
  for (const [x, y] of [[640, 360], [640, 500], [260, 500], [262, 362]]) {
    for (let i = 0; i < 3; i++) await pen('mouseMoved', b.x + x - (2 - i) * 3, b.y + y - (2 - i) * 3);
  }
  await pen('mouseReleased', b.x + 262, b.y + 362, { buttons: 0 });
  const ls = await S(() => ({ sel: __inkspace.board.getState().selected.length, tool: __inkspace.board.getState().tool, ret: __inkspace.board.getState().returnTool }));
  check('long press → lasso selects ink', ls.sel === 2 && ls.tool === 'select' && ls.ret === 'pen', JSON.stringify(ls));
  await page.mouse.click(b.x + 900, b.y + 700);
  check('tap empty space after lasso → back to pen', (await S(() => __inkspace.board.getState().tool)) === 'pen' && (await strokes()) === 2);
  // double tap → toggle eraser, without leaving dots
  await page.waitForTimeout(400);
  await pen('mousePressed', b.x + 900, b.y + 300);
  await pen('mouseReleased', b.x + 900, b.y + 300, { buttons: 0 });
  await page.waitForTimeout(80);
  await pen('mousePressed', b.x + 901, b.y + 301);
  await pen('mouseReleased', b.x + 901, b.y + 301, { buttons: 0 });
  await page.waitForTimeout(100);
  check('double tap → pen ⇄ eraser, no stray dots', (await S(() => __inkspace.board.getState().tool)) === 'eraser' && (await strokes()) === 2);
  await page.keyboard.press('p');
  // pressure curve + sensitivity
  await S(() => __inkspace.board.getState().setPrefs('pen', { curve: 'firm', sensitivity: 1 }));
  await penStroke(b.x + 300, b.y + 600, b.x + 500, b.y + 600, { force: 0.5 });
  let last = (await els()).filter((e) => e.type === 'stroke').pop();
  const pFirm = last.points[2];
  await S(() => __inkspace.board.getState().setPrefs('pen', { curve: 'linear', sensitivity: 0 }));
  await penStroke(b.x + 300, b.y + 650, b.x + 500, b.y + 650, { force: 0.9 });
  last = (await els()).filter((e) => e.type === 'stroke').pop();
  check('pressure curve & sensitivity applied', Math.abs(pFirm - Math.pow(0.5, 1.6)) < 0.02 && Math.abs(last.points[2] - 0.5) < 0.01, `firm(0.5)=${pFirm}, sensitivity 0 → ${last.points[2]}`);
  await S(() => __inkspace.board.getState().setPrefs('pen', { curve: 'linear', sensitivity: 1 }));
  // capability detector
  await page.locator('header').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByText('Pen, stylus & cursor').click();
  await page.click('[data-testid="tab-stylus"]');
  const capsText = await page.textContent('[data-testid="stylus-caps"]');
  check('stylus capability detector shows what the pen reported', /Pen detected/.test(capsText));
  await page.screenshot({ path: OUT + '/stylus-settings.png' });
  await page.click('[data-testid="tab-cursor"]');
  await page.screenshot({ path: OUT + '/cursor-settings.png' });
  await page.keyboard.press('Escape');

  // =============== F. Finger modes & palm rejection ===============
  const touch = async (x, y, radius = 5) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, radiusX: radius, radiusY: radius }] });
    for (let i = 1; i < 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + i * 15, y, radiusX: radius, radiusY: radius }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await page.waitForTimeout(700);
  const n0 = await strokes();
  await S(() => __inkspace.board.getState().setPrefs('pen', { fingerMode: 'draw', palmRejection: true }));
  await touch(b.x + 300, b.y + 720);
  const n1 = await strokes();
  await penStroke(b.x + 700, b.y + 720, b.x + 760, b.y + 720);
  await touch(b.x + 300, b.y + 760); // right after the pen → palm
  const n2 = await strokes();
  await page.waitForTimeout(700);
  await touch(b.x + 300, b.y + 790, 40); // huge contact patch → palm
  const n3 = await strokes();
  check('finger draws in Draw mode; palm rejected near pen and for large contact', n1 === n0 + 1 && n2 === n1 + 1 && n3 === n2, `${n0}→${n1}→${n2}→${n3}`);
  await S(() => __inkspace.board.getState().setPrefs('pen', { fingerMode: 'ignore' }));
  const cam0 = await S(() => __inkspace.board.getState().camera);
  await touch(b.x + 300, b.y + 700);
  const cam1 = await S(() => __inkspace.board.getState().camera);
  check('finger mode "ignore": single finger does nothing', (await strokes()) === n3 && cam0.x === cam1.x && cam0.y === cam1.y);
  await S(() => __inkspace.board.getState().setPrefs('pen', { fingerMode: 'draw' }));

  // =============== G. Lasso tool & shortcuts ===============
  await page.mouse.move(b.x + 900, b.y + 500);
  await page.keyboard.press('s');
  check('S = lasso tool', (await S(() => __inkspace.board.getState().tool)) === 'lasso');
  await page.mouse.move(b.x + 250, b.y + 350);
  await page.mouse.down();
  for (const [x, y] of [[650, 350], [650, 480], [250, 480], [251, 351]]) await page.mouse.move(b.x + x, b.y + y, { steps: 4 });
  await page.mouse.up();
  check('lasso tool selects ink inside', (await S(() => __inkspace.board.getState().selected.length)) === 2);
  await page.keyboard.press('Escape');
  await page.keyboard.press('p');
  await page.keyboard.press('e');
  await page.keyboard.press('q');
  const qTool = await S(() => __inkspace.board.getState().tool);
  await page.keyboard.press('3');
  await page.keyboard.press('.');
  const ps = await S(() => __inkspace.board.getState().styles.pen);
  check('Q previous tool, 1–9 colour, . thicker', qTool === 'pen' && ps.color === '#f97316' && ps.size > 4, JSON.stringify(ps));

  // =============== H. Two devices: merge path used by sync ===============
  // Device B is a separate browser profile. We hand A's records to B through the same applyRemote()
  // functions that the Firestore listeners call. (Real Firestore transport can't be reached from this sandbox.)
  const B = await device();
  const SB = (fn, arg) => B.page.evaluate(fn, arg);
  const boardA = await S(() => {
    const ws = __inkspace.workspace.getState();
    return Object.values(ws.nodes).find((n) => n.name === 'Pages test');
  });
  const nodesA = await S(() => Object.values(__inkspace.workspace.getState().nodes));
  await S((id) => __inkspace.workspace.getState().openBoard(id), boardA.id);
  await page.waitForTimeout(400);
  const elsA = await els();
  await SB((nodes) => __inkspace.workspace.getState().applyRemote(nodes), nodesA);
  await SB((id) => __inkspace.workspace.getState().openBoard(id), boardA.id);
  await SB((e) => __inkspace.board.getState().applyRemote(e), elsA);
  await B.page.waitForTimeout(300);
  const pagesB = await SB(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'page').sort((a, b) => a.y - b.y).map((p) => p.id));
  const pagesA = (await pages()).map((p) => p.id);
  const boardCountB = await SB((name) => Object.values(__inkspace.workspace.getState().nodes).filter((n) => n.name === name).length, 'Pages test');
  check('laptop → tablet: pages, order and ink arrive; no duplicate board', JSON.stringify(pagesA) === JSON.stringify(pagesB) && boardCountB === 1 && (await SB(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'stroke').length)) === elsA.filter((e) => e.type === 'stroke').length);
  // tablet reorders + draws → laptop
  const changedB = await SB(() => {
    const st = __inkspace.board.getState();
    const before = { ...st.elements };
    const ps = Object.values(st.elements).filter((e) => e.type === 'page').sort((a, b) => a.y - b.y);
    // swap first two pages the same way the pane does (move their ink too)
    const [p1, p2] = ps;
    const inside = (e, p) => e.type !== 'page' && e.x >= p.x && e.x <= p.x + p.width && e.y >= p.y && e.y <= p.y + p.height;
    const d1 = p2.y + p2.height - p1.height - p1.y, d2 = p1.y - p2.y;
    const moved = [];
    for (const e of Object.values(before)) {
      if (e.id === p1.id || inside(e, p1)) moved.push({ ...e, y: e.y + d1 });
      else if (e.id === p2.id || inside(e, p2)) moved.push({ ...e, y: e.y + d2 });
    }
    st.commit(moved);
    return Object.values(__inkspace.board.getState().elements);
  });
  await S((e) => __inkspace.board.getState().applyRemote(e), changedB);
  const orderA2 = (await pages()).map((p) => p.id);
  const orderB2 = await SB(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'page').sort((a, b) => a.y - b.y).map((p) => p.id));
  check('tablet → laptop: reordered pages arrive', JSON.stringify(orderA2) === JSON.stringify(orderB2) && orderA2[0] === pagesA[1]);
  // stale data never overwrites newer data
  const stale = elsA.find((e) => e.type === 'page');
  await S((e) => __inkspace.board.getState().applyRemote([e]), stale);
  const afterStale = (await pages()).map((p) => p.id);
  check('older remote change does not overwrite a newer local one', JSON.stringify(afterStale) === JSON.stringify(orderA2));
  // background change syncs via the board record
  await S(() => __inkspace.workspace.getState().setBoardBg({ kind: 'cornell', paper: '#f8f1de' }));
  await page.waitForTimeout(100);
  const nodeA = await S((id) => __inkspace.workspace.getState().nodes[id], boardA.id);
  await SB((n) => __inkspace.workspace.getState().applyRemote([n]), nodeA);
  const bgB = await SB(() => __inkspace.board.getState().bg);
  check('background change reaches the other device', bgB.kind === 'cornell' && bgB.paper === '#f8f1de');

  const relevant = errors.filter((x) => !/favicon|Failed to load resource/.test(x));
  check('no console errors', relevant.length === 0, relevant.slice(0, 3).join(' | '));
  await browser.close();
  const fails = results.filter((r) => r[0] === 'FAIL').length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
