// Renders the app icons in public/ from public/icon.svg (run after changing the logo):
//   node scripts/generate-icons.cjs
// Needs Chrome; set CHROME_PATH if it isn't in the default location.
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const PUBLIC = path.join(__dirname, '..', 'public');
const svg = fs.readFileSync(path.join(PUBLIC, 'icon.svg'), 'utf8');
const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const bg = (inner.match(/<rect[^>]*fill="([^"]+)"/) || [, '#4f46e5'])[1];
const art = inner.replace(/<rect[^>]*\/>/, ''); // the logo without its rounded background

/** Full-bleed square (no transparent corners), logo scaled into the centre. */
const fullBleed = (logoScale) => {
  const t = (512 * (1 - logoScale)) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${bg}"/><g transform="translate(${t} ${t}) scale(${logoScale})">${art}</g></svg>`;
};

const OUTPUTS = [
  // "any" icons: the logo as designed (rounded square), used by desktop taskbars and browsers
  { file: 'icon-192.png', size: 192, svg },
  { file: 'icon-512.png', size: 512, svg },
  // maskable: Android crops it to a circle/squircle, so the logo must sit inside the central 80% safe zone
  { file: 'icon-maskable-512.png', size: 512, svg: fullBleed(0.72) },
  // iOS home screen: must be opaque (transparent corners turn black); iOS rounds the corners itself
  { file: 'apple-touch-icon.png', size: 180, svg: fullBleed(0.86) },
];

const CHROME =
  process.env.CHROME_PATH ||
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
  ].find((p) => fs.existsSync(p));

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const page = await browser.newPage();
  for (const o of OUTPUTS) {
    await page.setViewportSize({ width: o.size, height: o.size });
    const sized = o.svg.replace('<svg ', `<svg width="${o.size}" height="${o.size}" `);
    await page.setContent(`<html><body style="margin:0;background:transparent">${sized}</body></html>`);
    await page.screenshot({ path: path.join(PUBLIC, o.file), omitBackground: true, clip: { x: 0, y: 0, width: o.size, height: o.size } });
    console.log('wrote public/' + o.file);
  }
  await browser.close();
})();
