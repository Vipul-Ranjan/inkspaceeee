// Installing as an app: manifest + icons are valid and not blank, iPhone tags are present, and the
// "Install app…" menu shows the right steps per platform.
// Run against `npm run preview`:  node tests/install.cjs http://localhost:4173/
const { chromium, devices } = require('playwright-core');
const URL = process.argv[2] || 'http://localhost:4173/';
const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(ok ? 'PASS' : 'FAIL', name, extra);
};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });

  // --- manifest and icons (Android phone) ---
  const ctx = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'allow' });
  const page = await ctx.newPage();
  await page.goto(URL);
  await page.waitForFunction(() => window.__inkspace?.workspace.getState().ready, null, { timeout: 30000 });
  const cdp = await ctx.newCDPSession(page);
  const man = await cdp.send('Page.getAppManifest');
  check('manifest has no errors', man.errors.length === 0, JSON.stringify(man.errors));
  const manifest = JSON.parse(man.data);
  check('manifest has an id', !!manifest.id);
  check('manifest has a maskable icon', manifest.icons.some((i) => i.purpose === 'maskable' && i.sizes === '512x512'));
  const installErrs = (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito');
  check('Chrome reports no installability problems', installErrs.length === 0, JSON.stringify(installErrs));

  /** Share of pixels that are the brand colour, and of near-white pixels. */
  const iconStats = (src) =>
    page.evaluate(async (src) => {
      const img = new Image();
      img.src = new URL(src, document.baseURI).href;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let brand = 0, white = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 200) continue;
        if (Math.abs(d[i] - 0x4f) < 24 && Math.abs(d[i + 1] - 0x46) < 24 && Math.abs(d[i + 2] - 0xe5) < 24) brand++;
        else if (d[i] > 235 && d[i + 1] > 235 && d[i + 2] > 235) white++;
      }
      const n = d.length / 4;
      return { w: c.width, brand: brand / n, white: white / n };
    }, src);
  for (const icon of manifest.icons.filter((i) => i.type === 'image/png')) {
    const s = await iconStats(icon.src);
    check(`icon ${icon.src} (${icon.purpose}) shows the logo, not a blank tile`, s.brand > 0.5 && s.white > 0.03 && s.white < 0.3, `brand ${(s.brand * 100).toFixed(0)}%, white ${(s.white * 100).toFixed(0)}%`);
  }
  const apple = await page.evaluate(() => document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href'));
  check('page links an apple-touch-icon', !!apple);
  if (apple) {
    const s = await iconStats(apple);
    check('apple-touch-icon is 180 px and shows the logo', s.w === 180 && s.brand > 0.5 && s.white > 0.03, `${s.w}px, brand ${(s.brand * 100).toFixed(0)}%`);
  }
  check('iPhone web-app meta tags present', await page.evaluate(() => !!document.querySelector('meta[name="apple-mobile-web-app-capable"]') && !!document.querySelector('meta[name="apple-mobile-web-app-title"]')));
  await ctx.close();

  // --- "Install app…" instructions per platform ---
  for (const [name, device, expect] of [
    ['iPhone', devices['iPhone 14'], /Add to Home Screen/],
    ['Android', devices['Pixel 7'], /Install app/],
  ]) {
    const c = await browser.newContext({ ...device, serviceWorkers: 'block' });
    const p = await c.newPage();
    await p.goto(URL);
    await p.waitForFunction(() => window.__inkspace?.workspace.getState().ready, null, { timeout: 30000 });
    await p.evaluate(() => __inkspace.workspace.getState().nodes && Object.keys(__inkspace.workspace.getState().nodes).length === 0 && __inkspace.workspace.getState().create('board', null, 'Install test'));
    await p.waitForTimeout(500);
    await p.click('[data-testid="more-menu"]');
    await p.click('[data-testid="menu-install"]');
    const steps = await p.locator('[data-testid="install-steps"]').innerText().catch(() => '');
    check(`${name}: "Install app…" shows ${expect}`, expect.test(steps), steps.split('\n')[0]);
    await c.close();
  }

  await browser.close();
  const failed = results.filter((x) => !x).length;
  console.log(failed ? `${failed} FAILED` : `ALL ${results.length} PASSED`);
  process.exit(failed ? 1 : 0);
})();
