// Eraser speed + correctness on a busy board: a quick swipe must stay smooth (little work per pen movement)
// and erase exactly what it passes over, in both "Whole strokes" and "Parts" modes.
// Run against `npm run preview`:  node tests/eraser-speed.cjs http://localhost:4173/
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
  await S(() => __inkspace.workspace.getState().create('board', null, 'Eraser speed'));
  await page.waitForSelector('[data-testid="canvas"]');
  let box;

  // 2400 handwriting-like strokes (40 points each) filling the screen: 60 columns × 40 rows
  const fill = () =>
    S(() => {
      const b = __inkspace.board.getState();
      const old = Object.values(b.elements).map((e) => ({ ...e, deleted: true }));
      if (old.length) b.commit(old, { history: false });
      const els = [];
      for (let i = 0; i < 2400; i++) {
        const pts = [];
        for (let k = 0; k < 40; k++) pts.push(k * 0.5, Math.sin(k / 3 + i) * 6, 0.5);
        els.push({ id: 's' + i, boardId: b.boardId, type: 'stroke', kind: 'pen', x: 10 + (i % 60) * 21, y: 10 + Math.floor(i / 60) * 19, rotation: 0, scaleX: 1, scaleY: 1, z: i + 1, updatedAt: 1, points: pts, color: '#111827', size: 2, opacity: 1, pressure: false });
      }
      b.commit(els, { history: false });
      b.set({ showPages: false, toolbarMin: true, eraserSize: 16, eraserTarget: 'all' });
      b.setCamera({ x: 0, y: 0, scale: 1 });
      b.setTool('eraser');
    });

  // a fast horizontal swipe across the middle: 25 pen movements of 40 px each (every move = one frame's worth)
  const swipe = (hitIds) =>
    S(async ([bx, by, hitIds]) => {
      const el = document.querySelector('[data-testid="canvas"]');
      const ev = (type, x, buttons) => new PointerEvent(type, { pointerId: 7, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, clientX: bx + x, clientY: by + 400, button: type === 'pointermove' ? -1 : 0, buttons, pressure: 0.5 });
      el.setPointerCapture = () => {};
      el.releasePointerCapture = () => {};
      const times = [];
      el.dispatchEvent(ev('pointerdown', 140, 1));
      for (let k = 1; k <= 25; k++) {
        const t0 = performance.now();
        el.dispatchEvent(ev('pointermove', 140 + k * 40, 1));
        await Promise.resolve(); // let React apply the change
        await new Promise((r) => setTimeout(r, 0));
        times.push(performance.now() - t0);
        if (k === 13) {
          // halfway (pen at x = 660, still down): ink already passed over is gone from the screen, the rest still shows
          await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
          const st = window.Konva.stages[0];
          const node = (id) => st.findOne('#' + id);
          const els = __inkspace.board.getState().elements;
          const passed = hitIds.filter((id) => els[id] && els[id].x + 20 < 600);
          const ahead = hitIds.filter((id) => els[id] && els[id].x > 720);
          window.__mid = {
            hiddenPassed: passed.filter((id) => !node(id) || !node(id).visible()).length,
            passed: passed.length,
            aheadShown: ahead.filter((id) => node(id)?.visible()).length,
            ahead: ahead.length,
          };
        }
      }
      el.dispatchEvent(ev('pointerup', 1140, 0));
      await new Promise((r) => setTimeout(r, 50));
      times.sort((a, b) => a - b);
      return { median: times[12], worst: times[24], mid: window.__mid };
    }, [box.x, box.y, hitIds]);

  const left = () => S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'stroke' && !e.deleted));
  // The swipe sweeps the eraser (radius 8) along the line y = 400 from x = 140 to x = 1140.
  // A stroke is touched when any of its segments comes within 8 + width/2 of that line.
  const distToPathX = (x, y) => Math.hypot(x < 140 ? 140 - x : x > 1140 ? x - 1140 : 0, y - 400);
  const segDist = (ax, ay, bx, by) => {
    if ((ay - 400) * (by - 400) <= 0 && Math.max(ax, bx) >= 140 && Math.min(ax, bx) <= 1140) {
      const t = ay === by ? 0 : (400 - ay) / (by - ay), x = ax + t * (bx - ax);
      if (x >= 140 && x <= 1140) return 0;
    }
    let m = Math.min(distToPathX(ax, ay), distToPathX(bx, by));
    for (const px of [140, 1140]) {
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (400 - ay) * dy) / l2)) : 0;
      m = Math.min(m, Math.hypot(ax + t * dx - px, ay + t * dy - 400));
    }
    return m;
  };
  const strokeDist = (e) => {
    let m = Infinity;
    for (let i = 0; i + 5 < e.points.length; i += 3) m = Math.min(m, segDist(e.x + e.points[i], e.y + e.points[i + 1], e.x + e.points[i + 3], e.y + e.points[i + 4]));
    return m;
  };
  const expectedHit = async () => (await left()).filter((e) => strokeDist(e) <= 8 + e.size / 2).map((e) => e.id);

  const cdp = await ctx.newCDPSession(page);
  for (const mode of ['stroke', 'point']) {
    await fill();
    await S((m) => __inkspace.board.getState().set({ eraserMode: m }), mode);
    await page.waitForTimeout(500);
    box = await page.locator('[data-testid="canvas"]').boundingBox(); // after the Pages panel is hidden
    const hit = new Set(await expectedHit());
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 }); // a slower tablet/laptop
    const t = await swipe([...hit]);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    const after = await left();
    const label = mode === 'stroke' ? 'Whole strokes' : 'Parts';
    console.log(`  ${label}: per pen movement median ${t.median.toFixed(1)} ms, worst ${t.worst.toFixed(1)} ms (CPU slowed 4×)`);
    check(`${label}: while the pen is still moving, erased ink disappears from the screen and ink ahead is still there`, t.mid.passed > 10 && t.mid.hiddenPassed === t.mid.passed && t.mid.aheadShown === t.mid.ahead && t.mid.ahead > 10, JSON.stringify(t.mid));
    check(`${label}: a quick swipe stays smooth (median under 34 ms per movement on a 4× slower CPU)`, t.median < 34, `${t.median.toFixed(1)} ms`);
    if (mode === 'stroke') {
      const gone = 2400 - after.length;
      const wrong = after.filter((e) => hit.has(e.id)).length;
      check('Whole strokes: erases exactly the strokes the swipe passed over', wrong === 0 && gone === hit.size, `${gone} erased, ${hit.size} expected`);
    } else {
      // no point of the remaining ink lies under the eraser's path, and strokes it never reached are untouched
      const tol = 8 + 2 / 3 - 0.01;
      const inPath = after.filter((e) => {
        for (let i = 0; i < e.points.length; i += 3) if (distToPathX(e.x + e.points[i], e.y + e.points[i + 1]) < tol) return true;
        return false;
      }).length;
      const ids = new Set(after.map((e) => e.id));
      let missing = 0;
      for (let i = 0; i < 2400; i++) if (!hit.has('s' + i) && !ids.has('s' + i)) missing++;
      check('Parts: ink along the path is cut away, everything out of reach kept untouched', inPath === 0 && missing === 0, `${inPath} pieces still in the path; ${missing} out-of-reach strokes changed`);
    }
    // one undo brings it all back
    await S(() => __inkspace.board.getState().undo());
    await page.waitForTimeout(100);
    const restored = (await left()).filter((e) => /^s\d+$/.test(e.id)).length;
    check(`${label}: one undo restores everything`, restored === 2400 && (await left()).length === 2400, `${restored}`);
  }
  check('no page errors', errors.length === 0, errors.join('; '));
  await browser.close();
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})();
