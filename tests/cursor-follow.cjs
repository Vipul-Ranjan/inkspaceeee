// The round cursor drawn on the board (eraser circle, brush circle) must always sit where the pointer is.
// Before the fix it froze at the start of a pen stroke, stayed behind when the board scrolled/zoomed under a
// still pointer, and an eraser circle stayed on screen after switching to the pen.
// Run against `npm run preview`:  node tests/cursor-follow.cjs http://localhost:4173/
const { chromium } = require('playwright-core');
const URL = process.argv[2] || 'http://localhost:4173/';
const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(ok ? 'PASS' : 'FAIL', name, extra);
};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const S = (fn, arg) => page.evaluate(fn, arg);
  await page.goto(URL);
  await page.waitForFunction(() => window.__inkspace?.workspace.getState().ready, null, { timeout: 30000 });
  await S(() => __inkspace.workspace.getState().create('board', null, 'Cursor test'));
  await page.waitForSelector('[data-testid="canvas"]');
  await S(() => {
    const b = __inkspace.board.getState();
    b.set({ showPages: false, toolbarMin: true, shapeSnap: false });
    b.setStyle('pen', { color: '#111827', size: 4, variant: 'classic', stabilizer: 0 });
    b.setPrefs('cursor', { style: 'circle', brushCircle: true });
    b.setCamera({ x: 0, y: 0, scale: 1 });
  });
  await page.waitForTimeout(200);
  const box = await page.locator('[data-testid="canvas"]').boundingBox();
  const X = (x) => box.x + x, Y = (y) => box.y + y;
  // where the drawn cursor is on screen (board-local px), and its radius on screen
  const cur = () =>
    S(() => {
      const c = window.__inkspace.board.getState().camera;
      const live = document.querySelector('[data-testid="canvas"]') && window.__inkspace.live.getState().cursor;
      return live ? { x: live.x * c.scale + c.x, y: live.y * c.scale + c.y, r: live.r * c.scale } : null;
    });
  const near = (p, x, y, tol = 1.5) => !!p && Math.abs(p.x - x) < tol && Math.abs(p.y - y) < tol;
  const has = await S(() => !!window.__inkspace.live);
  if (!has) {
    console.log('FAIL __inkspace.live test hook missing');
    process.exit(1);
  }

  // ---------- pen with the brush circle: it follows the pen while writing ----------
  await S(() => __inkspace.board.getState().setTool('pen'));
  await page.mouse.move(X(200), Y(200));
  check('brush circle shows where the pen hovers', near(await cur(), 200, 200), JSON.stringify(await cur()));
  await page.mouse.down();
  for (let k = 1; k <= 10; k++) await page.mouse.move(X(200 + k * 20), Y(200 + k * 5));
  let p = await cur();
  check('brush circle follows the pen while writing', near(p, 400, 250), JSON.stringify(p));
  await page.mouse.up();
  p = await cur();
  check('…and is still under the pen after lifting', near(p, 400, 250), JSON.stringify(p));

  // ---------- eraser: board scrolls under a still pointer ----------
  await S(() => __inkspace.board.getState().setTool('eraser'));
  await page.mouse.move(X(500), Y(400));
  const r0 = (await cur())?.r;
  check('eraser circle shows where the pointer is', near(await cur(), 500, 400), JSON.stringify(await cur()));
  await page.mouse.wheel(0, 150);
  await page.waitForTimeout(100);
  p = await cur();
  check('eraser circle stays under the pointer when the board scrolls', near(p, 500, 400), JSON.stringify(p));
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -200);
  await page.keyboard.up('Control');
  await page.waitForTimeout(100);
  const cam = await S(() => __inkspace.board.getState().camera);
  p = await cur();
  check('eraser circle stays under the pointer when zooming', cam.scale !== 1 && near(p, 500, 400), `scale ${cam.scale} ${JSON.stringify(p)}`);
  check('…and keeps its size on screen', !!p && Math.abs(p.r - r0) < 0.5, `${r0} → ${p && p.r}`);
  // what you erase is what the circle shows: erase at the still pointer after zooming
  await S(() => {
    const b = __inkspace.board.getState();
    const c = b.camera;
    const wx = (500 - c.x) / c.scale, wy = (400 - c.y) / c.scale;
    b.commit([{ id: 'target', boardId: b.boardId, type: 'stroke', kind: 'pen', x: wx - 2, y: wy, rotation: 0, scaleX: 1, scaleY: 1, z: 999, updatedAt: 1, points: [0, 0, 0.5, 4, 0, 0.5], color: '#111827', size: 2, opacity: 1, pressure: false }], { history: false });
  });
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(100);
  const gone = await S(() => !__inkspace.board.getState().elements.target || __inkspace.board.getState().elements.target.deleted);
  check('the eraser rubs out exactly what is under its circle', gone);

  // ---------- switching tool without moving removes the eraser circle ----------
  await page.mouse.move(X(520), Y(420));
  await page.keyboard.press('p');
  await page.waitForTimeout(100);
  const tool = await S(() => __inkspace.board.getState().tool);
  p = await S(() => window.__inkspace.live.getState().cursor);
  check('switching away from the eraser removes its circle', tool !== 'eraser' && (!p || p.brush === true), `tool ${tool} ${JSON.stringify(p)}`);

  // ---------- pointer leaves the board ----------
  await S(() => __inkspace.board.getState().setTool('eraser'));
  await page.mouse.move(X(600), Y(300));
  await page.mouse.move(2, 2); // off the board (top-left corner is the app chrome)
  await page.waitForTimeout(100);
  check('circle disappears when the pointer leaves the board', !(await S(() => window.__inkspace.live.getState().cursor)));

  check('no page errors', errors.length === 0, errors.join('; '));
  await browser.close();
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})();
