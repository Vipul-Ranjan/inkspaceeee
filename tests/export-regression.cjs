// Regression test: "Export PDF" must keep every page's original content.
// Bug: pages of a password-protected PDF (opens without a password, "owner password" only) exported blank.
// Run against `npm run preview`:  node tests/export-regression.cjs http://localhost:4173/
const { chromium } = require('playwright-core');
const { execFileSync } = require('child_process');
const fs = require('fs');
const URL = process.argv[2] || 'http://localhost:4173/';
const OUT = __dirname + '/out';
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(ok ? 'PASS' : 'FAIL', name, extra);
};

/** Render one exported page and count text-like dark pixels and red ink pixels. */
function pageStats(pdf, n) {
  const base = `${OUT}/page-${Date.now()}-${n}`;
  execFileSync('pdftoppm', ['-r', '40', '-f', String(n), '-l', String(n), '-png', pdf, base]);
  const file = fs.readdirSync(OUT).map((f) => `${OUT}/${f}`).find((f) => f.startsWith(base));
  const out = execFileSync('py', ['-c', `
from PIL import Image
im = Image.open(${JSON.stringify(file)}).convert('RGB')
dark = red = 0
for r, g, b in im.get_flattened_data() if hasattr(im, 'get_flattened_data') else im.getdata():
    if r < 110 and g < 110 and b < 110: dark += 1
    if r > 180 and g < 120 and b < 120: red += 1
print(dark, red)`]).toString().trim().split(' ').map(Number);
  fs.unlinkSync(file);
  return { dark: out[0], red: out[1] };
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const S = (fn, arg) => page.evaluate(fn, arg);
  await page.goto(URL);
  await page.waitForSelector('[data-testid="canvas"]');
  await page.waitForTimeout(500);

  for (const fixture of ['plain8', 'protected8', 'protected8-compressed']) {
    await S((n) => __inkspace.workspace.getState().create('board', null, n), 'Export test ' + fixture);
    await page.waitForTimeout(400);
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-testid="import-pdf"]')]);
    await fc.setFiles(`${__dirname}/fixtures/${fixture}.pdf`);
    await page.waitForFunction(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'pdfpage').length === 8, null, { timeout: 20000 });
    const pages = () => S(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'page' || e.type === 'pdfpage').sort((a, b) => a.y - b.y));
    // add a blank notebook page after page 4
    await page.locator('[data-testid="page-item"]').nth(3).hover();
    await page.locator('[data-testid="page-item"]').nth(3).locator('[data-testid="page-menu"]').click();
    await page.getByText('Add blank page after', { exact: true }).click();
    await page.waitForTimeout(400);
    // red handwriting on PDF page 2 and on the blank page (now 5th)
    const P = await pages();
    for (const target of [P[1], P[4]]) {
      await S((p) => __inkspace.board.getState().setCamera({ scale: 0.8, x: 560 - (p.x + p.width / 2) * 0.8, y: 160 - p.y * 0.8 }), target);
      await S(() => __inkspace.board.getState().setStyle('pen', { color: '#ef4444', size: 8 }));
      await page.click('[data-testid="tool-pen"]');
      const b = await page.locator('[data-testid="canvas"]').boundingBox();
      const cam = await S(() => __inkspace.board.getState().camera);
      const sx = b.x + cam.x + (target.x + 150) * cam.scale, sy = b.y + cam.y + (target.y + 450) * cam.scale;
      await page.mouse.move(sx, sy);
      await page.mouse.down();
      for (let i = 1; i <= 20; i++) await page.mouse.move(sx + i * 14, sy + Math.sin(i / 2) * 30);
      await page.mouse.up();
    }
    await page.waitForTimeout(600);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Export PDF/ }).click()]);
    const pdf = `${OUT}/export-${fixture}.pdf`;
    await dl.saveAs(pdf);
    const n = +/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [pdf]).toString())[1];
    check(`${fixture}: exported 9 pages (8 PDF + 1 blank)`, n === 9, `${n} pages`);
    // export order: pdf1 pdf2 pdf3 pdf4 blank pdf5 … pdf8
    const pdfPages = [1, 2, 3, 4, 6, 7, 8, 9];
    const stats = pdfPages.map((k) => ({ k, ...pageStats(pdf, k) }));
    const emptyOnes = stats.filter((s) => s.dark < 40).map((s) => s.k);
    check(`${fixture}: every PDF page keeps its original content`, emptyOnes.length === 0, emptyOnes.length ? `blank export pages: ${emptyOnes.join(', ')}` : stats.map((s) => s.dark).join('/'));
    const annotated = stats.find((s) => s.k === 2);
    check(`${fixture}: annotated page has original content AND handwriting`, annotated.dark >= 40 && annotated.red > 20, `dark ${annotated.dark}, red ink ${annotated.red}`);
    const unannotated = stats.filter((s) => s.k !== 2);
    check(`${fixture}: pages without ink have no stray ink`, unannotated.every((s) => s.red === 0));
    const blank = pageStats(pdf, 5);
    check(`${fixture}: blank notebook page exports with its handwriting`, blank.red > 20, `red ink ${blank.red}`);
    // the original file must be untouched
    const [dlo] = await Promise.all([page.waitForEvent('download'), page.getByText(new RegExp(`Original “${fixture.slice(0, 18)}`)).click()]);
    await dlo.saveAs(`${OUT}/original-${fixture}.pdf`);
    check(`${fixture}: original PDF unchanged (byte-identical)`, Buffer.compare(fs.readFileSync(`${OUT}/original-${fixture}.pdf`), fs.readFileSync(`${__dirname}/fixtures/${fixture}.pdf`)) === 0);
  }
  await browser.close();
  const fails = results.filter((r) => !r).length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
