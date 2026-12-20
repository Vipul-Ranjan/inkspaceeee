// End-to-end test of Inkspace in headless Chrome.
const fsx = require('fs'); fsx.mkdirSync(__dirname + '/out', { recursive: true });
const { chromium } = require('playwright-core');
const fs = require('fs');
const URL = process.argv[2] || 'http://localhost:4173/';
const results = [];
const check = (name, ok, extra = '') => {
  results.push([ok ? 'PASS' : 'FAIL', name, extra]);
  console.log(ok ? 'PASS' : 'FAIL', name, extra);
};

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(URL);
  await page.waitForSelector('[data-testid="canvas"]');
  await page.waitForTimeout(500);
  await page.evaluate(() => __inkspace.board.getState().set({ showPages: false })); // this suite uses fixed canvas coordinates
  await page.waitForTimeout(200);
  const count = () => page.evaluate(() => Object.keys(__inkspace.board.getState().elements).length);
  const els = () => page.evaluate(() => Object.values(__inkspace.board.getState().elements));
  const box = await page.locator('[data-testid="canvas"]').boundingBox();
  const cx = box.x, cy = box.y;
  const key = async (k) => { await page.mouse.click(cx + 5, cy + box.height - 5).catch(() => {}); await page.keyboard.press(k); };
  const SHAPE = ['rect', 'ellipse', 'diamond', 'line', 'arrow'];
  const tool = async (t) => {
    if (SHAPE.includes(t)) await page.click('[data-testid="shapes-menu"]');
    await page.click(`[data-testid="tool-${t}"]`);
  };
  const drag = async (x1, y1, x2, y2, steps = 15) => {
    await page.mouse.move(cx + x1, cy + y1);
    await page.mouse.down();
    for (let i = 1; i <= steps; i++) await page.mouse.move(cx + x1 + ((x2 - x1) * i) / steps, cy + y1 + ((y2 - y1) * i) / steps + Math.sin(i) * 6);
    await page.mouse.up();
  };

  const nodes = await page.evaluate(() => Object.values(__inkspace.workspace.getState().nodes).map((n) => n.name));
  check('seeded workspace has requested notebooks', ['UGC NET Preparation', 'MTech Research', 'Hinglish Research', 'Daily Planning', 'Ideas and Mind Maps'].every((n) => nodes.includes(n)), nodes.length + ' nodes');

  // ---- pen with mouse
  await tool('pen');
  await drag(300, 400, 600, 420);
  let e = await els();
  check('pen stroke (mouse)', e.length === 1 && e[0].type === 'stroke' && e[0].points.length > 20, `points=${e[0]?.points.length}`);

  // ---- real stylus via CDP: pointerType pen with pressure
  const cdp = await ctx.newCDPSession(page);
  const pen = async (type, x, y, force, buttons = 1) =>
    cdp.send('Input.dispatchMouseEvent', { type, x: cx + x, y: cy + y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'pen', force, tiltX: 10, tiltY: 5 });
  await pen('mousePressed', 300, 500, 0.1);
  for (let i = 1; i <= 30; i++) await pen('mouseMoved', 300 + i * 10, 500 + Math.sin(i / 3) * 20, Math.min(1, 0.1 + i * 0.03));
  await pen('mouseReleased', 600, 500, 0);
  e = await els();
  const ps = e.find((x) => x.points.length && x.points[2] !== 0.5 && x.type === 'stroke' && x.id !== e[0].id);
  const pressures = ps ? ps.points.filter((_, i) => i % 3 === 2) : [];
  check('stylus stroke records real pressure', !!ps && ps.pressure && Math.max(...pressures) - Math.min(...pressures) > 0.4, `range ${Math.min(...pressures).toFixed(2)}–${Math.max(...pressures).toFixed(2)}`);

  // ---- palm rejection: touch should not draw in pen-only mode
  await page.evaluate(() => __inkspace.board.getState().setPrefs('pen', { fingerMode: 'navigate' }));
  const before = await count();
  await page.waitForTimeout(700); // palm rejection ignores touches for 0.6 s after the pen was used
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx + 700, y: cy + 300 }] });
  for (let i = 1; i < 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + 700 + i * 15, y: cy + 300 + i * 5 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const cam = await page.evaluate(() => __inkspace.board.getState().camera);
  check('palm/touch does not draw in pen-only mode (pans instead)', (await count()) === before && cam.x !== 80, `camera.x=${cam.x.toFixed(0)}`);
  await page.evaluate(() => { __inkspace.board.getState().setPrefs('pen', { fingerMode: 'draw' }); __inkspace.board.getState().setCamera({ x: 80, y: 80, scale: 1 }); });

  // ---- highlighter & pencil
  await tool('highlighter');
  await drag(300, 600, 700, 600);
  await tool('pencil');
  await drag(300, 650, 700, 680);
  e = await els();
  const hl = e.find((x) => x.kind === 'highlighter');
  check('highlighter (transparent) + pencil', !!hl && hl.opacity < 1 && e.some((x) => x.kind === 'pencil'));
  check('highlighter sits under ink', hl && hl.z < e.find((x) => x.kind === 'pen').z);
  const ys = hl.points.filter((_, i) => i % 3 === 1);
  check('straight highlighter makes a ruler-straight line from a wobbly drag', Math.max(...ys) === Math.min(...ys) && ys.length > 20, `${ys.length} pts`);
  await tool('highlighter');
  await page.click('[data-testid="straight-toggle"]');
  await drag(300, 560, 700, 560);
  const free = (await els()).filter((x) => x.kind === 'highlighter').pop();
  const fy = free.points.filter((_, i) => i % 3 === 1);
  check('freehand highlighter toggle', Math.max(...fy) - Math.min(...fy) > 3);
  await page.click('[data-testid="straight-toggle"]');
  const bg = await page.evaluate(() => __inkspace.board.getState().bg.kind);
  check('starter boards use notebook ruling', bg === 'lines', bg);

  // ---- shapes
  for (const [t, y] of [['rect', 200], ['ellipse', 200], ['diamond', 200]]) {
    await tool(t);
    const x = t === 'rect' ? 650 : t === 'ellipse' ? 800 : 950;
    await drag(x, y, x + 120, y + 90, 5);
  }
  await tool('line'); await drag(650, 330, 800, 330, 5);
  await tool('arrow'); await drag(650, 360, 800, 410, 5);
  e = await els();
  check('rect / ellipse / diamond / line / arrow', ['rect', 'ellipse', 'diamond', 'line', 'arrow'].every((t) => e.some((x) => x.type === t)));

  // ---- text
  await tool('text');
  await page.mouse.click(cx + 800, cy + 500);
  await page.waitForSelector('textarea');
  await page.keyboard.type('Hello Inkspace ∑ x²');
  await page.keyboard.press('Escape');
  e = await els();
  check('text tool', e.some((x) => x.type === 'text' && x.text === 'Hello Inkspace ∑ x²'), JSON.stringify(e.filter((x) => x.type === 'text').map((x) => x.text)) + ' tool=' + (await page.evaluate(() => __inkspace.board.getState().tool)));

  // ---- sticky
  await tool('sticky');
  await page.mouse.click(cx + 980, cy + 560);
  await page.waitForSelector('textarea');
  await page.keyboard.type('Revise DBMS normal forms');
  await page.mouse.click(cx + 700, cy + 780); // blur (tool is back to Select)
  check('tool returns to Select after placing a note', (await page.evaluate(() => __inkspace.board.getState().tool)) === 'select');
  e = await els();
  check('sticky note', e.some((x) => x.type === 'sticky' && x.text.includes('DBMS')));

  // ---- undo / redo
  const n0 = await count();
  await page.keyboard.press('Control+z');
  const n1 = await count();
  await page.keyboard.press('Control+Shift+z');
  const n2 = await count();
  check('undo / redo', n1 === n0 - 1 && n2 === n0, `${n0}→${n1}→${n2}`);

  // ---- eraser (whole stroke)
  await tool('eraser');
  const penCountBefore = (await els()).filter((x) => x.type === 'stroke').length;
  await drag(450, 380, 450, 440, 6);
  const penCountAfter = (await els()).filter((x) => x.type === 'stroke').length;
  check('stroke eraser removes a stroke', penCountAfter === penCountBefore - 1, `${penCountBefore}→${penCountAfter}`);
  await page.keyboard.press('Control+z');
  check('erase is undoable', (await els()).filter((x) => x.type === 'stroke').length === penCountBefore);

  // ---- point eraser splits stroke
  await page.evaluate(() => __inkspace.board.getState().set({ eraserMode: 'point' }));
  await drag(450, 360, 450, 460, 8);
  const afterSplit = (await els()).filter((x) => x.type === 'stroke').length;
  check('partial eraser splits a stroke in two', afterSplit === penCountBefore + 1, `${penCountBefore}→${afterSplit}`);
  await page.evaluate(() => __inkspace.board.getState().set({ eraserMode: 'stroke' }));

  // ---- select, move, delete, copy/paste
  await tool('select');
  const rect = (await els()).find((x) => x.type === 'rect');
  await page.mouse.click(cx + 710, cy + 245);
  let sel = await page.evaluate(() => __inkspace.board.getState().selected);
  check('click selects shape', sel.length === 1 && sel[0] === rect.id, JSON.stringify(sel) + ' rect=' + rect.id + ' tool=' + (await page.evaluate(() => __inkspace.board.getState().tool)));
  await page.mouse.move(cx + 710, cy + 245); await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(cx + 710 + i * 5, cy + 245 + i * 3);
  await page.mouse.up();
  const moved = (await els()).find((x) => x.id === rect.id);
  check('drag moves selection', Math.round(moved.x - rect.x) === 50 && Math.round(moved.y - rect.y) === 30, `dx=${(moved.x - rect.x).toFixed(1)}`);
  await page.keyboard.press('Control+d');
  check('duplicate', (await els()).filter((x) => x.type === 'rect').length === 2);
  await page.keyboard.press('Delete');
  check('delete', (await els()).filter((x) => x.type === 'rect').length === 1);
  // marquee
  await page.mouse.move(cx + 250, cy + 340); await page.mouse.down(); await page.mouse.move(cx + 720, cy + 720, { steps: 8 }); await page.mouse.up();
  sel = await page.evaluate(() => __inkspace.board.getState().selected);
  check('marquee selection', sel.length >= 3, sel.length + ' selected');
  await page.keyboard.press('Escape');

  // ---- dialogs opened from the top bar must receive clicks (regression: sign-in button did nothing)
  const penBefore = await page.evaluate(() => __inkspace.board.getState().pen.palmRejection);
  const nBefore = await count();
  await page.locator('header').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByText('Pen, stylus & cursor').click();
  await page.locator('input[type=checkbox]').first().click();
  const penAfter = await page.evaluate(() => __inkspace.board.getState().pen.palmRejection);
  check('top-bar dialogs are clickable (and clicks don\'t draw underneath)', penAfter === !penBefore && (await count()) === nBefore);
  await page.locator('input[type=checkbox]').first().click();
  await page.keyboard.press('Escape');

  // ---- zoom & pan
  await page.mouse.move(cx + 600, cy + 400);
  await page.keyboard.down('Control'); await page.mouse.wheel(0, -300); await page.keyboard.up('Control');
  const z = await page.evaluate(() => __inkspace.board.getState().camera.scale);
  await page.mouse.wheel(0, 200);
  check('ctrl+wheel zoom & wheel pan', z > 1.2, `scale ${z.toFixed(2)}`);
  await page.keyboard.press('Shift+Digit1');
  await page.screenshot({ path: '' + __dirname + '/out/shot-light.png' });

  // ---- save + refresh recovery
  await page.waitForTimeout(400);
  const saveText = await page.textContent('[data-testid="save-state"]');
  const total = await count();
  await page.reload();
  await page.waitForSelector('[data-testid="canvas"]');
  await page.waitForTimeout(800);
  check('autosaved indicator', /Saved/.test(saveText), saveText);
  check('survives browser refresh', (await count()) === total, `${total} objects`);

  // crash-style: draw then immediately close page without waiting
  await tool('pen');
  await drag(200, 200, 260, 260, 5);
  await page.waitForTimeout(350);
  const p2 = await ctx.newPage();
  await page.close({ runBeforeUnload: false });
  await p2.goto(URL);
  await p2.waitForSelector('[data-testid="canvas"]');
  await p2.waitForTimeout(800);
  const afterCrash = await p2.evaluate(() => Object.keys(__inkspace.board.getState().elements).length);
  check('stroke survives tab being killed 350ms later', afterCrash === total + 1, `${afterCrash}`);
  const pg = p2;

  // ---- notebooks
  await pg.click('[data-testid="new-root"]');
  await pg.getByText('New notebook').click();
  await pg.waitForSelector('aside input:focus');
  await pg.keyboard.type('Thesis');
  await pg.keyboard.press('Enter');
  const hasThesis = await pg.evaluate(() => Object.values(__inkspace.workspace.getState().nodes).some((n) => n.name === 'Thesis' && n.kind === 'notebook'));
  check('create + rename notebook', hasThesis);
  const boardsBefore = await pg.evaluate(() => Object.values(__inkspace.workspace.getState().nodes).filter((n) => n.kind === 'board' && !n.deleted).length);
  await pg.getByText('Personal Notes', { exact: true }).click();
  await pg.hover('text=Scratchpad');
  await pg.click('[data-testid="node-menu-Scratchpad"]');
  await pg.getByText('Duplicate').click();
  await pg.waitForTimeout(300);
  const boardsAfter = await pg.evaluate(() => Object.values(__inkspace.workspace.getState().nodes).filter((n) => n.kind === 'board' && !n.deleted).length);
  check('duplicate board', boardsAfter === boardsBefore + 1);
  await pg.fill('[data-testid="search"]', 'DBMS');
  await pg.waitForTimeout(600);
  check('search finds sticky text on a board', await pg.getByText('Text on boards').isVisible());
  await pg.fill('[data-testid="search"]', '');

  // ---- PDF import + annotate + export
  await pg.evaluate(() => __inkspace.workspace.getState().create('board', null, 'PDF test'));
  await pg.waitForTimeout(400);
  const [fc] = await Promise.all([pg.waitForEvent('filechooser'), pg.click('[data-testid="import-pdf"]')]);
  await fc.setFiles(__dirname + '/sample.pdf');
  await pg.waitForFunction(() => Object.values(__inkspace.board.getState().elements).filter((e) => e.type === 'pdfpage').length === 3, null, { timeout: 20000 });
  check('PDF import (3 pages, locked)', true);
  await pg.waitForTimeout(600);
  await pg.click('[data-testid="tool-pen"]');
  const b2 = await pg.locator('[data-testid="canvas"]').boundingBox();
  await pg.mouse.move(b2.x + 500, b2.y + 200); await pg.mouse.down();
  for (let i = 0; i < 20; i++) await pg.mouse.move(b2.x + 500 + i * 12, b2.y + 200 + Math.sin(i) * 10);
  await pg.mouse.up();
  await pg.click('[data-testid="tool-highlighter"]');
  await pg.mouse.move(b2.x + 170, b2.y + 262); await pg.mouse.down(); await pg.mouse.move(b2.x + 560, b2.y + 262, { steps: 10 }); await pg.mouse.up();
  await pg.waitForTimeout(300);
  await pg.screenshot({ path: '' + __dirname + '/out/shot-pdf.png' });
  await pg.click('[data-testid="export-menu"]');
  const [dl] = await Promise.all([pg.waitForEvent('download'), pg.getByText(/Pages as PDF/).click()]);
  const pth = '' + __dirname + '/out/annotated.pdf';
  await dl.saveAs(pth);
  const head = fs.readFileSync(pth).slice(0, 5).toString();
  check('annotated PDF export', head === '%PDF-' && fs.statSync(pth).size > 3000, `${fs.statSync(pth).size} bytes`);

  await pg.click('[data-testid="export-menu"]');
  const [dl2] = await Promise.all([pg.waitForEvent('download'), pg.getByText('Board as PNG').click()]);
  await dl2.saveAs('' + __dirname + '/out/board.png');
  check('PNG export', fs.statSync('' + __dirname + '/out/board.png').size > 5000);
  await pg.click('[data-testid="export-menu"]');
  const [dl3] = await Promise.all([pg.waitForEvent('download'), pg.getByText('Board as PDF').click()]);
  await dl3.saveAs('' + __dirname + '/out/board.pdf');
  check('PDF export', fs.readFileSync('' + __dirname + '/out/board.pdf').slice(0, 5).toString() === '%PDF-');
  await pg.click('[data-testid="export-menu"]');
  const [dl4] = await Promise.all([pg.waitForEvent('download'), pg.getByText('Download full backup').click()]);
  await dl4.saveAs('' + __dirname + '/out/backup.json');
  const bk = JSON.parse(fs.readFileSync('' + __dirname + '/out/backup.json', 'utf8'));
  check('full backup file', bk.app === 'inkspace' && bk.elements.length > 10 && bk.assets.length >= 1 && bk.assets.some((a) => a.mime === 'application/pdf'), `${bk.nodes.length} nodes, ${bk.elements.length} objects, ${bk.assets.length} files`);

  // restore into a fresh browser profile
  const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 860 } });
  const fresh = await ctx2.newPage();
  await fresh.goto(URL);
  await fresh.waitForSelector('[data-testid="canvas"]');
  await fresh.click('[data-testid="export-menu"]');
  const [fc2] = await Promise.all([fresh.waitForEvent('filechooser'), fresh.getByText('Restore from backup…').click()]);
  await fc2.setFiles('' + __dirname + '/out/backup.json');
  await fresh.waitForTimeout(1500);
  const restored = await fresh.evaluate(() => Object.values(__inkspace.workspace.getState().nodes).some((n) => n.name === 'PDF test'));
  check('restore backup on a fresh device', restored);

  // ---- dark mode screenshot
  await pg.click('[data-testid="theme"]');
  await pg.waitForTimeout(300);
  await pg.screenshot({ path: '' + __dirname + '/out/shot-dark.png' });

  // ---- offline: PWA service worker
  const sw = await pg.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()));
  check('service worker registered (installable PWA)', sw);
  if (sw) {
    await pg.reload(); await pg.waitForTimeout(1000);
    await ctx.setOffline(true);
    await pg.reload();
    const ok = await pg.waitForSelector('[data-testid="canvas"]', { timeout: 8000 }).then(() => true).catch(() => false);
    await pg.click('[data-testid="tool-pen"]').catch(() => {});
    const c0 = await pg.evaluate(() => Object.keys(__inkspace.board.getState().elements).length).catch(() => -1);
    const b3 = await pg.locator('[data-testid="canvas"]').boundingBox();
    await pg.mouse.move(b3.x + 300, b3.y + 700); await pg.mouse.down(); await pg.mouse.move(b3.x + 400, b3.y + 720, { steps: 5 }); await pg.mouse.up();
    const c1 = await pg.evaluate(() => Object.keys(__inkspace.board.getState().elements).length).catch(() => -1);
    check('opens and draws with no internet', ok && c1 === c0 + 1);
    await ctx.setOffline(false);
  }

  const relevant = errors.filter((x) => !/favicon|Failed to load resource/.test(x));
  check('no console errors', relevant.length === 0, relevant.slice(0, 3).join(' | '));
  await browser.close();
  const fails = results.filter((r) => r[0] === 'FAIL').length;
  console.log(`\n${results.length - fails}/${results.length} passed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
