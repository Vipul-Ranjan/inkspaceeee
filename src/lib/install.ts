import { create } from 'zustand';

/** Chrome / Edge / Samsung Internet's install event (not in the TS DOM lib). */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type InstallPlatform = 'ios' | 'android' | 'desktop';

interface InstallState {
  /** The browser offered an install prompt we can show from our own button. */
  canPrompt: boolean;
  /** Running as the installed app (or just installed). */
  installed: boolean;
}

export const useInstall = create<InstallState>(() => ({
  canPrompt: false,
  installed: isStandalone(),
}));

let deferred: BeforeInstallPromptEvent | null = null;

export function isStandalone() {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function installPlatform(): InstallPlatform {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; a Mac with a touch screen is an iPad
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

/** Show the browser's install dialog. Returns false when the browser has not offered one (show instructions instead). */
export async function promptInstall() {
  if (!deferred) return false;
  const e = deferred;
  deferred = null;
  useInstall.setState({ canPrompt: false });
  await e.prompt();
  const { outcome } = await e.userChoice;
  if (outcome === 'accepted') useInstall.setState({ installed: true });
  return true;
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep it for our own "Install app" button
    deferred = e as BeforeInstallPromptEvent;
    useInstall.setState({ canPrompt: true });
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    useInstall.setState({ canPrompt: false, installed: true });
  });
}
