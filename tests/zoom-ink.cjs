// Writing while zoomed: the pen keeps its on-screen width, and a stroke shows up / follows the pen as quickly at 4x as at 1x.
// Run against `npm run preview`:  node tests/zoom-ink.cjs http://localhost:4173/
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
  await S(() => __inkspace.workspace.getState().create('board', null, 'Zoom ink test'));
  await page.waitForSelector('[data-testid="canvas"]');
  await S(() => {
    const b = __inkspace.board.getState();
    b.set({ showPages: false, toolbarMin: true });
    b.setStyle('pen', { color: '#111827', size: 4, variant: 'classic', stabilizer: 0 });
  });
  await page.click('[data-testid="tool-pen"]').catch(() => S(() => __inkspace.board.getState().setTool('pen')));
  await S(() => __inkspace.board.getState().setTool('pen'));
  const box = await page.locator('[data-testid="canvas"]').boundingBox();

  /** Opaque pixels on the elements canvas (0) or the canvas the stroke being written is drawn on ('ink'). */
  const inkPixels = (layer) =>
    S((layer) => {
      const c = layer === 'ink' ? document.querySelector('[data-testid="ink-canvas"]') : document.querySelectorAll('[data-testid="canvas"] .konvajs-content canvas')[layer];
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 128) n++;
      return n;
    }, layer);

  const results2 = {};
  for (const scale of [1, 4]) {
    await S((sc) => __inkspace.board.getState().setCamera({ scale: sc, x: 0, y: 0 }), scale);
    await S(() => __inkspace.board.getState().commit(Object.values(__inkspace.board.getState().elements).map((e) => ({ ...e, deleted: true }))));
    await page.waitForTimeout(200);

    // the stroke must appear within a few pixels of pen movement
    const y = box.y + 300;
    await page.mouse.move(box.x + 300, y);
    await page.mouse.down();
    await page.mouse.move(box.x + 304, y);
    await page.mouse.move(box.x + 308, y);
    await page.waitForTimeout(50);
    const early = await inkPixels('ink');
    // finish a 400 px line
    for (let i = 1; i <= 40; i++) await page.mouse.move(box.x + 308 + i * 10, y);
    await page.mouse.up();
    await page.waitForTimeout(300);
    const st = await S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'stroke').map((e) => e.size));
    const px = await inkPixels(0);
    results2[scale] = { early, size: st[0], width: px / 400 };
  }
  console.log(JSON.stringify(results2));
  check('stroke at 1x is stored at the chosen width', results2[1].size === 4, `size ${results2[1].size}`);
  check('stroke at 4x is stored at a quarter of it', results2[4].size === 1, `size ${results2[4].size}`);
  const ratio = results2[4].width / results2[1].width;
  check('on-screen width is the same at 1x and 4x', ratio > 0.85 && ratio < 1.15, `${results2[1].width.toFixed(2)} px vs ${results2[4].width.toFixed(2)} px`);
  check('stroke shows up after 8 px of movement at 1x', results2[1].early > 0, `${results2[1].early} px`);
  check('stroke shows up after 8 px of movement at 4x', results2[4].early > 0, `${results2[4].early} px`);

  // highlighter keeps its page width (it has to cover a line of text at any zoom)
  await S(() => __inkspace.board.getState().setTool('highlighter'));
  await page.mouse.move(box.x + 300, box.y + 500);
  await page.mouse.down();
  await page.mouse.move(box.x + 500, box.y + 500, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const hl = await S(() => Object.values(__inkspace.board.getState().elements).find((e) => e.type === 'stroke' && e.kind === 'highlighter')?.size);
  const hlStyle = await S(() => __inkspace.board.getState().styles.highlighter.size);
  check('highlighter at 4x keeps its page width', hl === hlStyle, `size ${hl} (style ${hlStyle})`);
  check('no page errors', errors.length === 0, errors.join(' | '));

  await browser.close();
  const failed = results.filter((x) => !x).length;
  console.log(failed ? `${failed} FAILED` : `ALL ${results.length} PASSED`);
  process.exit(failed ? 1 : 0);
})();
