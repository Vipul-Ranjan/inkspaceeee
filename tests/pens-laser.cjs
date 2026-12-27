// Tests for pen/pencil types, the stabilizer and the laser pointer trail.
// Run against `npm run preview`:  node tests/pens-laser.cjs http://localhost:4173/
const { chromium } = require('playwright-core');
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
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 }, acceptDownloads: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const S = (fn, arg) => page.evaluate(fn, arg);
  await page.goto(URL);
  await page.waitForSelector('[data-testid="canvas"]');
  await page.waitForTimeout(500);
  await S(() => {
    __inkspace.board.getState().set({ showPages: false });
    __inkspace.workspace.getState().setSidebar(false);
  });
  await S(() => __inkspace.workspace.getState().create('board', null, 'Pens test'));
  await page.waitForTimeout(400);
  await S(() => __inkspace.workspace.getState().setBoardBg({ kind: 'plain', paper: '#ffffff' })); // plain paper: easy pixel checks
  const cdp = await ctx.newCDPSession(page);
  const box = await page.locator('[data-testid="canvas"]').boundingBox();
  const pen = (type, x, y, force = 0.5, buttons = 1) =>
    cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'pen', force });
  const strokes = () => S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'stroke'));

  // ---------- pen & pencil types ----------
  const types = [['pen', 'classic'], ['pen', 'ballpoint'], ['pen', 'fineliner'], ['pen', 'fountain'], ['pen', 'brush'], ['pen', 'marker'], ['pen', 'calligraphy'], ['pencil', 'hard'], ['pencil', 'medium'], ['pencil', 'soft']];
  let y = 120;
  for (const [tool, v] of types) {
    await page.click(`[data-testid="tool-${tool}"]`);
    await page.click('[data-testid="ink-type"]');
    await page.click(`[data-testid="ink-${v}"]`);
    const x0 = box.x + 150, y0 = box.y + 120 + y;
    await pen('mousePressed', x0, y0, 0.2);
    for (let i = 1; i <= 30; i++) await pen('mouseMoved', x0 + i * 15, y0 + Math.sin(i / 3) * 15, 0.2 + 0.8 * Math.sin((i / 30) * Math.PI));
    await pen('mouseReleased', x0 + 450, y0, 0, 0);
    y += 55;
  }
  let all = await strokes();
  check('all 10 pen/pencil types draw and are stored with their type', types.every(([t, v], i) => all[i]?.kind === t && all[i]?.variant === v), all.map((s) => s.variant).join(','));
  const op = Object.fromEntries(all.map((s) => [s.variant, s.opacity]));
  check('marker is see-through; pencil hardness changes darkness', op.marker < 1 && op.hard < op.medium && op.medium < op.soft);
  check('every type has recorded points', all.slice(0, 10).every((s) => s.points.length > 30));
  await S(() => __inkspace.board.getState().setTool('select'));
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(OUT, 'pen-types.png') });
  // the screenshot rows must all contain ink
  const rowsInk = await S(async (rows) => {
    const cnv = document.querySelector('[data-testid="canvas"] canvas');
    const g = cnv.getContext('2d');
    const r = window.devicePixelRatio || 1;
    return rows.map((yy) => {
      const d = g.getImageData(150 * r, (yy - 25) * r, 450 * r, 50 * r).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++;
      return n;
    });
  }, types.map((_, i) => 240 + i * 55));
  check('every type is visible on the canvas', rowsInk.every((n) => n > 100), rowsInk.join('/'));

  // ---------- older strokes (no type) keep their look ----------
  await S(() => {
    const st = __inkspace.board.getState();
    st.commit([{ id: 'legacy-stroke', boardId: st.boardId, type: 'stroke', kind: 'pen', x: 900, y: 200, rotation: 0, scaleX: 1, scaleY: 1, z: 99, updatedAt: 0, points: [0, 0, 0.5, 40, 10, 0.5, 80, 0, 0.5], color: '#111827', size: 4, opacity: 1, pressure: false }]);
  });
  const legacy = (await strokes()).find((s) => s.id === 'legacy-stroke');
  check('older strokes without a type are left as they were', !!legacy && legacy.variant === undefined);

  // ---------- export includes the new inks ----------
  await page.click('[data-testid="export-menu"]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByText('Board as PNG').click()]);
  const png = path.join(OUT, 'pens-export.png');
  await dl.saveAs(png);
  check('board PNG export works with all ink types', fs.statSync(png).size > 20000, `${fs.statSync(png).size} bytes`);

  // ---------- stabilizer ----------
  const roughness = (pts) => {
    let r = 0;
    for (let i = 6; i < pts.length; i += 3) r += Math.abs(pts[i + 1] - 2 * pts[i - 2] + pts[i - 5]);
    return r / (pts.length / 3);
  };
  const shakyLine = async (yy) => {
    const x0 = box.x + 150, y0 = box.y + yy;
    await pen('mousePressed', x0, y0);
    for (let i = 1; i <= 60; i++) await pen('mouseMoved', x0 + i * 8, y0 + (i % 2 ? 7 : -7)); // hand tremor
    await pen('mouseReleased', x0 + 480, y0 + 3, 0, 0);
    const s = (await strokes()).pop();
    return { s, end: { x: x0 + 480, y: y0 + 3 } };
  };
  await page.click('[data-testid="tool-pen"]');
  await page.click('[data-testid="ink-type"]');
  await page.click('[data-testid="ink-fineliner"]');
  await page.locator('[data-testid="stabilizer"]').fill('0');
  const raw = await shakyLine(760);
  await page.locator('[data-testid="stabilizer"]').fill('10');
  const smooth = await shakyLine(820);
  const r0 = roughness(raw.s.points), r10 = roughness(smooth.s.points);
  check('stabilizer smooths a shaky hand (wobble greatly reduced)', r10 < r0 * 0.3, `wobble ${r0.toFixed(1)} → ${r10.toFixed(1)}`);
  const cam = await S(() => __inkspace.board.getState().camera);
  const lastX = smooth.s.x + smooth.s.points[smooth.s.points.length - 3], lastY = smooth.s.y + smooth.s.points[smooth.s.points.length - 2];
  const endWX = (smooth.end.x - box.x - cam.x) / cam.scale, endWY = (smooth.end.y - box.y - cam.y) / cam.scale;
  check('stabilized line still ends exactly where the pen was lifted', Math.hypot(lastX - endWX, lastY - endWY) < 1.5, `${Math.hypot(lastX - endWX, lastY - endWY).toFixed(2)} px off`);

  // ---------- laser ----------
  await page.click('[data-testid="tool-laser"]');
  const laserStroke = async (x1, yy, x2) => {
    await page.mouse.move(box.x + x1, box.y + yy);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + x1 + ((x2 - x1) * i) / 10, box.y + yy);
    await page.mouse.up();
  };
  const laserPixels = (x, yy, w) =>
    S(([x, yy, w]) => {
      const cnvs = document.querySelectorAll('[data-testid="canvas"] .konvajs-content canvas');
      const live = cnvs[cnvs.length - 1].getContext('2d');
      const r = window.devicePixelRatio || 1;
      const d = live.getImageData(x * r, (yy - 8) * r, w * r, 16 * r).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 60) n++;
      return n;
    }, [x, yy, w]);
  await page.click('[data-testid="laser-3000"]');
  await laserStroke(700, 300, 1000);
  await page.waitForTimeout(1500);
  const at15 = await laserPixels(700, 300, 300);
  await page.waitForTimeout(2300);
  const at38 = await laserPixels(700, 300, 300);
  check('3-second trail: still visible after 1.5 s, gone after ~4 s', at15 > 50 && at38 === 0, `${at15} → ${at38} pixels`);
  await page.click('[data-testid="laser-0"]');
  await laserStroke(700, 300, 1000);
  await page.waitForTimeout(5000);
  const kept = await laserPixels(700, 300, 300);
  check('"until next stroke": trail still there after 5 s', kept > 50, `${kept} pixels`);
  await laserStroke(700, 360, 1000);
  await page.waitForTimeout(300);
  const old = await laserPixels(700, 300, 300), neu = await laserPixels(700, 360, 300);
  check('"until next stroke": the next stroke replaces the previous one', old === 0 && neu > 50, `old ${old}, new ${neu}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('Esc clears the laser trail', (await laserPixels(700, 360, 300)) === 0);
  await page.click('[data-testid="laser-10000"]');
  await laserStroke(650, 420, 750);
  await laserStroke(950, 420, 1050);
  await page.waitForTimeout(200);
  check('separate laser strokes are not joined by a line', (await laserPixels(780, 420, 140)) === 0 && (await laserPixels(650, 420, 100)) > 20);
  await page.click('button[title="#22c55e"]');
  await laserStroke(700, 480, 900);
  await page.waitForTimeout(200);
  const green = await S(() => {
    const cnvs = document.querySelectorAll('[data-testid="canvas"] .konvajs-content canvas');
    const r = window.devicePixelRatio || 1;
    const d = cnvs[cnvs.length - 1].getContext('2d').getImageData(750 * r, 475 * r, 50 * r, 10 * r).data;
    let g = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 60 && d[i + 1] > d[i] + 40) g++;
    return g;
  });
  check('laser colour can be changed', green > 20, `${green} green pixels`);

  // ---------- settings persist ----------
  await page.reload();
  await page.waitForSelector('[data-testid="canvas"]');
  const prefs = await S(() => ({ pen: __inkspace.board.getState().styles.pen, laser: __inkspace.board.getState().laser }));
  check('pen type, stabilizer and laser settings are remembered after refresh', prefs.pen.variant === 'fineliner' && prefs.pen.stabilizer === 10 && prefs.laser.duration === 10000 && prefs.laser.color === '#22c55e');
  check('no errors', errors.length === 0, errors.slice(0, 2).join(' | '));

  await browser.close();
  const fails = results.filter((r) => !r).length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
