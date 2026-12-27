// Fast ink (low-latency canvas + pen prediction), resize handles on a shape/line just drawn, switching pages
// (buttons, arrow keys, pen button) and the movable / vertical toolbar.
// Run against `npm run preview`:  node tests/tools-pages.cjs http://localhost:4173/
const { chromium } = require('playwright-core');
const URL = process.argv[2] || 'http://localhost:4173/';
const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(ok ? 'PASS' : 'FAIL', name, extra);
};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const S = (fn, arg) => page.evaluate(fn, arg);
  await page.goto(URL);
  await page.waitForFunction(() => window.__inkspace?.workspace.getState().ready, null, { timeout: 30000 });
  await S(() => __inkspace.workspace.getState().create('board', null, 'Tools test'));
  await page.waitForSelector('[data-testid="canvas"]');
  await S(() => {
    const b = __inkspace.board.getState();
    b.set({ showPages: false, toolbarMin: false, shapeSnap: true, toolbarPos: null, toolbarVertical: false });
    b.setStyle('pen', { color: '#111827', size: 4, variant: 'classic', stabilizer: 0 });
    b.setPrefs('pen', { fastInk: true });
    b.setCamera({ x: 0, y: 0, scale: 1 });
  });
  await page.waitForTimeout(300);
  let box = await page.locator('[data-testid="canvas"]').boundingBox();
  const X = (x) => box.x + x, Y = (y) => box.y + y;
  const els = (type) => S((type) => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === type && !e.deleted), type);
  // opaque pixels of the ink canvas inside a board-local rectangle
  const inkAt = (x, y, w, h) =>
    S(([x, y, w, h]) => {
      const c = document.querySelector('[data-testid="ink-canvas"]');
      const d = c.getContext('2d').getImageData(x, y, w, h).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 60) n++;
      return n;
    }, [x, y, w, h]);
  const send = (type, x, y, buttons, extra = {}) =>
    S(([type, x, y, buttons, extra]) => {
      const el = document.querySelector('[data-testid="canvas"]');
      const ev = new PointerEvent(type, { pointerId: 1, pointerType: extra.pointerType || 'mouse', isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y, button: extra.button ?? (type === 'pointermove' ? -1 : 0), buttons, pressure: 0.5 });
      if (extra.pred) Object.defineProperty(ev, 'getPredictedEvents', { value: () => extra.pred.map(([px, py]) => ({ clientX: px, clientY: py })) });
      el.dispatchEvent(ev);
    }, [type, x, y, buttons, extra]);
  const frames = (n = 4) => S((n) => new Promise((r) => { const f = (k) => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }), n);

  // ======================= Fast ink =======================
  check('fast ink canvas is low-latency', await S(() => document.querySelector('[data-testid="ink-canvas"]').getContext('2d').getContextAttributes().desynchronized === true));
  await S(() => __inkspace.board.getState().setTool('pen'));
  await send('pointerdown', X(100), Y(100), 1);
  for (let k = 1; k <= 10; k++) await send('pointermove', X(100 + k * 10), Y(100), 1);
  check('the stroke being written shows on the ink canvas at once', (await inkAt(95, 90, 110, 20)) > 50);
  // the browser predicts the pen will go on to x=240: drawn ahead, but not saved
  await send('pointermove', X(210), Y(100), 1, { pred: [[X(225), Y(100)], [X(240), Y(100)]] });
  check('predicted points are drawn just ahead of the pen', (await inkAt(215, 90, 22, 20)) > 20);
  await send('pointerup', X(210), Y(100), 0);
  await frames(6);
  const s1 = (await els('stroke'))[0];
  const right = s1 ? Math.max(...s1.points.filter((_, i) => i % 3 === 0)) + s1.x : 0;
  check('…but the saved stroke ends where the pen really lifted', !!s1 && right < 212, `ends at ${right}`);
  check('the ink canvas is wiped once the stroke is on the board', (await inkAt(0, 0, 400, 300)) === 0);
  // with Fast ink off it still draws, on an ordinary canvas
  await S(() => __inkspace.board.getState().setPrefs('pen', { fastInk: false }));
  await page.waitForTimeout(100);
  check('Fast ink off: ordinary canvas', await S(() => document.querySelector('[data-testid="ink-canvas"]').getContext('2d').getContextAttributes().desynchronized === false));
  await page.mouse.move(X(100), Y(160));
  await page.mouse.down();
  for (let k = 1; k <= 10; k++) await page.mouse.move(X(100 + k * 10), Y(160));
  await frames(2);
  check('Fast ink off: the stroke still shows while writing', (await inkAt(95, 150, 110, 20)) > 50);
  await page.mouse.up();
  await S(() => __inkspace.board.getState().setPrefs('pen', { fastInk: true }));
  await page.waitForTimeout(100);

  // ======================= Shape handles =======================
  const anchor = (name) =>
    S((name) => {
      const tr = Konva.stages[0].findOne('Transformer');
      const a = tr.findOne('.' + name);
      const r = a.getClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, n: tr.nodes().length };
    }, name);
  await S(() => __inkspace.board.getState().setTool('rect'));
  await page.mouse.move(X(400), Y(300));
  await page.mouse.down();
  await page.mouse.move(X(500), Y(360), { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  let rects = await els('rect');
  let st = await S(() => ({ edit: __inkspace.board.getState().editShape, tool: __inkspace.board.getState().tool }));
  check('a rectangle just drawn gets resize handles (tool stays Rectangle)', rects.length === 1 && st.edit === rects[0].id && st.tool === 'rect');
  let a = await anchor('bottom-right');
  check('…the handles are on the shape', a.n === 1 && Math.abs(a.x - 500) < 8 && Math.abs(a.y - 360) < 8, JSON.stringify(a));
  await page.mouse.move(X(a.x), Y(a.y));
  await page.mouse.down();
  await page.mouse.move(X(a.x + 80), Y(a.y + 40), { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  rects = await els('rect');
  check('dragging a handle resizes it (no new shape drawn)', rects.length === 1 && Math.abs(rects[0].width - 180) < 6 && Math.abs(rects[0].height - 100) < 6, JSON.stringify(rects.map((r) => [r.x, r.y, r.width, r.height])));
  // starting inside the rectangle draws a new one, it doesn't drag the old one
  await page.mouse.move(X(430), Y(320));
  await page.mouse.down();
  await page.mouse.move(X(470), Y(350), { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  rects = await els('rect');
  const first = rects.find((r) => Math.abs(r.width - 180) < 6);
  st = await S(() => __inkspace.board.getState().editShape);
  check('drawing inside it makes a new rectangle and leaves the first one alone', rects.length === 2 && !!first && Math.abs(first.x - 400) < 0.01 && Math.abs(first.y - 300) < 0.01 && st !== first.id, JSON.stringify(rects.map((r) => [r.x, r.y, r.width, r.height])));
  // switching to Select picks up the shape just drawn
  await page.keyboard.press('v');
  st = await S(() => __inkspace.board.getState().selected);
  check('V (Select) selects the shape just drawn, ready to move', st.length === 1 && rects.some((r) => r.id === st[0] && r !== first));
  await page.keyboard.press('Escape');

  // a line: stretched, it keeps its width
  await S(() => {
    __inkspace.board.getState().setTool('line');
    __inkspace.board.getState().setStyle('shape', { size: 3 });
  });
  await page.mouse.move(X(700), Y(500));
  await page.mouse.down();
  await page.mouse.move(X(800), Y(500), { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const end = (i) =>
    S((i) => {
      const h = Konva.stages[0].findOne('.line-end-' + i);
      if (!h) return null;
      const r = h.getClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, i);
  a = await end(1);
  check('a line just drawn shows handles on both ends', !!a && Math.abs(a.x - 800) < 3 && Math.abs(a.y - 500) < 3 && !!(await end(0)), JSON.stringify(a));
  await page.mouse.move(X(a.x), Y(a.y));
  await page.mouse.down();
  await page.mouse.move(X(a.x + 100), Y(a.y + 50), { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  let line = (await els('line'))[0];
  check('dragging an end moves just that end (a flat line can be stretched and tilted)', !!line && Math.abs(line.x - 700) < 1 && Math.abs(line.points[2] - 200) < 2 && Math.abs(line.points[3] - 50) < 2, line && JSON.stringify([line.x, line.y, line.points]));
  await page.keyboard.press('Control+z');
  line = (await els('line'))[0];
  check('one undo puts the line back', !!line && Math.abs(line.points[2] - 100) < 1 && line.points[3] === 0, line && JSON.stringify(line.points));
  await page.keyboard.press('Control+y');
  check('…and keeps its line width (no scaling)', !!line && line.size === 3 && line.scaleX === 1 && line.scaleY === 1);
  await page.keyboard.press('Escape');
  st = await S(() => __inkspace.board.getState().editShape);
  check('Esc hides the handles', st === null);

  // hold-to-snap with the pen: the clean shape gets handles; writing elsewhere carries on normally
  await S(() => __inkspace.board.getState().setTool('pen'));
  await page.mouse.move(X(200), Y(650));
  await page.mouse.down();
  for (let k = 1; k <= 20; k++) await page.mouse.move(X(200 + k * 10), Y(650 + Math.sin(k) * 1.5));
  await page.waitForTimeout(800); // hold still
  await page.mouse.up();
  await page.waitForTimeout(200);
  st = await S(() => ({ edit: __inkspace.board.getState().editShape, n: Konva.stages[0].findOne('Transformer').nodes().length }));
  check('a hand-drawn line snapped by holding gets handles', !!st.edit && st.n === 1, JSON.stringify(st));
  const snapW = await S((id) => __inkspace.board.getState().elements[id], st.edit);
  a = await anchor('middle-right');
  await page.mouse.move(X(a.x), Y(a.y));
  await page.mouse.down();
  await page.mouse.move(X(a.x + 100), Y(a.y), { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const snapped = await S((id) => __inkspace.board.getState().elements[id], st.edit);
  const xs = (e) => e.points.filter((_, i) => i % 3 === 0);
  const len = (e) => Math.max(...xs(e)) - Math.min(...xs(e));
  check('…a flat snapped line stretches longer, same thickness', len(snapped) > len(snapW) + 80 && snapped.size === snapW.size && snapped.scaleX === 1, `${len(snapW)} → ${len(snapped)}, size ${snapW.size} → ${snapped.size}`);
  const before = (await els('stroke')).length;
  await page.mouse.move(X(300), Y(720));
  await page.mouse.down();
  for (let k = 1; k <= 8; k++) await page.mouse.move(X(300 + k * 8), Y(720 + k * 3));
  await page.mouse.up();
  await page.waitForTimeout(200);
  st = await S(() => __inkspace.board.getState().editShape);
  check('…and the next pen stroke just writes (handles go away)', (await els('stroke')).length === before + 1 && st === null);

  // ======================= Pages =======================
  await S(() => __inkspace.board.getState().set({ showPages: true }));
  await page.waitForTimeout(300);
  for (let i = 0; i < 3; i++) {
    await page.click('[data-testid="add-page"]');
    await page.getByRole('button', { name: 'Blank page', exact: true }).click();
    await page.waitForTimeout(300);
  }
  check('with the page list open, its own ‹ › are used (no extra switcher)', (await page.locator('[data-testid="page-flip"]').count()) === 0);
  await S(() => __inkspace.board.getState().set({ showPages: false }));
  await page.waitForTimeout(200);
  box = await page.locator('[data-testid="canvas"]').boundingBox();
  const label = () => page.locator('[data-testid="page-flip-label"]').innerText();
  await page.keyboard.press('Home');
  await page.waitForTimeout(150);
  check('page switcher shows the page on screen', (await label()).replace(/\s/g, '') === '1/3', await label());
  await page.click('[data-testid="page-flip-next"]');
  await page.waitForTimeout(150);
  check('› goes to the next page', (await label()).replace(/\s/g, '') === '2/3', await label());
  await page.mouse.click(box.x + box.width - 60, box.y + box.height / 2); // focus the board (pen tool: a dot)
  await page.keyboard.press('Control+z');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(150);
  check('→ key: next page', (await label()).replace(/\s/g, '') === '3/3', await label());
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(150);
  check('← key: previous page', (await label()).replace(/\s/g, '') === '1/3', await label());
  check('‹ is disabled on the first page', await page.locator('[data-testid="page-flip-prev"]').isDisabled());
  // a pen side button set to "Next page"
  await S(() => __inkspace.board.getState().setPrefs('stylus', { barrel: 'next-page' }));
  await send('pointerdown', X(300), Y(300), 2, { pointerType: 'pen', button: 2 });
  await send('pointerup', X(300), Y(300), 0, { pointerType: 'pen', button: 2 });
  await page.waitForTimeout(150);
  check('pen side button set to "Next page" flips the page', (await label()).replace(/\s/g, '') === '2/3', await label());
  // with something selected, arrows still nudge it
  const sid = await S(() => {
    const s = Object.values(__inkspace.board.getState().elements).find((e) => e.type === 'stroke');
    __inkspace.board.setState({ tool: 'select', selected: [s.id] });
    return s.id;
  });
  const x0 = await S((id) => __inkspace.board.getState().elements[id].x, sid);
  await page.keyboard.press('ArrowRight');
  const x1 = await S((id) => __inkspace.board.getState().elements[id].x, sid);
  check('with a selection, → still nudges it (no page change)', Math.abs(x1 - (x0 + 1)) < 0.01 && (await label()).replace(/\s/g, '') === '2/3', `${x0} → ${x1}, ${await label()}`);
  await page.keyboard.press('Escape');

  // ======================= Toolbar =======================
  box = await page.locator('[data-testid="canvas"]').boundingBox();
  const tb = () => page.locator('[data-testid="toolbar"]').boundingBox();
  let t0 = await tb();
  const grip = await page.locator('[data-testid="toolbar-grip"]').boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 - 150, grip.y + grip.height / 2 + 300, { steps: 8 });
  await page.mouse.up();
  let t1 = await tb();
  check('dragging the grip moves the toolbar', Math.abs(t1.x - (t0.x - 150)) < 25 && Math.abs(t1.y - (t0.y + 300)) < 25, `${JSON.stringify(t0)} → ${JSON.stringify(t1)}`);
  check('…and the position is remembered', await S(() => !!JSON.parse(localStorage.getItem('ink.prefs')).toolbarPos));
  await page.click('[data-testid="toolbar-turn"]');
  await page.waitForTimeout(200);
  t1 = await tb();
  check('stand it up: the toolbar becomes a column', (await page.locator('[data-testid="toolbar"]').getAttribute('data-vertical')) === '1' && t1.height > t1.width, JSON.stringify(t1));
  // drag it far off the bottom-right: it stays on the board
  const g2 = await page.locator('[data-testid="toolbar-grip"]').boundingBox();
  await page.mouse.move(g2.x + g2.width / 2, g2.y + g2.height / 2);
  await page.mouse.down();
  await page.mouse.move(g2.x + 2000, g2.y + 2000, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const dock = await page.locator('[data-testid="toolbar-dock"]').boundingBox();
  check('it can not be dragged off the board', dock.x + dock.width <= box.x + box.width + 1 && dock.y + dock.height <= box.y + box.height + 1, `${JSON.stringify(dock)} in ${JSON.stringify(box)}`);
  // menus still work in the column (they open over the board)
  await page.click('[data-testid="shapes-menu"]');
  await page.locator('[data-testid="tool-ellipse"]').last().click();
  check('shape menu works in the column', (await S(() => __inkspace.board.getState().tool)) === 'ellipse');
  // minimised it stays a column
  await page.click('[data-testid="toolbar-minimise"]');
  const pill = await page.locator('[data-testid="toolbar-min"]').boundingBox();
  check('minimised, it stays a column', pill.height > pill.width, JSON.stringify(pill));
  await page.click('[data-testid="toolbar-expand"]');
  // survives a reload
  await page.reload();
  await page.waitForSelector('[data-testid="toolbar"]');
  check('position and column layout survive a reload', (await page.locator('[data-testid="toolbar"]').getAttribute('data-vertical')) === '1' && !!(await S(() => __inkspace.board.getState().toolbarPos)));
  await page.locator('[data-testid="toolbar-grip"]').dblclick();
  await page.waitForTimeout(200);
  t1 = await tb();
  const box2 = await page.locator('[data-testid="canvas"]').boundingBox();
  check('double-click the grip: back to a row at the top centre', (await page.locator('[data-testid="toolbar"]').getAttribute('data-vertical')) === null && Math.abs(t1.x + t1.width / 2 - (box2.x + box2.width / 2)) < 30 && t1.y < box2.y + 90, JSON.stringify(t1));

  check('no page errors', errors.length === 0, errors.join('; '));
  await browser.close();
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})();
