# Inkspace — your private, free infinite notebook & whiteboard

A Miro + OneNote + Excalidraw-style workspace for handwritten notes, diagrams, PDFs and mind maps.
It runs entirely in your browser, saves to the device first and syncs through your own Google account.
**The recurring cost is ₹0.** It uses no paid APIs, no paid hosting and no paid libraries.

---

## What's included

| Area | Features |
|---|---|
| **Drawing** | Pen, pencil, highlighter with **Straight mode** (on by default: ruler-straight lines that snap flat and onto the ruled line; toggle to Freehand, or hold Shift in Freehand), two eraser modes (whole stroke / partial), line, arrow, rectangle, ellipse, diamond, text, sticky notes, images, laser pointer, colour palette with custom picker, sizes, shape fill |
| **Stylus** | Real pressure (Pointer Events), coalesced events for smooth ink, pen / mouse / touch told apart, **pen-only mode for palm rejection** (fingers pan and zoom, only the pen draws), the eraser end of the pen erases, a stylus test panel, and no Windows press-and-hold right-click |
| **Canvas** | Infinite canvas, zoom (Ctrl+wheel, pinch, buttons), pan (wheel, Space-drag, middle mouse, hand tool, two fingers), zoom to fit, viewport culling for large boards, **notebook ruling** (blue lines + red margin, the default for new boards, included in PNG/PDF exports) plus dots / grid / plain backgrounds, light & dark mode |
| **Editing** | Select, marquee select, Shift-click, move, resize, rotate (snaps to 45°), arrow-key nudge, duplicate, copy/cut/paste (works across boards; also pastes images, PDFs and plain text), bring to front / send to back, lock, recolour, delete, 300-step undo/redo |
| **Organisation** | Notebooks → sections → boards (any depth), create / rename (double-click) / move (dialog or drag-and-drop) / duplicate / delete, favourites, recent boards, search across names *and* typed text on every board, breadcrumbs |
| **PDF** | Import (drag-drop, paste or button), pages laid out vertically and locked so you can write on them, page navigator, **export the annotated PDF** (original text stays selectable; your ink is laid on top) |
| **Saving** | Local-first in IndexedDB within 250 ms, flushed again on tab hide/close, a "Saved" indicator, automatic version snapshots every 5 min (last 25 kept, restoring can be undone) |
| **Sync** | Google sign-in. Firestore stores vector strokes (one small document per object, never screenshots). Your own Google Drive stores PDFs and images. Upload is delayed by 2.5 s and retried; changes made offline wait in a queue; conflicts are resolved per object, newest wins |
| **Offline / PWA** | Installable desktop app, opens and works with no internet, prompts you when an update is ready |
| **Export / backup** | Board as PNG or PDF, selection as PNG, annotated PDF, one notebook as JSON, full workspace backup (includes PDFs and images), restore a backup |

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
npm run test:e2e                     # 35 end-to-end checks in headless Chrome (run while preview is up)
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

The app only asks for `drive.file`, which means it can see **only the files it created itself**: an `Inkspace Files` folder in your Drive.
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

## Tested here vs. not tested

Tested automatically in headless Chrome (`tests/e2e.cjs`, all 38 passing): every drawing tool, simulated stylus pressure (0.10–1.00),
touch palm rejection, both erasers, undo/redo, select/move/duplicate/delete/marquee, zoom/pan, the Saved indicator, recovery after a
refresh, a stroke surviving the tab being killed 350 ms after drawing, notebooks (create, rename, duplicate, search), PDF import, annotated-PDF
export (checked visually), PNG/PDF export, backup + restore into a fresh browser, service worker, and opening + drawing while offline.

**Not tested: Google sign-in, Firestore sync and Drive upload.** They need your own Firebase project and a real Google login,
which can't be done from the build environment. The code is complete, but treat sync as unverified until you've tried it:
sign in on two devices, draw on one and check that it appears on the other. Keep downloading backups until you're satisfied.
A real stylus also needs a hands-on check: open **⋮ → Pen & settings → Stylus test**.

## Known limitations

- **Handwriting isn't searchable**. Search covers names, typed text, sticky notes and shape labels (OCR would need a paid or heavy engine).
- **PDF highlighting** uses the straight highlighter. It doesn't detect the PDF's text lines.
- **Maths** is handwritten or typed. There's no LaTeX equation renderer yet (KaTeX could be added for free later).
- **Version history** is per device. Backups (JSON) move between devices.
- **Real-time collaboration / sharing** isn't included. The app is private by design.
- **Very large PDFs** (200+ pages) take a while to import and use local space (~150–300 KB per page).
- Pressure depends on the browser and driver. On Windows with Wacom, XP-Pen or Huion, enable **Windows Ink** in the tablet driver and use Chrome or Edge.
- Firefox works, but pen pressure support there is weaker than in Chromium browsers.

## Project structure

```
src/
  types.ts                 data model (nodes, elements, assets)
  store/board.ts           canvas state, undo/redo, local autosave
  store/workspace.ts       notebooks / sections / boards tree
  canvas/BoardCanvas.tsx   pointer + stylus input, zoom/pan, selection, erasers
  canvas/ElementNode.tsx   Konva rendering of each object
  canvas/TextEditor.tsx    text / sticky / label editing overlay
  components/              Sidebar, Toolbar, TopBar, SelectionBar, overlays, UI kit
  lib/db.ts                IndexedDB (elements, assets, outbox, snapshots)
  lib/sync.ts              Firestore sync engine (outbox push, incremental pull)
  lib/drive.ts             Google Drive REST client (drive.file scope)
  lib/firebase.ts          Firebase init + Google sign-in
  lib/pdf.ts               PDF import (pdf.js) + annotated export (pdf-lib)
  lib/render2d.ts          viewport-independent renderer for exports
  lib/exporters.ts         PNG / PDF / JSON backup / restore / snapshots
firestore.rules            owner-only security rules
.github/workflows/deploy.yml
```

All dependencies are free and open source (MIT / Apache-2.0): React, Vite, TypeScript, Tailwind, Konva, perfect-freehand, idb,
zustand, pdf.js, pdf-lib, lucide, Firebase JS SDK, vite-plugin-pwa.
