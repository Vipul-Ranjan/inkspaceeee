// Sub-pages (3.1, 3.2 below page 3 in side-by-side layout, and in the exported PDF), customisable colour keys,
// and hold-to-snap shapes.
// Run against `npm run preview`:  node tests/extras.cjs http://localhost:4173/
const { chromium } = require('playwright-core');
const { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream } = require('pdf-lib');
const zlib = require('zlib');
const fs = require('fs');
const URL = process.argv[2] || 'http://localhost:4173/';
const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(ok ? 'PASS' : 'FAIL', name, extra);
};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const S = (fn, arg) => page.evaluate(fn, arg);
  await page.goto(URL);
  await page.waitForFunction(() => window.__inkspace?.workspace.getState().ready, null, { timeout: 30000 });
  await S(() => __inkspace.board.getState().set({ toolbarMin: false, showPages: true }));

  // ================= sub-pages =================
  await S(() => __inkspace.workspace.getState().create('board', null, 'Sub-pages test'));
  await page.waitForSelector('[data-testid="pages-pane"]');
  await page.click('[data-testid="add-page"]');
  await page.click('[data-testid="layout-horizontal"]');
  await page.waitForTimeout(300);
  for (let i = 0; i < 4; i++) {
    await page.click('[data-testid="add-page"]');
    await page.getByText('Blank page', { exact: true }).click();
    await page.waitForTimeout(250);
  }
  const itemMenu = async (i, testid) => {
    await page.locator('[data-testid="page-item"]').nth(i).hover();
    await page.locator('[data-testid="page-item"]').nth(i).locator('[data-testid="page-menu"]').click();
    await page.click(`[data-testid="${testid}"]`);
    await page.waitForTimeout(300);
  };
  await itemMenu(2, 'menu-add-below'); // 3.1 below page 3
  await itemMenu(3, 'menu-add-below'); // 3.2 below 3.1
  const numbers = async () => (await page.locator('[data-testid="page-number"]').allTextContents()).map((t) => t.trim());
  check('page list is numbered 1, 2, 3, 3.1, 3.2, 4', JSON.stringify(await numbers()) === '["1","2","3","3.1","3.2","4"]', JSON.stringify(await numbers()));
  const geo = await S(() => {
    const els = __inkspace.board.getState().elements;
    return Object.values(els).filter((e) => e.type === 'page').map((p) => ({ x: p.x, y: p.y, w: p.width, h: p.height, sub: !!p.sub })).sort((a, b) => a.x - b.x || a.y - b.y);
  });
  const [p1, p2, p3, s1, s2, p4] = geo;
  check('3.1 and 3.2 are stacked below page 3', s1.x === p3.x && s2.x === p3.x && s1.y > p3.y + p3.h && s2.y > s1.y + s1.h, JSON.stringify([p3, s1, s2].map((p) => [p.x, p.y])));
  check('page 4 starts a new column to the right, top-aligned', p4.x > p3.x + p3.w && p4.y === p3.y && p1.y === p3.y && p2.x > p1.x);
  check('page indicator counts main pages', /\/\s*4$/.test((await page.textContent('[data-testid="page-indicator"]')).trim()), await page.textContent('[data-testid="page-indicator"]'));

  // "Add page below" on page 3 again: the new page goes directly under 3 (and the others shift to 3.2, 3.3), then undo
  await itemMenu(2, 'menu-add-below');
  check('"Add page below" on 3 inserts the new page as 3.1', JSON.stringify(await numbers()) === '["1","2","3","3.1","3.2","3.3","4"]', JSON.stringify(await numbers()));
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);

  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Export PDF/ }).click()]);
  const file = await dl.path();
  const pdf = await PDFDocument.load(fs.readFileSync(file));
  check('exported PDF has 6 pages', pdf.getPageCount() === 6, String(pdf.getPageCount()));
  const nums = pdf.catalog.lookup(PDFName.of('PageLabels'), PDFDict).lookup(PDFName.of('Nums'), PDFArray);
  const labels = [];
  for (let i = 0; i < nums.size(); i += 2) labels.push(nums.lookup(i + 1, PDFDict).lookup(PDFName.of('P')).decodeText());
  check('PDF page labels are 1, 2, 3, 3.1, 3.2, 4', JSON.stringify(labels) === '["1","2","3","3.1","3.2","4"]', JSON.stringify(labels));
  const printed = pdf.getPages().map((pg) => {
    const c = pg.node.Contents();
    const streams = c instanceof PDFArray ? c.asArray().map((r) => pdf.context.lookup(r)) : [c];
    const txt = streams
      .filter((s) => s instanceof PDFRawStream)
      .map((s) => {
        const raw = Buffer.from(s.contents);
        try { return zlib.inflateSync(raw).toString('latin1'); } catch { return raw.toString('latin1'); }
      })
      .join('\n');
    const m = [...txt.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map((x) => Buffer.from(x[1], 'hex').toString('latin1'));
    return m[m.length - 1];
  });
  check('each exported page has its number printed', JSON.stringify(printed) === '["1","2","3","3.1","3.2","4"]', JSON.stringify(printed));

  // "Make it a main page" turns 3.2 into 4 (old 4 becomes 5)
  await page.locator('[data-testid="page-item"]').nth(4).hover();
  await page.locator('[data-testid="page-item"]').nth(4).locator('[data-testid="page-menu"]').click();
  await page.getByText('Make it a main page', { exact: true }).click();
  await page.waitForTimeout(300);
  check('"Make it a main page" renumbers 3.2 → 4', JSON.stringify(await numbers()) === '["1","2","3","3.1","4","5"]', JSON.stringify(await numbers()));

  // ================= colour keys =================
  await S(() => __inkspace.workspace.getState().create('board', null, 'Colour keys test'));
  await page.waitForSelector('[data-testid="canvas"]');
  await page.click('[data-testid="more-menu"]');
  await page.getByText('Pen, stylus & cursor').click();
  await page.click('[data-testid="tab-colours"]');
  const red = await S(() => __inkspace.board.getState().colorKeys.ink[1].color);
  await page.locator('[data-testid="colour-key-ink-1"] [data-testid="key-capture"]').click();
  await page.keyboard.press('r');
  check('pressing R assigns it to colour 2', (await S(() => __inkspace.board.getState().colorKeys.ink[1].key)) === 'R');
  check('settings warn that R replaces the Rectangle tool', (await page.getByText('replaces “Rectangle tool”').count()) === 1);
  await page.locator('[data-testid="colour-key-ink-2"] [data-testid="key-capture"]').click();
  await page.keyboard.press('Alt+3');
  check('Alt+3 can be assigned', (await S(() => __inkspace.board.getState().colorKeys.ink[2].key)) === 'Alt+3');
  await page.keyboard.press('Escape'); // closes the dialog
  await page.waitForTimeout(200);
  check('Esc closes the settings when no key is being assigned', (await page.locator('[data-testid="colour-keys"]').count()) === 0);
  await page.click('[data-testid="tool-pen"]');
  await page.locator('[data-testid="canvas"]').hover({ position: { x: 700, y: 500 } });
  await S(() => __inkspace.board.getState().setStyle('pen', { color: '#111827' }));
  await page.keyboard.press('r');
  const afterR = await S(() => ({ c: __inkspace.board.getState().styles.pen.color, t: __inkspace.board.getState().tool }));
  check('R picks colour 2 and keeps the pen (not the Rectangle tool)', afterR.c === red && afterR.t === 'pen', JSON.stringify(afterR));
  await page.keyboard.press('Alt+3');
  const orange = await S(() => __inkspace.board.getState().colorKeys.ink[2].color);
  check('Alt+3 picks colour 3', (await S(() => __inkspace.board.getState().styles.pen.color)) === orange);
  await S(() => __inkspace.board.getState().setStyle('pen', { color: '#111827' }));
  await page.keyboard.press('2');
  check('2 no longer picks a colour once reassigned', (await S(() => __inkspace.board.getState().styles.pen.color)) === '#111827');
  await page.keyboard.press('1');
  check('untouched keys keep working (1)', (await S(() => __inkspace.board.getState().styles.pen.color)) === (await S(() => __inkspace.board.getState().colorKeys.ink[0].color)));
  check('colour keys are remembered', (await S(() => JSON.parse(localStorage.getItem('ink.prefs')).colorKeys.ink[1].key)) === 'R');
  // back to the defaults through the settings' reset button
  await page.click('[data-testid="more-menu"]');
  await page.getByText('Pen, stylus & cursor').click();
  await page.click('[data-testid="tab-colours"]');
  await page.getByText('Reset to 1–9').click();
  check('"Reset to 1–9" restores the default keys', (await S(() => __inkspace.board.getState().colorKeys.ink.map((k) => k.key).join(''))) === '123456789');
  await page.keyboard.press('Escape');

  // ================= hold to snap =================
  await S(() => __inkspace.workspace.getState().create('board', null, 'Snap test'));
  await page.waitForSelector('[data-testid="canvas"]');
  await S(() => {
    const b = __inkspace.board.getState();
    b.set({ showPages: false, shapeSnap: true });
    b.setStyle('pen', { stabilizer: 0, color: '#111827', size: 4 });
    b.setTool('pen');
    b.setCamera({ scale: 1, x: 0, y: 0 });
  });
  await page.waitForTimeout(200);
  const box = await page.locator('[data-testid="canvas"]').boundingBox();
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 6;
  const drawPath = async (pts, holdMs) => {
    await page.mouse.move(box.x + pts[0][0], box.y + pts[0][1]);
    await page.mouse.down();
    for (const [x, y] of pts.slice(1)) await page.mouse.move(box.x + x + rnd(), box.y + y + rnd());
    if (holdMs) await page.waitForTimeout(holdMs);
    await page.mouse.up();
    await page.waitForTimeout(150);
    return S(() => {
      const st = Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'stroke').sort((a, b) => b.z - a.z)[0];
      const p = [];
      for (let i = 0; i < st.points.length; i += 3) p.push([st.x + st.points[i], st.y + st.points[i + 1]]);
      return p;
    });
  };
  const circle = Array.from({ length: 70 }, (_, i) => [600 + 120 * Math.cos((i / 66) * 2 * Math.PI), 420 + 120 * Math.sin((i / 66) * 2 * Math.PI)]);
  const roundness = (p) => {
    // centre of the bounding box (a centroid is skewed by the few points where the outline overlaps to close)
    const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const r = p.map((q) => Math.hypot(q[0] - cx, q[1] - cy));
    const m = r.reduce((s, v) => s + v, 0) / r.length;
    return Math.sqrt(r.reduce((s, v) => s + (v - m) ** 2, 0) / r.length) / m;
  };
  const quick = await drawPath(circle, 0);
  const held = await drawPath(circle.map(([x, y]) => [x + 350, y]), 800);
  check('a quick circle stays hand-drawn', roundness(quick) > 0.008, roundness(quick).toFixed(4));
  check('holding at the end snaps it to a true circle', roundness(held) < 0.002, roundness(held).toFixed(4));

  const lineDev = (p) => {
    const [a, b] = [p[0], p[p.length - 1]];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return Math.max(...p.map((q) => Math.abs((b[0] - a[0]) * (a[1] - q[1]) - (a[0] - q[0]) * (b[1] - a[1])) / L));
  };
  const line = Array.from({ length: 40 }, (_, i) => [300 + i * 10, 700 + i * 0.6]);
  const heldLine = await drawPath(line, 800);
  check('held line becomes perfectly straight', lineDev(heldLine) < 0.6, lineDev(heldLine).toFixed(2));
  check('nearly-horizontal line snaps level', Math.abs(heldLine[0][1] - heldLine[heldLine.length - 1][1]) < 0.6);

  const word = [[200, 200], [210, 185], [220, 200], [228, 186], [236, 200], [244, 190], [250, 200]];
  const before = await drawPath(word, 0);
  const heldWord = await drawPath(word.map(([x, y]) => [x + 100, y]), 800);
  check('holding at the end of handwriting changes nothing', heldWord.length >= 4 && lineDev(heldWord) > 3, `${before.length}/${heldWord.length} pts`);

  await S(() => __inkspace.board.getState().set({ shapeSnap: false }));
  const off = await drawPath(circle.map(([x, y]) => [x, y + 300]), 800);
  check('with "Hold to snap" off nothing snaps', roundness(off) > 0.008, roundness(off).toFixed(4));
  await S(() => __inkspace.board.getState().set({ shapeSnap: true }));

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  const failed = results.filter((x) => !x).length;
  console.log(failed ? `${failed} FAILED` : `ALL ${results.length} PASSED`);
  process.exit(failed ? 1 : 0);
})();
