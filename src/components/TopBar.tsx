import { useEffect, useState } from 'react';
import {
  AlertTriangle, AppWindow, Check, ChevronRight, Cloud, CloudOff, Download, FileDown, FileImage, FileText, HardDrive, History, Keyboard, Loader2, LogIn, LogOut, Moon, MoreVertical, PanelLeftOpen, RefreshCw, Settings, Sun, Upload,
} from 'lucide-react';
import { useBoard } from '../store/board';
import { pathOf, useWorkspace } from '../store/workspace';
import { useSync, pushNow, driveReconnected } from '../lib/sync';
import { firebaseConfigured, reconnectDrive, signIn, signOut } from '../lib/firebase';
import { Button, IconButton, Menu, MenuItem, MenuSep, Modal, cx } from './ui';
import { exportBackup, exportBoardPdf, exportBoardPng, restoreBackup, restoreSnapshot } from '../lib/exporters';
import { pickFiles } from '../lib/insert';
import { listSnapshots, addSnapshot, type Snapshot } from '../lib/db';
import { exportPagesPdf } from '../lib/pages';
import { PenSettings } from './PenSettings';
import { installPlatform, promptInstall, useInstall } from '../lib/install';
import { toast } from '../lib/toast';

export function TopBar() {
  const nodes = useWorkspace((s) => s.nodes);
  const current = useWorkspace((s) => s.currentBoardId);
  const sidebarOpen = useWorkspace((s) => s.sidebarOpen);
  const theme = useWorkspace((s) => s.theme);
  const pageCount = useBoard((s) => Object.values(s.elements).filter((e) => e.type === 'page' || e.type === 'pdfpage').length);
  const [dialog, setDialog] = useState<null | 'history' | 'settings' | 'shortcuts' | 'sync' | 'install'>(null);
  const canPrompt = useInstall((s) => s.canPrompt);
  const installed = useInstall((s) => s.installed);
  const install = async () => {
    if (!(await promptInstall())) setDialog('install');
  };
  const path = pathOf(nodes, current);
  useEffect(() => {
    const h = () => setDialog('shortcuts');
    window.addEventListener('ink:shortcuts', h);
    return () => window.removeEventListener('ink:shortcuts', h);
  }, []);

  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-start justify-between gap-3 p-3">
      <div data-overlay className="pointer-events-auto flex min-w-0 items-center gap-1 rounded-xl border border-slate-200 bg-white/95 px-1.5 py-1 shadow-float dark:border-white/10 dark:bg-[#1b1e25]/95">
        {!sidebarOpen && (
          <IconButton title="Open sidebar ( Ctrl+\\ )" onClick={() => useWorkspace.getState().setSidebar(true)}>
            <PanelLeftOpen size={18} />
          </IconButton>
        )}
        <nav className="flex min-w-0 items-center gap-1 px-1.5 text-[13px]" data-testid="breadcrumb">
          {path.map((n, i) => (
            <span key={n.id} className="flex min-w-0 items-center gap-1">
              {i > 0 && <ChevronRight size={13} className="shrink-0 text-slate-300" />}
              <span className={cx('truncate', i === path.length - 1 ? 'font-semibold text-slate-800 dark:text-slate-100' : 'text-slate-500')}>{n.name}</span>
            </span>
          ))}
          {!path.length && <span className="text-slate-500">No board open</span>}
        </nav>
        <SaveIndicator />
      </div>

      <div data-overlay className="pointer-events-auto flex items-center gap-0.5 rounded-xl border border-slate-200 bg-white/95 px-1 py-1 shadow-float dark:border-white/10 dark:bg-[#1b1e25]/95">
        <SyncChip onClick={() => setDialog('sync')} />
        {canPrompt && !installed && (
          <IconButton title="Install Inkspace as an app" onClick={install} testid="install-app">
            <AppWindow size={18} />
          </IconButton>
        )}
        <Menu
          align="right"
          trigger={(open) => (
            <IconButton title="Export & backup" onClick={open} testid="export-menu">
              <Download size={18} />
            </IconButton>
          )}
        >
          {(close) => (
            <>
              <MenuItem icon={<FileImage size={14} />} onClick={() => (close(), exportBoardPng())}>Board as PNG</MenuItem>
              <MenuItem icon={<FileText size={14} />} onClick={() => (close(), exportBoardPdf())}>Board as PDF</MenuItem>
              {pageCount > 0 && (
                <MenuItem icon={<FileDown size={14} />} onClick={() => (close(), exportPagesPdf())}>
                  Pages as PDF ({pageCount})
                </MenuItem>
              )}
              <MenuSep />
              <MenuItem icon={<HardDrive size={14} />} onClick={() => (close(), exportBackup())}>Download full backup</MenuItem>
              <MenuItem icon={<Upload size={14} />} onClick={async () => {
                close();
                const [f] = await pickFiles('.json,application/json', false);
                if (f) await restoreBackup(f);
              }}>Restore from backup…</MenuItem>
              <MenuItem icon={<History size={14} />} onClick={() => (close(), setDialog('history'))}>Version history…</MenuItem>
            </>
          )}
        </Menu>
        <IconButton title={theme === 'dark' ? 'Light mode' : 'Dark mode'} onClick={() => useWorkspace.getState().setTheme(theme === 'dark' ? 'light' : 'dark')} testid="theme">
          {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
        </IconButton>
        <Menu
          align="right"
          trigger={(open) => (
            <IconButton title="More" onClick={open} testid="more-menu">
              <MoreVertical size={18} />
            </IconButton>
          )}
        >
          {(close) => (
            <>
              <MenuItem icon={<Settings size={14} />} onClick={() => (close(), setDialog('settings'))}>Pen, stylus & cursor</MenuItem>
              <MenuItem icon={<Keyboard size={14} />} onClick={() => (close(), setDialog('shortcuts'))} hint="?">Keyboard shortcuts</MenuItem>
              {!installed && (
                <MenuItem icon={<AppWindow size={14} />} onClick={() => (close(), install())}>
                  <span data-testid="menu-install">Install app…</span>
                </MenuItem>
              )}
              <MenuItem icon={<RefreshCw size={14} />} onClick={() => {
                close();
                const st = useBoard.getState();
                st.commit(Object.values(st.elements).filter((e) => e.locked && e.type !== 'pdfpage').map((e) => ({ ...e, locked: false })));
              }}>Unlock all objects</MenuItem>
            </>
          )}
        </Menu>
      </div>
      {dialog === 'history' && <HistoryDialog onClose={() => setDialog(null)} />}
      {dialog === 'settings' && <PenSettings onClose={() => setDialog(null)} />}
      {dialog === 'shortcuts' && <ShortcutsDialog onClose={() => setDialog(null)} />}
      {dialog === 'sync' && <SyncDialog onClose={() => setDialog(null)} />}
      {dialog === 'install' && <InstallDialog onClose={() => setDialog(null)} />}
    </header>
  );
}

function InstallDialog({ onClose }: { onClose: () => void }) {
  const platform = installPlatform();
  const steps =
    platform === 'ios'
      ? [
          'Open Inkspace in Safari (other iPhone/iPad browsers cannot install apps).',
          'Tap the Share button (the square with an arrow pointing up).',
          'Scroll down and tap “Add to Home Screen”, then “Add”.',
        ]
      : platform === 'android'
        ? [
            'Open Inkspace in Chrome (or Samsung Internet / Edge).',
            'Tap the ⋮ menu at the top right.',
            'Tap “Install app” or “Add to Home screen”, then “Install”.',
            'If neither is in the menu, reload the page once and try again.',
          ]
        : [
            'Open Inkspace in Chrome or Edge.',
            'Click the install icon at the right end of the address bar (a monitor with a down arrow), or open the ⋮ menu → “Cast, save and share” → “Install page as app”.',
            'Click “Install”. Inkspace then gets its own window and taskbar icon.',
          ];
  return (
    <Modal title="Install Inkspace" onClose={onClose}>
      <p className="text-[13px] text-slate-600 dark:text-slate-300">Installed, Inkspace opens in its own window, works offline and gets an icon on your {platform === 'desktop' ? 'taskbar' : 'home screen'}.</p>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-[13px] text-slate-700 dark:text-slate-200" data-testid="install-steps">
        {steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      {location.protocol !== 'https:' && location.hostname !== 'localhost' && (
        <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
          This page is open over plain http, so browsers will not install it. Use the https address of your Inkspace site instead.
        </p>
      )}
      <div className="mt-5 flex justify-end">
        <Button onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}

function SaveIndicator() {
  const save = useBoard((s) => s.saveState);
  return (
    <span data-testid="save-state" title="Saved on this device (IndexedDB)" className={cx('ml-1 flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px]', save === 'error' ? 'bg-red-50 text-red-600' : 'text-slate-400')}>
      {save === 'saving' ? <Loader2 size={12} className="animate-spin" /> : save === 'error' ? <AlertTriangle size={12} /> : <Check size={12} />}
      {save === 'saving' ? 'Saving…' : save === 'error' ? 'Save failed – retrying' : 'Saved'}
    </span>
  );
}

function SyncChip({ onClick }: { onClick: () => void }) {
  const { state, pending, needsDrive } = useSync();
  const map = {
    disabled: { icon: <CloudOff size={16} />, text: 'Local only', cls: 'text-slate-500' },
    'signed-out': { icon: <LogIn size={16} />, text: 'Sign in to sync', cls: 'text-brand-600' },
    offline: { icon: <CloudOff size={16} />, text: pending ? `Offline · ${pending} queued` : 'Offline', cls: 'text-amber-600' },
    syncing: { icon: <Loader2 size={16} className="animate-spin" />, text: 'Syncing…', cls: 'text-slate-500' },
    synced: { icon: <Cloud size={16} />, text: needsDrive ? 'Synced · files waiting' : 'Synced', cls: needsDrive ? 'text-amber-600' : 'text-emerald-600' },
    error: { icon: <AlertTriangle size={16} />, text: 'Sync issue', cls: 'text-red-600' },
  }[state];
  return (
    <button onClick={onClick} data-testid="sync-chip" className={cx('flex h-9 items-center gap-1.5 rounded-lg px-2 text-[12px] font-medium hover:bg-slate-100 dark:hover:bg-white/10', map.cls)}>
      {map.icon}
      <span className="hidden sm:inline">{map.text}</span>
    </button>
  );
}

function SyncDialog({ onClose }: { onClose: () => void }) {
  const { state, user, pending, lastSyncedAt, needsDrive, error } = useSync();
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setAuthError(null);
    try {
      await f();
    } catch (e) {
      const msg = (e as Error).message;
      if (!/closed before finishing/.test(msg)) setAuthError(msg);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Sync & account" onClose={onClose}>
      {!firebaseConfigured ? (
        <div className="space-y-3">
          <p>Cloud sync isn't set up, so everything is saved <b>only in this browser</b> (IndexedDB). That's fully functional and free; it just won't appear on your other devices.</p>
          <p>To enable Google sign-in and sync, create a free Firebase project and add its config to <code>.env.local</code> (see README → “Firebase setup”). Use <b>Download full backup</b> regularly until then.</p>
        </div>
      ) : !user ? (
        <div className="space-y-4">
          <p>Sign in with Google to sync notebooks between devices. Strokes go to Cloud Firestore, PDFs and images go to a private “Inkspace Files” folder in your own Google Drive, with the same notebook and board folders as your sidebar.</p>
          <Button primary disabled={busy} onClick={() => run(signIn)}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <LogIn size={16} />} {busy ? 'Waiting for Google window…' : 'Sign in with Google'}
          </Button>
          {authError && <p data-testid="auth-error" className="rounded-lg bg-red-50 p-2.5 text-[12px] text-red-700 dark:bg-red-500/10 dark:text-red-300">{authError}</p>}
          <p className="text-[12px] text-slate-400">Until you sign in, your work is safely saved on this device.</p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            {user.photoURL && <img src={user.photoURL} className="h-10 w-10 rounded-full" alt="" referrerPolicy="no-referrer" />}
            <div>
              <div className="font-medium text-slate-800 dark:text-slate-100">{user.displayName}</div>
              <div className="text-[12px] text-slate-500">{user.email}</div>
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-y-1.5 text-[13px]">
            <dt className="text-slate-500">Status</dt>
            <dd className="font-medium capitalize">{state.replace('-', ' ')}</dd>
            <dt className="text-slate-500">Changes waiting to upload</dt>
            <dd className="font-medium">{pending}</dd>
            <dt className="text-slate-500">Last synced</dt>
            <dd className="font-medium">{lastSyncedAt ? new Date(lastSyncedAt).toLocaleTimeString() : '—'}</dd>
          </dl>
          {authError && <p className="rounded-lg bg-red-50 p-2.5 text-[12px] text-red-700 dark:bg-red-500/10 dark:text-red-300">{authError}</p>}
          {error && <p className="rounded-lg bg-amber-50 p-2.5 text-[12px] text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">{error}</p>}
          {needsDrive && (
            <div className="rounded-lg border border-amber-200 p-3 text-[12px] dark:border-amber-500/30">
              Google only gives the app a Drive key for one hour at a time. Click below to upload/download waiting PDFs and images.
              <Button className="mt-2" disabled={busy} onClick={() => run(async () => (await reconnectDrive(), driveReconnected()))}>
                <HardDrive size={15} /> Reconnect Google Drive
              </Button>
            </div>
          )}
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => run(pushNow)}>
              <RefreshCw size={15} /> Sync now
            </Button>
            <Button disabled={busy} onClick={() => run(async () => (await signOut(), onClose()))}>
              <LogOut size={15} /> Sign out
            </Button>
          </div>
          <p className="text-[12px] text-slate-400">Signing out keeps your notes on this device. Free-tier limits: 20,000 uploads and 50,000 downloads of objects per day.</p>
        </div>
      )}
    </Modal>
  );
}

function HistoryDialog({ onClose }: { onClose: () => void }) {
  const boardId = useBoard((s) => s.boardId);
  const [snaps, setSnaps] = useState<Snapshot[] | null>(null);
  const load = () => boardId && listSnapshots(boardId).then(setSnaps);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardId]);
  return (
    <Modal title="Version history (this device)" onClose={onClose}>
      <p className="mb-3 text-[12px] text-slate-500">A snapshot is taken automatically every 5 minutes while you work (last 25 kept). Restoring is undoable.</p>
      <Button
        className="mb-3"
        onClick={async () => {
          if (!boardId) return;
          await addSnapshot(boardId, Object.values(useBoard.getState().elements));
          void load();
        }}
      >
        Save a snapshot now
      </Button>
      <div className="space-y-1">
        {snaps?.length === 0 && <p className="text-slate-400">No snapshots yet.</p>}
        {snaps?.map((s) => (
          <div key={s.id} className="flex items-center justify-between rounded-lg px-2 py-1.5 hover:bg-slate-50 dark:hover:bg-white/5">
            <span>
              {new Date(s.createdAt).toLocaleString()} <span className="text-slate-400">· {s.count} objects</span>
            </span>
            <Button onClick={() => (restoreSnapshot(s.elements), toast('Version restored – press Ctrl+Z to undo', 'success'), onClose())}>Restore</Button>
          </div>
        ))}
      </div>
    </Modal>
  );
}

const SHORTCUTS: [string, string][] = [
  ['V', 'Select'], ['S', 'Lasso select'], ['H / Space-drag / middle-drag', 'Pan'], ['P', 'Pen'], ['B', 'Pencil'], ['M', 'Highlighter (Shift = straight)'], ['E', 'Eraser'],
  ['L / A', 'Line / Arrow (Shift = snap 45°)'], ['R / O / D', 'Rectangle / Ellipse / Diamond (Shift = square)'], ['T', 'Text'], ['N', 'Sticky note'], ['K', 'Laser pointer'],
  ['Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y', 'Undo / Redo'], ['Ctrl+C / X / V', 'Copy / Cut / Paste (also images & PDFs)'], ['Ctrl+D', 'Duplicate'], ['Ctrl+A', 'Select all'],
  ['Delete / Backspace', 'Delete selection'], ['Arrows (Shift = 10×)', 'Nudge selection'], ['[ / ]', 'Send back / Bring front'], ['Ctrl+wheel / pinch', 'Zoom'], ['Wheel / two fingers', 'Pan'],
  ['Ctrl+0 / Shift+1', 'Reset zoom / Zoom to fit'], ['Ctrl++ / Ctrl+-', 'Zoom in / out'], ['Ctrl+\\', 'Toggle sidebar'], ['← → / ↑ ↓ (nothing selected) / PgUp / PgDn', 'Previous / next page'], ['Home / End', 'First / last page'], ['\\', 'Minimise / expand the toolbar'],
  ['Q', 'Previous tool'], ['1 – 9', 'Colour 1–9 of current tool'], [', / .', 'Thinner / thicker (eraser too)'], ['Esc', 'Deselect / finish typing'], ['Double-click', 'Edit text, sticky or shape label'],
];
function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} wide>
      <div className="grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
        {SHORTCUTS.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-3 border-b border-slate-100 py-1 dark:border-white/5">
            <span className="text-slate-600 dark:text-slate-300">{v}</span>
            <kbd className="whitespace-nowrap rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-white/10 dark:text-slate-300">{k}</kbd>
          </div>
        ))}
      </div>
    </Modal>
  );
}

export function openShortcuts() {
  window.dispatchEvent(new CustomEvent('ink:shortcuts'));
}
