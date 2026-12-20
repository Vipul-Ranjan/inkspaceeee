// Tests for arranging pages side by side ("horizontal") vs top to bottom.
// Run against `npm run preview`:  node tests/pages-horizontal.cjs http://localhost:4173/
const { chromium } = require('playwright-core');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const URL = process.argv[2] || 'http://localhost:4173/';
const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(ok ? 'PASS' : 'FAIL', name, extra);
};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : 'chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const S = (fn, arg) => page.evaluate(fn, arg);
  await page.goto(URL);
  await page.waitForSelector('[data-testid="canvas"]');
  await page.waitForTimeout(500);
  await S(() => __inkspace.workspace.getState().create('board', null, 'Row test'));
  await page.waitForTimeout(400);

  const pages = () => S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'page' || e.type === 'pdfpage'));
  const ink = () => S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'stroke'));
  const byX = (ps) => [...ps].sort((a, b) => a.x - b.x);
  const byY = (ps) => [...ps].sort((a, b) => a.y - b.y);
  const inside = (s, p) => s.x >= p.x && s.x <= p.x + p.width && s.y >= p.y && s.y <= p.y + p.height;
  const addMenu = async (label) => {
    await page.click('[data-testid="add-page"]');
    const tid = { 'Side by side': 'layout-horizontal', 'Top to bottom': 'layout-vertical' }[label];
    if (tid) await page.click(`[data-testid="${tid}"]`);
    else await page.getByRole('button', { name: label, exact: true }).click();
    await page.waitForTimeout(400);
  };
  const itemMenu = async (i, label) => {
    await page.locator('[data-testid="page-item"]').nth(i).hover();
    await page.locator('[data-testid="page-item"]').nth(i).locator('[data-testid="page-menu"]').click();
    await page.getByText(label, { exact: true }).click();
    await page.waitForTimeout(400);
  };
  const drawOn = async (p, color) => {
    await S((p) => __inkspace.board.getState().setCamera({ scale: 0.6, x: 500 - (p.x + p.width / 2) * 0.6, y: 120 - p.y * 0.6 }), p);
    await S((c) => __inkspace.board.getState().setStyle('pen', { color: c }), color);
    await page.click('[data-testid="tool-pen"]');
    const b = await page.locator('[data-testid="canvas"]').boundingBox();
    const cam = await S(() => __inkspace.board.getState().camera);
    const sx = b.x + cam.x + (p.x + 200) * cam.scale, sy = b.y + cam.y + (p.y + 400) * cam.scale;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(sx + i * 10, sy + Math.sin(i) * 6);
    await page.mouse.up();
    await page.waitForTimeout(300);
  };

  // three pages top to bottom, ink on page 2
  await page.getByText('Add a page').click();
  await page.waitForTimeout(300);
  await addMenu('Blank page');
  await addMenu('Blank page');
  let P = byY(await pages());
  check('starts top to bottom (default)', P.length === 3 && P[1].y > P[0].y && P[0].x === P[1].x);
  await drawOn(P[1], '#ef4444');
  const page2 = P[1].id;

  // switch to side by side
  await addMenu('Side by side');
  P = byX(await pages());
  let I = await ink();
  check('side by side: pages in one row, tops aligned, left to right', P.length === 3 && P.every((p) => p.y === P[0].y) && P[1].x > P[0].x + P[0].width && P[2].x > P[1].x + P[1].width);
  check('side by side: page order kept and ink stays on page 2', P[1].id === page2 && I.every((s) => inside(s, P[1])));
  check('setting stored on the board (syncs to other devices)', (await S(() => __inkspace.workspace.getState().nodes[__inkspace.workspace.getState().currentBoardId].pageLayout)) === 'horizontal');

  // add a page after page 1 → goes to its right; others shift right
  await itemMenu(0, 'Add blank page after');
  P = byX(await pages());
  I = await ink();
  check('add page after page 1 inserts it to the right of page 1', P.length === 4 && P[0].y === P[1].y && P[2].id === page2 && I.every((s) => inside(s, P[2])));
  // landscape page in a row
  await addMenu('Blank page (landscape)');
  P = byX(await pages());
  check('landscape pages fit in the row', P.length === 5 && P.every((p) => p.y === P[0].y) && P.some((p) => p.width > p.height));

  // reorder & delete in the row
  // reorder & delete in the row (pane order = left-to-right order)
  const before = byX(await pages()).map((p) => p.id);
  const k = before.indexOf(page2);
  await itemMenu(k, 'Move up');
  P = byX(await pages());
  I = await ink();
  const expect = [...before];
  [expect[k - 1], expect[k]] = [expect[k], expect[k - 1]];
  check('reorder in the row: order swaps and ink moves with its page', P.map((p) => p.id).join() === expect.join() && I.every((s) => inside(s, P[k - 1])));
  const firstId = P[0].id;
  await itemMenu(0, 'Delete page…');
  await page.click('[data-testid="confirm-delete-page"]');
  await page.waitForTimeout(400);
  P = byX(await pages());
  check('delete in the row closes the gap', P.length === 4 && !P.some((p) => p.id === firstId) && P.every((p, i) => i === 0 || Math.abs(p.x - (P[i - 1].x + P[i - 1].width) - 48) < 1));
  const rowOrder = P.map((p) => (p.width > p.height ? 'L' : 'P')).join(' ');
  const p2now = P.findIndex((p) => p.id === page2);

  // page navigation and pane follow the row order
  await page.keyboard.press('End');
  await page.waitForTimeout(200);
  check('page navigation works side by side', (await page.textContent('[data-testid="page-indicator"]')).replace(/\s/g, '') === '4/4');

  // export follows the row order
  await page.click('[data-testid="export-menu"]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByText(/Pages as PDF/).click()]);
  const pdf = path.join(OUT, 'side-by-side.pdf');
  await dl.saveAs(pdf);
  const info = execFileSync('pdfinfo', ['-f', '1', '-l', '4', pdf]).toString();
  const sizes = [...info.matchAll(/Page\s+\d+ size:\s+([\d.]+) x ([\d.]+)/g)].map((m) => +m[1] > +m[2] ? 'L' : 'P');
  check('export: 4 pages in row order', sizes.join(' ') === rowOrder, sizes.join(' ') + ' vs ' + rowOrder);

  // survives refresh
  await page.reload();
  await page.waitForSelector('[data-testid="canvas"]');
  await page.waitForTimeout(800);
  P = byX(await pages());
  check('after refresh: still side by side with ink in place', P.length === 4 && P.every((p) => p.y === P[0].y) && (await ink()).every((s) => inside(s, P[p2now])));
  await page.screenshot({ path: path.join(OUT, 'side-by-side.png') });

  // back to top to bottom
  await addMenu('Top to bottom');
  P = byY(await pages());
  check('switch back to top to bottom', P.every((p, i) => i === 0 || p.y > P[i - 1].y + P[i - 1].height) && P[p2now].id === page2 && (await ink()).every((s) => inside(s, P[p2now])));
  // other boards untouched
  check('other boards keep their own arrangement', (await S(() => Object.values(__inkspace.workspace.getState().nodes).filter((n) => n.pageLayout === 'horizontal').length)) === 0);
  check('no errors', errors.length === 0, errors.slice(0, 2).join(' | '));

  await browser.close();
  const fails = results.filter((r) => !r).length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
