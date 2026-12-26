// A lost "pen lifted" event (window loses focus, event never arrives, …) must not leave the stroke open:
// before the fix the next touch was ignored and movement continued the OLD stroke from where it ended
// (ink "jumping" elsewhere), and the eraser wiped a straight line from the old spot to the new one.
// Run against `npm run preview`:  node tests/stuck-stroke.cjs http://localhost:4173/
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
  await S(() => __inkspace.workspace.getState().create('board', null, 'Stuck stroke test'));
  await page.waitForSelector('[data-testid="canvas"]');
  await S(() => {
    const b = __inkspace.board.getState();
    b.set({ showPages: false, toolbarMin: true, shapeSnap: false });
    b.setStyle('pen', { color: '#111827', size: 4, variant: 'classic', stabilizer: 0 });
    b.setCamera({ x: 0, y: 0, scale: 1 });
  });
  const box = await page.locator('[data-testid="canvas"]').boundingBox();
  const X = (x) => box.x + x, Y = (y) => box.y + y;
  // a pointer event sent straight to the board (pointerId 1 = the mouse), so we can leave out the "lifted" event
  const send = (type, x, y, buttons) =>
    S(([type, x, y, buttons]) => {
      const el = document.querySelector('[data-testid="canvas"]');
      el.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, buttons }));
    }, [type, x, y, buttons]);
  const strokes = () => S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'stroke' && !e.deleted));
  const bbox = (s) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < s.points.length; i += 3) {
      x0 = Math.min(x0, s.x + s.points[i]); x1 = Math.max(x1, s.x + s.points[i]);
      y0 = Math.min(y0, s.y + s.points[i + 1]); y1 = Math.max(y1, s.y + s.points[i + 1]);
    }
    return { x0, x1, y0, y1 };
  };

  // ---------- pen: lift is lost, then the window loses focus ----------
  await S(() => __inkspace.board.getState().setTool('pen'));
  await send('pointerdown', X(100), Y(100), 1);
  for (let k = 1; k <= 5; k++) await send('pointermove', X(100 + k * 10), Y(100), 1);
  // (no pointerup) → the app switches away / a notification takes focus
  await S(() => window.dispatchEvent(new Event('blur')));
  await page.waitForTimeout(100);
  let st = await strokes();
  check('pen: stroke is finished and kept when the window loses focus mid-stroke', st.length === 1, `${st.length} stroke(s)`);

  // ---------- pen: lift is lost, then the pen/mouse moves with nothing pressed ----------
  await send('pointerdown', X(100), Y(200), 1);
  for (let k = 1; k <= 5; k++) await send('pointermove', X(100 + k * 10), Y(200), 1);
  // (no pointerup) mouse moves on, buttons released
  for (let k = 1; k <= 5; k++) await send('pointermove', X(400 + k * 10), Y(500), 0);
  await page.waitForTimeout(100);
  st = await strokes();
  const second = st.find((s) => Math.abs(s.y - 200) < 5);
  check('pen: moving with nothing pressed does not keep drawing', !!second && bbox(second).x1 < 200 && bbox(second).y1 < 220, second ? JSON.stringify(bbox(second)) : 'no stroke');

  // ---------- pen: lift is lost, then a new touch somewhere else ----------
  await send('pointerdown', X(100), Y(300), 1);
  for (let k = 1; k <= 5; k++) await send('pointermove', X(100 + k * 10), Y(300), 1);
  // (no pointerup) → new stroke at (600, 600)
  await send('pointerdown', X(600), Y(600), 1);
  for (let k = 1; k <= 5; k++) await send('pointermove', X(600 + k * 10), Y(600), 1);
  await send('pointerup', X(650), Y(600), 0);
  await page.waitForTimeout(100);
  st = await strokes();
  const third = st.find((s) => Math.abs(s.y - 300) < 5);
  const fourth = st.find((s) => Math.abs(s.y - 600) < 5);
  check('pen: a new touch starts a NEW stroke where you touch (old one ends where it was)', !!third && !!fourth && bbox(third).y1 < 320 && bbox(fourth).x0 >= 595 && bbox(fourth).y0 > 590, `old ${third && JSON.stringify(bbox(third))} new ${fourth && JSON.stringify(bbox(fourth))}`);

  // ---------- eraser: lift is lost, then a new touch far away must not wipe the line between ----------
  // a row of short strokes between (200,700) and (1000,700)
  await S(() => {
    const b = __inkspace.board.getState();
    const els = [];
    for (let i = 0; i < 9; i++) els.push({ id: 'row' + i, boardId: b.boardId, type: 'stroke', kind: 'pen', x: 200 + i * 100, y: 690, rotation: 0, scaleX: 1, scaleY: 1, z: 100 + i, updatedAt: 1, points: [0, 0, 0.5, 0, 20, 0.5], color: '#111827', size: 4, opacity: 1, pressure: false });
    b.commit(els, { history: false });
    b.setTool('eraser');
  });
  await send('pointerdown', X(150), Y(700), 1);
  await send('pointermove', X(155), Y(700), 1);
  // (no pointerup) → new eraser touch on the far right
  await send('pointerdown', X(1100), Y(700), 1);
  await send('pointermove', X(1105), Y(700), 1);
  await send('pointerup', X(1105), Y(700), 0);
  await page.waitForTimeout(150);
  const row = (await strokes()).filter((s) => s.id.startsWith('row')).length;
  check('eraser: a new touch elsewhere does not wipe everything in between', row === 9, `${row}/9 strokes left`);

  // ---------- normal writing still works (real mouse) ----------
  await S(() => __inkspace.board.getState().setTool('pen'));
  const before = (await strokes()).length;
  await page.mouse.move(X(700), Y(150));
  await page.mouse.down();
  for (let k = 1; k <= 10; k++) await page.mouse.move(X(700 + k * 8), Y(150 + k * 2));
  await page.mouse.up();
  await page.waitForTimeout(100);
  const last = (await strokes()).find((s) => Math.abs(s.x - 700) < 3 && Math.abs(s.y - 150) < 3);
  check('normal pen stroke lands exactly where drawn', (await strokes()).length === before + 1 && !!last && Math.abs(bbox(last).x1 - 780) < 3, last && JSON.stringify(bbox(last)));

  // ---------- no scrolling the board in the middle of a stroke ----------
  const cam0 = await S(() => __inkspace.board.getState().camera);
  await page.mouse.move(X(300), Y(450));
  await page.mouse.down();
  await page.mouse.move(X(320), Y(450));
  await page.mouse.wheel(0, 200);
  await page.mouse.move(X(340), Y(450));
  await page.mouse.up();
  const cam1 = await S(() => __inkspace.board.getState().camera);
  check('the board does not scroll away in the middle of a stroke', cam0.x === cam1.x && cam0.y === cam1.y, `${JSON.stringify(cam0)} → ${JSON.stringify(cam1)}`);
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(100);
  const cam2 = await S(() => __inkspace.board.getState().camera);
  check('…and scrolls normally when not drawing', cam2.y !== cam1.y);

  check('no page errors', errors.length === 0, errors.join('; '));
  await browser.close();
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})();
