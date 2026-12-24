// Google Drive access key: kept until it expires (survives reload / reopening the app), refreshed from the
// "Save to Drive" click itself when missing, and an expired-mid-way key offers a one-click reconnect.
// Usage: npm run build:fake, then  node tests/drive-token.cjs dist-fake
const { chromium } = require('playwright-core');
const { spawn, execFileSync } = require('child_process');
const path = require('path');
const DIST = process.argv[2] || 'dist-fake';
const PORT = 4196;
const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(ok ? 'PASS' : 'FAIL', name, extra);
};
const root = path.resolve(__dirname, '..');
let server;
const serve = () =>
  new Promise((res, rej) => {
    server = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--outDir', path.resolve(root, DIST), '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'pipe' });
    server.stdout.on('data', (d) => /Local/.test(String(d)) && res());
    server.on('error', rej);
  });
const stop = () => {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
    else server.kill();
  } catch {}
};

(async () => {
  await serve();
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : 'chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 850 }, serviceWorkers: 'block' });
  await ctx.route('https://fake-firestore.test/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ docs: [], doc: null }) }));
  // fake Drive: folder lookup / create / upload. `driveMode` = 'ok' | '401'
  let driveMode = 'ok';
  const uploads = [];
  await ctx.route('https://www.googleapis.com/**', async (r) => {
    const url = r.request().url();
    const auth = r.request().headers()['authorization'];
    if (driveMode === '401') return r.fulfill({ status: 401, body: 'Invalid Credentials' });
    if (url.includes('/upload/')) {
      uploads.push(auth);
      return r.fulfill({ status: 200, contentType: 'application/json', body: '{"id":"file-1"}' });
    }
    if (r.request().method() === 'POST') return r.fulfill({ status: 200, contentType: 'application/json', body: '{"id":"folder-1"}' });
    return r.fulfill({ status: 200, contentType: 'application/json', body: '{"files":[]}' });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const S = (fn, arg) => page.evaluate(fn, arg);
  const token = () => S(() => JSON.parse(localStorage.getItem('ink.driveToken') || 'null'));
  const popups = () => S(() => window.__fakePopups ?? 0);
  const toastText = () => S(() => [...document.querySelectorAll('.shadow-float')].map((e) => e.textContent).join(' | '));

  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForFunction(() => window.__inkspace?.workspace.getState().ready && window.__inkspace.sync, null, { timeout: 30000 });
  await page.click('[data-testid="sync-chip"]');
  await page.getByRole('button', { name: /Sign in with Google/ }).click();
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape');
  let t = await token();
  check('sign-in stores the Drive key in localStorage, tied to the account', t?.token === 'fake-drive-token' && t.uid === 'vivek-uid' && t.exp > Date.now() + 50 * 60_000);
  check('nothing left in sessionStorage', (await S(() => sessionStorage.getItem('ink.driveToken'))) === null);

  // reopen the app (a new tab / relaunching the installed app): key still there, no "files waiting"
  const page2 = await ctx.newPage();
  page2.on('pageerror', (e) => errors.push(e.message));
  await page.close();
  const P = page2;
  const S2 = (fn, arg) => P.evaluate(fn, arg);
  await P.goto(`http://localhost:${PORT}/`);
  await P.waitForFunction(() => window.__inkspace?.workspace.getState().ready && window.__inkspace.sync?.getState().user, null, { timeout: 30000 });
  await P.waitForTimeout(500);
  check('key survives reopening the app', (await S2(() => JSON.parse(localStorage.getItem('ink.driveToken') || 'null')?.token)) === 'fake-drive-token');
  check('sync does not ask to reconnect Drive after reopening', (await S2(() => __inkspace.sync.getState().needsDrive)) === false);

  // a board with two pages
  await S2(() => __inkspace.board.getState().set({ toolbarMin: false, showPages: true }));
  await S2(() => __inkspace.workspace.getState().create('board', null, 'Drive test'));
  await P.waitForSelector('[data-testid="pages-pane"]');
  await P.click('[data-testid="add-page"]');
  await P.getByText('Blank page', { exact: true }).click();
  await P.waitForTimeout(300);

  const waitUploads = async (n) => {
    for (let i = 0; i < 150 && uploads.length < n; i++) await P.waitForTimeout(100);
    await P.waitForTimeout(200);
  };
  const pop = () => S2(() => window.__fakePopups ?? 0);
  const toasts = () => S2(() => [...document.querySelectorAll('.shadow-float')].map((e) => e.textContent).join(' | '));

  // 1) valid key: uploads with no Google window
  let before = await pop();
  await P.click('[data-testid="export-drive"]');
  await waitUploads(1);
  check('valid key: saves to Drive without opening Google', (await pop()) === before && uploads.length === 1 && uploads[0] === 'Bearer fake-drive-token');

  // 2) key expired (an hour later): the click itself opens Google, then the upload goes through
  await S2(() => {
    const t = JSON.parse(localStorage.getItem('ink.driveToken'));
    t.exp = Date.now() - 1000;
    localStorage.setItem('ink.driveToken', JSON.stringify(t));
  });
  before = await pop();
  await P.click('[data-testid="export-drive"]');
  await waitUploads(2);
  const params = await S2(() => window.__fakePopupParams);
  check('expired key: Google window opened from the click, upload succeeded', (await pop()) === before + 1 && uploads.length === 2, await toasts());
  check('reconnect hints the signed-in account (window can close by itself)', params?.login_hint === 'vivek@example.com' && !params.prompt, JSON.stringify(params));
  check('fresh key stored again', (await S2(() => JSON.parse(localStorage.getItem('ink.driveToken')).exp)) > Date.now() + 50 * 60_000);
  check('no "Reconnect Drive" error shown', !(await toasts()).includes('expired'));

  // 3) Google rejects the key mid-way (revoked): toast offers "Reconnect & save", which retries
  await P.waitForTimeout(5500); // let the success toasts go
  driveMode = '401';
  await P.click('[data-testid="export-drive"]');
  await P.waitForSelector('[data-testid="toast-action"]', { timeout: 15000 });
  check('rejected key: error toast with a Reconnect button', (await toasts()).includes('Google Drive needs reconnecting'), await toasts());
  check('rejected key is thrown away', (await S2(() => localStorage.getItem('ink.driveToken'))) === null);
  driveMode = 'ok';
  before = await pop();
  await P.click('[data-testid="toast-action"]');
  await waitUploads(3);
  check('Reconnect & save: opens Google once and saves', (await pop()) === before + 1 && uploads.length === 3);

  // 4) download export never touches Google
  before = await pop();
  const [dl] = await Promise.all([P.waitForEvent('download', { timeout: 15000 }), P.getByRole('button', { name: /Export PDF/ }).click()]);
  check('Export PDF (download) needs no Google', !!dl && (await pop()) === before);

  // 5) sign out clears the key
  await P.click('[data-testid="sync-chip"]');
  await P.getByRole('button', { name: /Sign out/ }).click();
  await P.waitForTimeout(400);
  check('sign out removes the Drive key', (await S2(() => localStorage.getItem('ink.driveToken'))) === null);

  check('no page errors', errors.length === 0, errors.join('; '));
  await browser.close();
  stop();
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => {
  console.error(e);
  stop();
  process.exit(1);
});
