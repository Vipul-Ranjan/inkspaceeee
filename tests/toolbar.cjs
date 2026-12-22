// Toolbar: minimise / expand, eraser "erase only" filter, Clear page (undoable), recent custom colours.
// Run against `npm run dev` or `npm run preview`:  node tests/toolbar.cjs http://localhost:5173/
const { chromium } = require('playwright-core');
const fs = require('fs');
const URL = process.argv[2] || 'http://localhost:4173/';
const OUT = __dirname + '/out';
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(ok ? 'PASS' : 'FAIL', name, extra);
};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const S = (fn, arg) => page.evaluate(fn, arg);
  await page.goto(URL);
  await page.waitForFunction(() => window.__inkspace?.workspace.getState().ready, null, { timeout: 30000 });
  await S(() => __inkspace.board.getState().set({ toolbarMin: false, eraserTarget: 'all', recentColors: [] }));
  await S(() => __inkspace.workspace.getState().create('board', null, 'Toolbar test'));
  await page.waitForSelector('[data-testid="canvas"]');
  await page.waitForTimeout(400);

  // --- minimise / expand ---
  await page.click('[data-testid="tool-pen"]');
  await page.click('[data-testid="toolbar-minimise"]');
  check('minimise hides the full toolbar', (await page.locator('[data-testid="toolbar"]').count()) === 0);
  check('minimised pill is shown', await page.locator('[data-testid="toolbar-min"]').isVisible());
  check('style panel hidden while minimised', (await page.locator('[data-testid="style-panel"]').count()) === 0);
  await page.screenshot({ path: `${OUT}/toolbar-min.png`, clip: { x: 300, y: 40, width: 1000, height: 120 } });
  await page.click('[data-testid="toolbar-expand"]');
  check('expand brings the toolbar back', await page.locator('[data-testid="toolbar"]').isVisible());
  await page.click('[data-testid="tool-select"]');
  await page.locator('[data-testid="canvas"]').click({ position: { x: 5, y: 600 } }); // focus off buttons
  await page.keyboard.press('\\');
  check('\\ minimises', (await page.locator('[data-testid="toolbar-min"]').count()) === 1);
  check('minimised state is remembered', (await S(() => JSON.parse(localStorage.getItem('ink.prefs')).toolbarMin)) === true);
  await page.keyboard.press('\\');
  check('\\ expands again', (await page.locator('[data-testid="toolbar"]').count()) === 1);

  // --- draw a pen stroke and a highlighter stroke crossing each other ---
  const box = await page.locator('[data-testid="canvas"]').boundingBox();
  const draw = async (tool, y) => {
    await page.click(`[data-testid="tool-${tool}"]`);
    await page.mouse.move(box.x + 400, box.y + y);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + 400 + i * 25, box.y + y, { steps: 2 });
    await page.mouse.up();
    await page.waitForTimeout(150);
  };
  await draw('pen', 420);
  await draw('highlighter', 420);
  const kinds = () => S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'stroke').map((e) => e.kind).sort());
  check('drew pen + highlighter', JSON.stringify(await kinds()) === '["highlighter","pen"]', JSON.stringify(await kinds()));

  // --- eraser: highlighter only ---
  await page.click('[data-testid="tool-eraser"]');
  await page.click('[data-testid="eraser-target-highlighter"]');
  await page.screenshot({ path: `${OUT}/toolbar-eraser.png`, clip: { x: 200, y: 40, width: 1240, height: 140 } });
  await page.mouse.move(box.x + 500, box.y + 380);
  await page.mouse.down();
  await page.mouse.move(box.x + 500, box.y + 460, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  check('"Highlighter" eraser keeps the pen stroke', JSON.stringify(await kinds()) === '["pen"]', JSON.stringify(await kinds()));
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);

  // --- Clear board (no pages) with "Ink" filter, then undo ---
  await page.click('[data-testid="eraser-target-ink"]');
  check('without pages only "Clear board" is offered', (await page.locator('[data-testid="eraser-clear"]').count()) === 0);
  await page.click('[data-testid="eraser-clear-board"]');
  check('clear asks for confirmation', (await page.getByText('Remove 1 ink item from the whole board?').count()) === 1);
  await page.click('[data-testid="eraser-clear-confirm"]');
  await page.waitForTimeout(100);
  check('Clear with "Ink" removes only the pen stroke', JSON.stringify(await kinds()) === '["highlighter"]', JSON.stringify(await kinds()));
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  check('Ctrl+Z restores the cleared ink', JSON.stringify(await kinds()) === '["highlighter","pen"]', JSON.stringify(await kinds()));

  // --- with pages: "Clear page" only clears the page in view, "Clear board" clears everything ---
  if (!(await page.locator('[data-testid="pages-pane"]').count())) await page.click('[data-testid="toggle-pages"]');
  for (let i = 0; i < 2; i++) {
    await page.click('[data-testid="add-page"]');
    await page.getByText('Blank page', { exact: true }).click();
    await page.waitForTimeout(200);
  }
  const strokeCount = () => S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'stroke').length);
  // put a copy of the pen stroke in the middle of each page
  await S(() => {
    const b = __inkspace.board.getState();
    const pages = Object.values(b.elements).filter((e) => e.type === 'page');
    const pen = Object.values(b.elements).find((e) => e.type === 'stroke' && e.kind === 'pen');
    // the strokes drawn earlier go off the pages (left of them), one copy goes on each page
    const strokes = Object.values(b.elements).filter((e) => e.type === 'stroke');
    const left = Math.min(...pages.map((p) => p.x)) - 3000;
    b.commit([
      ...strokes.map((e, i) => ({ ...e, x: left, y: i * 200, pageId: undefined })),
      ...pages.map((p, i) => ({ ...pen, id: 'onpage' + i, x: p.x + p.width / 2 - 100, y: p.y + p.height / 2, pageId: undefined })),
    ]);
    const p0 = pages.sort((a, c) => a.y - c.y || a.x - c.x)[0];
    const cnv = document.querySelector('[data-testid="canvas"]');
    b.setCamera({ scale: 0.5, x: cnv.clientWidth / 2 - (p0.x + p0.width / 2) * 0.5, y: cnv.clientHeight / 2 - (p0.y + p0.height / 2) * 0.5 });
  });
  await page.waitForTimeout(200);
  const before = await strokeCount();
  await page.click('[data-testid="tool-eraser"]');
  await page.click('[data-testid="eraser-target-all"]');
  check('with pages both "Clear page" and "Clear board" are offered', (await page.locator('[data-testid="eraser-clear"]').count()) === 1 && (await page.locator('[data-testid="eraser-clear-board"]').count()) === 1);
  await page.click('[data-testid="eraser-clear"]');
  check('"Clear page" confirmation names the page', (await page.getByText('Remove 1 item from this page?').count()) === 1);
  await page.click('[data-testid="eraser-clear-confirm"]');
  await page.waitForTimeout(100);
  check('"Clear page" removes only the stroke on the page in view', (await strokeCount()) === before - 1, `${before} → ${await strokeCount()}`);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  await page.click('[data-testid="eraser-clear-board"]');
  check('"Clear board" confirmation counts everything', (await page.getByText(`Remove ${before} items from the whole board?`).count()) === 1);
  await page.click('[data-testid="eraser-clear-confirm"]');
  await page.waitForTimeout(100);
  check('"Clear board" removes every stroke on every page and off-page', (await strokeCount()) === 0, `${before} → ${await strokeCount()}`);
  check('pages themselves are kept', (await S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'page').length)) >= 2);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  check('Ctrl+Z brings the whole board back', (await strokeCount()) === before);

  // --- recent custom colours ---
  await page.click('[data-testid="tool-pen"]');
  await page.locator('[data-testid="style-panel"] input[type="color"]').fill('#12ab34');
  await page.waitForTimeout(900);
  check('custom colour appears in recent colours', (await page.locator('[data-testid="recent-colors"] button[title^="#12ab34"]').count()) === 1);
  await S(() => __inkspace.board.getState().setStyle('pen', { color: '#111827' }));
  await page.locator('[data-testid="recent-colors"] button').first().click();
  check('clicking a recent colour selects it', (await S(() => __inkspace.board.getState().styles.pen.color)) === '#12ab34');
  await page.screenshot({ path: `${OUT}/toolbar-recent.png`, clip: { x: 200, y: 40, width: 1240, height: 140 } });

  await browser.close();
  const failed = results.filter((x) => !x).length;
  console.log(failed ? `${failed} FAILED` : `ALL ${results.length} PASSED`);
  process.exit(failed ? 1 : 0);
})();
