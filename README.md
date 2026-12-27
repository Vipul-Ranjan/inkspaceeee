# Inkspace — your private, free infinite notebook & whiteboard

A Miro + OneNote + Excalidraw-style workspace for handwritten notes, diagrams, PDFs and mind maps.
It runs entirely in your browser, saves to the device first and syncs through your own Google account.
**The recurring cost is ₹0.** It uses no paid APIs, no paid hosting and no paid libraries.

---

## What's included

| Area | Features |
|---|---|
| **Drawing** | Pen, pencil, highlighter with **Straight mode** (on by default: ruler-straight lines that snap flat and onto the ruled line; toggle to Freehand, or hold Shift in Freehand), two eraser modes (whole stroke / partial), **lasso select**, shapes (rectangle, ellipse, diamond, line, arrow – grouped in one toolbar button; a shape just drawn shows **resize handles** right away, lines and arrows get a handle on each end), text, sticky notes, images, laser pointer, colour palette with custom picker, sizes, shape fill |
| **Pen & stylus** | Real pressure with adjustable **sensitivity** and **pressure curve** (soft / linear / firm), smooth coalesced ink, **Fast ink** (the line being written is drawn on a low-latency canvas, slightly ahead of the pen using the browser's pen prediction – only real points are saved), pen / mouse / touch told apart, **finger mode** (draw / navigate / ignore), **palm rejection** (ignores touches while the pen is near and large contact patches), configurable **stylus shortcuts**: side button, eraser end / 2nd button, long-press (default: lasso) and double-tap (default: pen ⇄ eraser) – including next / previous page – plus a detector that shows what your pen actually reports. Express-key friendly shortcuts (P, E, M, S, Q, 1–9, `,` `.`, PgUp/PgDn, ← →) |
| **Canvas & backgrounds** | Infinite canvas, zoom (Ctrl+wheel, pinch, buttons), pan (wheel, Space-drag, middle mouse, hand tool, two fingers), zoom to fit, viewport culling. **12 backgrounds**: blank white, ruled, narrow ruled, wide ruled, graph (small / large), square grid, dotted, Cornell, isometric, dark paper, cream paper – with custom **paper colour, line colour, spacing, line thickness** and pattern on/off, per board and **per page**. Backgrounds are drawn by CSS / a separate page layer, never into your ink. Light & dark mode |
| **Editing** | Select, marquee select, Shift-click, move, resize, rotate (snaps to 45°), arrow-key nudge, duplicate, copy/cut/paste (works across boards; also pastes images, PDFs and plain text), bring to front / send to back, lock, recolour, delete, 300-step undo/redo |
| **Toolbar** | Drag it anywhere by its grip, stand it up as a column (wraps into two columns on short screens), minimise it to a pill; position and layout are remembered, double-click the grip to put it back at the top |
| **Cursor** | Arrow, crosshair (+), small dot, circle (fixed size or the real brush size) or invisible; size, colour, a separate style while a stylus hovers, live preview |
| **Organisation** | Notebooks → sections → boards (any depth), create / rename (double-click) / move (dialog or drag-and-drop) / duplicate / delete, favourites, recent boards, search across names *and* typed text on every board, breadcrumbs |
| **Pages** | Collapsible **page pane** left of the canvas: thumbnails, numbers, current-page highlight, first / previous / next / last (← → keys or a floating ‹ 3 / 12 › switcher when the pane is hidden), add blank or styled pages before/after, duplicate, rename, **drag-and-drop reorder**, delete with confirmation (and undo). Each page has its own ink and background; ink moves with its page when reordered |
| **PDF** | Import (drag-drop, paste or button) – pages appear in the page pane; add blank pages between PDF pages, delete, duplicate and reorder pages. **The original PDF file is never modified**: deleted pages can be restored and the original downloaded byte-for-byte. Pages render lazily (a 60-page PDF imports in well under a second) and only the original file syncs. **Export pages as PDF** follows your page order, keeps PDF text selectable and lays your ink on top |
| **Saving** | Local-first in IndexedDB within 250 ms, flushed again on tab hide/close, a "Saved" indicator, automatic version snapshots every 5 min (last 25 kept, restoring can be undone) |
| **Sync** | Google sign-in. Firestore stores vector strokes (one small document per object, never screenshots). Your own Google Drive stores PDFs and images. Upload is delayed by 2.5 s and retried; changes made offline wait in a queue; conflicts are resolved per object, newest wins |
| **Offline / PWA** | Installable desktop app, opens and works with no internet, prompts you when an update is ready |
| **Export / backup** | Board as PNG or PDF (with its background), selection as PNG, all pages as one PDF, one notebook as JSON, full workspace backup (includes PDFs and images), restore a backup |

Keyboard shortcuts: press **?** in the app.

---

## 1. Run it locally (5 minutes, no accounts needed)

```bash
npm install
npm run dev          # http://localhost:5173
```

With no Firebase config the app runs in **Local only** mode. Everything works and is saved in this browser.

```bash
npm run build && npm run preview     # production build + PWA at http://localhost:4173
npm run test:e2e                     # 92 checks in headless Chrome (run while preview is up)
npm run test:sync -- <old-fake-dist>  # two-device sync/Drive tests (builds dist-fake first)
node tests/upgrade.cjs <old-dist> dist   # upgrade safety: data made with an older build must survive
```

---

## 2. Firebase setup (Google sign-in and stroke sync) — free Spark plan

1. Go to <https://console.firebase.google.com> → **Add project**. Skip Google Analytics.
   **Stay on the Spark (no-cost) plan. Never click "Upgrade" and never link a billing account.**
2. **Build → Authentication → Get started → Sign-in method → Google → Enable.**
3. **Build → Firestore Database → Create database.** Pick a region near you (e.g. `asia-south1` Mumbai) and start in **production mode**.
4. **Firestore → Rules:** paste the contents of `firestore.rules`, then click **Publish**.
   (Or use `npx firebase-tools deploy --only firestore:rules`.) To lock the database to one Gmail address, uncomment the email line in the rules.
5. **Project settings → General → Your apps → Web (</>)**. Register an app (no hosting needed) and copy the config values.
6. `cp .env.example .env.local` and fill in:
   ```
   VITE_FIREBASE_API_KEY=...
   VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
   VITE_FIREBASE_PROJECT_ID=your-project
   VITE_FIREBASE_APP_ID=1:...:web:...
   VITE_OWNER_EMAIL=you@gmail.com        # optional: only this account can sign in
   ```
7. **Authentication → Settings → Authorized domains:** add `localhost` (already there) and `YOURNAME.github.io`.

> **About the API key:** the Firebase web config is *not* a secret. It ships inside every Firebase website.
> Your data is protected by the Security Rules (only `request.auth.uid == uid` can read or write its own `users/{uid}/…`).
> For extra safety, restrict the key under **Google Cloud Console → APIs & Services → Credentials** to the
> *HTTP referrers* `YOURNAME.github.io/*` and `localhost:*`.

## 3. Google Drive setup (PDF and image sync)

Firebase Cloud Storage now requires the pay-as-you-go Blaze plan, so attachments go to **your own Google Drive** instead.

1. Open <https://console.cloud.google.com>, select the **same project** Firebase created, then go to **APIs & Services → Library → Google Drive API → Enable** (free, no billing needed).
2. **APIs & Services → OAuth consent screen:** User type **External**. Fill in the app name and your email, and add the scope `.../auth/drive.file`.
   Under **Test users**, add your own Gmail. Leave the app in **Testing**; that's fine for personal use.
3. The first time you sign in, Google may say "Google hasn't verified this app". It's your own app, so click **Continue**.

The app only asks for `drive.file`, which means it can see **only the files it created itself**: an `Inkspace Files` folder in your Drive, laid out like the sidebar: a folder for each notebook and folder, and inside them a folder for each board (renamed and moved in Drive when you rename or move the item in the app). Exported PDFs saved to Drive go into the board's folder.
It never creates sharing links, so the files stay private.

**One honest limitation:** Google gives the browser a Drive access key that lasts about **1 hour**, and renewing it needs a click.
Strokes, text and shapes keep syncing (they use Firestore, not Drive). New PDFs and images wait in the queue and are never lost.
When that happens the sync chip shows **"Synced · files waiting"** with a **Reconnect Google Drive** button.

## 4. Deploy to GitHub Pages (free)

1. Push this folder to a GitHub repo (e.g. `inkspace`). Public repos get Pages for free.
2. **Settings → Secrets and variables → Actions:** add the repository secrets
   `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID` and optionally `VITE_OWNER_EMAIL`.
3. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
4. Push to `main`. The included `.github/workflows/deploy.yml` builds with the correct base path and publishes to
   `https://YOURNAME.github.io/inkspace/`.
5. Open it in Chrome or Edge and click the **Install** icon in the address bar to get the desktop app.

---

## Free-tier quotas and billing risk

| Service | Free limit (check the current pricing page) | What uses it here |
|---|---|---|
| Firestore writes | 20,000 / day | 1 write per stroke, shape or edit (uploads are batched and delayed). ~20k strokes a day is far more than a heavy study day. |
| Firestore reads | 50,000 / day | Each device only downloads objects that changed since its last sync, not whole boards. |
| Firestore storage | 1 GiB | A handwritten page is roughly 20–80 KB. |
| Firestore egress | 10 GiB / month | Small JSON objects. |
| Firebase Auth (Google) | No charge | Sign-in. |
| Google Drive | Your 15 GB (shared with Gmail and Photos) | PDFs and images. |
| GitHub Pages | Public repos; about 1 GB site and a soft 100 GB/month bandwidth (see GitHub docs) | Hosting the static app (~3.3 MB). |

**Billing risk is zero as long as the project stays on Spark with no billing account.** On Spark, if a daily quota runs out,
that service simply stops until the quota resets. You are never charged. In that case Inkspace shows *"Daily free Firestore quota reached"*,
your work stays safe on the device, and the queue syncs after the reset. **Don't upgrade to Blaze**: that is the only way charges can happen.
Free tiers can change, so re-check the Firebase pricing page every few months.

---

## How saving works (why notes aren't lost)

```
pen stroke ──► memory ──(≤250 ms, and on tab hide/close)──► IndexedDB ──► outbox ──(2.5 s, retry)──► Firestore / Drive
                                                                 ▲                                        │
                                                                 └──── changed objects only (onSnapshot) ◄┘
```

- Every object (stroke, shape, text…) is a small JSON document with vector points, not an image.
- Local saving never needs the network. The outbox survives restarts, crashes and offline days.
- **Conflicts:** each object is versioned. If two devices edit the *same* object, the newer edit wins. Strokes are never edited
  after they're drawn, so writing on two devices at once simply merges. Deletions are synced as "tombstones".
- The browser is asked for persistent storage, so Chrome or Edge won't evict your notes when the disk is low.

## Where your data lives (storage-efficient)

| What | Where | Notes |
|---|---|---|
| Original PDFs, images you insert | **Google Drive** → `Inkspace Files/<notebook>/<folder>/<board>` | Uploaded **once**. A SHA-256 fingerprint is stored with the file (Firestore + Drive app property), so re-importing the same PDF on any device reuses it instead of uploading again. |
| PDF page previews & thumbnails | **This device only** (IndexedDB + memory) | Rendered from the original with PDF.js when a page scrolls into view; neighbours pre-rendered when idle; never uploaded; oldest dropped automatically (≈150 pages / 3000 thumbnails kept). |
| Handwriting, text, shapes | **Firestore** (one small record each) | Each stores its `boardId`, the stable `pageId` of its page and the PDF's `docId`, with its position **relative to the page**. |
| Page order, hidden pages, backgrounds | **Firestore** (one tiny record per page) | Reordering 100 pages writes ≤100 small page records – annotations aren't rewritten. Deleting a PDF page just hides it; the original file is never touched. |
| Exported PDFs | **Downloaded** | Built locally. Uploaded to Drive **only** when you press the ☁ button next to *Export PDF*. |

PDFs imported with **older versions** stored one JPG per page in Drive. Those keep working and are never deleted
automatically. Any of them still waiting to upload are no longer uploaded (pages render from the original PDF instead).
**Settings → Storage** can switch old documents to on-device rendering (reversible), after which you can delete the
old `…-pN.jpg` files from the Drive folder yourself if you like.

## How pages are stored (and why nothing breaks)

- A page is just another board element with a stable id: `page` (blank page with its own `bg` settings and optional `label`)
  or `pdfpage` (a *reference* to page N of the original PDF). Ink belongs to the page its centre lies on.
- Page order is the order of the page column. Every page operation lays the column out again and moves each page's ink
  with it, as **one undoable change**. Because pages and ink are ordinary elements, they sync through the existing
  element sync – no second sync mechanism, and the Firestore rules are unchanged.
- Board backgrounds live on the board record (`bg`, plus the older `background` field which is still read), so a change
  on the laptop shows up on the tablet. Cursor, stylus and pen preferences are **per device** on purpose.
- Older data needs no migration: boards without `bg` keep their old style, older PDF pages with pre-rendered images keep
  using them, older annotations (canvas coordinates, no `pageId`) are read as before and become page-anchored only when
  they're next edited or their page is moved. Nothing is ever cleared or re-seeded, and the local database version is
  unchanged (an older build can still open it).
- **Rollback:** *Settings → Storage → Prepare data for an older version* converts page-anchored ink back to plain canvas
  coordinates (and syncs that), so a previous Inkspace build shows everything in the right place. Tested.

## Tested here vs. not tested

Automated in headless **Chrome** – all passing, twice in a row:

- `tests/e2e.cjs` (39): every drawing tool, simulated stylus pressure, palm rejection, erasers, undo/redo, selection,
  zoom/pan, autosave, recovery after refresh and after killing the tab, notebooks, search, PDF import/export, PNG/PDF export,
  backup → restore on a fresh profile, top-bar dialogs clickable, offline use.
- `tests/features.cjs` (53): add / navigate / reorder (menu **and** drag-and-drop) / duplicate / rename / delete-with-confirm /
  undo pages, both pages and drawings surviving a refresh, ink following its page, per-page backgrounds, thumbnails;
  PDF: navigate, add a blank page after a PDF page, delete a PDF page, reorder, export (checked with `pdfinfo`/`pdftotext`:
  right page count and order), restore deleted pages, original PDF byte-identical, 60-page PDF lazy loading;
  all 12 backgrounds, custom spacing/colour/on-off, persistence, other boards untouched, dark theme; all 5 cursor styles and
  the separate stylus cursor; side button erasing / undo, long-press lasso, double-tap pen ⇄ eraser, pressure curve,
  finger modes, palm rejection, lasso tool, express-key shortcuts; and the **two-device merge path** (two separate browser
  profiles exchanging records through the same `applyRemote` functions the Firestore listeners call: pages, order, ink,
  background, no duplicates, older data never overwriting newer).
- `tests/upgrade.cjs` (12): data created with the previous version (your uploaded build) opened with the new build on the
  same browser profile – every notebook, element and file byte-identical, old PDF pages and backgrounds unchanged – and
  the rollback path back to the previous build.
- `tests/sync.cjs` (26): **two-device sync and Drive storage** with the app's real `sync.ts`/`drive.ts` and only the
  Firebase SDK swapped for in-repo stand-ins (`tests/fake-firebase`, used only by `INK_FAKE_FIREBASE=1` test builds) and
  Google Drive's REST API answered by the test. Laptop, tablet and an old-version device are separate browser profiles.
  Covers all 9 acceptance tests: 100-page import → exactly one Drive upload; tablet renders pages itself; page-5 ink
  appears on page 5; delete page 3 on tablet → gone on laptop, PDF untouched; reorder → ink stays on its page on both
  devices and only page records are written; offline ink queued and synced without duplicates (even while the other
  device reordered); old PDFs still open (and can be switched to on-device rendering and back); export has the right
  pages/order/ink and uploads nothing unless asked; Drive has originals only. Plus de-duplicated re-imports and old queued
  JPG previews being skipped.

**Not tested here, please check yourself:**
- **Real Google sign-in, Firestore and Drive** – the sandbox can't reach Google (the Firestore emulator download was
  blocked too). The sync code itself was exercised end-to-end against stand-ins that behave like Firestore/Drive for the
  calls Inkspace makes; real-service details (Firestore's own offline cache, Drive quotas, OAuth consent) can't be.
  Please repeat the 9 acceptance tests once on your laptop and tablet.
- **Microsoft Edge** – not available on the Linux test machine. Edge uses the same Chromium engine as the tested Chrome.
- **A real stylus / Android tablet** – pens were simulated (pressure, side button, hover). Use **⋮ → Pen, stylus & cursor**:
  the *Stylus shortcuts* tab shows which buttons your pen really reports.

## Known limitations

- **Handwriting isn't searchable**. Search covers names, typed text, sticky notes and shape labels (OCR would need a paid or heavy engine).
- **PDF highlighting** uses the straight highlighter. It doesn't detect the PDF's text lines.
- **Maths** is handwritten or typed. There's no LaTeX equation renderer yet (KaTeX could be added for free later).
- **Version history** is per device. Backups (JSON) move between devices.
- **Real-time collaboration / sharing** isn't included. The app is private by design.
- **Browser limits on pens:** web pages only receive pressure, tilt, hover, side button(s) and the eraser end. Apple Pencil
  squeeze/double-tap and the Surface Pen top-button click go to the operating system, so Inkspace offers its own long-press
  and double-tap gestures instead. Double-tap fires only for two quick taps on the *same spot*; turn it off if you write
  dots that way.
- **Drag-and-drop page reordering** uses HTML drag-and-drop, which some Android browsers don't support with touch – use the
  page menu's *Move up / Move down* there.
- **Simultaneous page reordering on two devices** at the same moment resolves per page (newest wins), which can leave two
  pages overlapping; any page operation (e.g. Move up then Move down) lays the column out again.
- Rendered PDF page images are cached per device (~150–300 KB per viewed page); only the original PDF is uploaded to Drive.
- Pressure depends on the browser and driver. On Windows with Wacom, XP-Pen or Huion, enable **Windows Ink** in the tablet driver and use Chrome or Edge.
- Firefox works, but pen pressure support there is weaker than in Chromium browsers.

## Project structure

```
src/
  types.ts                 data model (nodes, elements, assets)
  store/board.ts           canvas state, undo/redo, local autosave
  store/workspace.ts       notebooks / sections / boards tree
  canvas/BoardCanvas.tsx   pointer + stylus input, gestures, lasso, cursors, zoom/pan, selection, erasers
  canvas/ElementNode.tsx   Konva rendering of each object
  canvas/TextEditor.tsx    text / sticky / label editing overlay
  components/              Sidebar, Toolbar, TopBar, SelectionBar, overlays, UI kit
  lib/db.ts                IndexedDB (elements, assets, outbox, snapshots)
  lib/sync.ts              Firestore sync engine (outbox push, incremental pull)
  lib/drive.ts             Google Drive REST client (drive.file scope)
  lib/firebase.ts          Firebase init + Google sign-in
  lib/pdf.ts               PDF import (lazy, references the original file)
  lib/pdfRender.ts         lazy PDF page rendering + caches
  lib/pages.ts             page model: order, add/delete/duplicate/reorder, restore, thumbnails, export
  lib/patterns.ts          backgrounds (CSS for the canvas, Canvas 2D for pages and exports)
  lib/stylus.ts            pen capability detection, pressure curve, stylus actions
  components/PagesPane.tsx page navigation pane
  components/BackgroundPanel.tsx, PenSettings.tsx
  lib/render2d.ts          viewport-independent renderer for exports
  lib/exporters.ts         PNG / PDF / JSON backup / restore / snapshots
firestore.rules            owner-only security rules
.github/workflows/deploy.yml
```

All dependencies are free and open source (MIT / Apache-2.0): React, Vite, TypeScript, Tailwind, Konva, perfect-freehand, idb,
zustand, pdf.js, pdf-lib, lucide, Firebase JS SDK, vite-plugin-pwa.
