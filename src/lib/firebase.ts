import { initializeApp, type FirebaseApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth, signInWithPopup, signOut as fbSignOut, type Auth, type User } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';

const cfg = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
};
export const OWNER_EMAIL = (import.meta.env.VITE_OWNER_EMAIL as string | undefined)?.trim().toLowerCase() || '';

export const firebaseConfigured = !!(cfg.apiKey && cfg.authDomain && cfg.projectId && cfg.appId);

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let fs: Firestore | null = null;

export function fb() {
  if (!firebaseConfigured) return null;
  if (!app) {
    app = initializeApp(cfg as Required<typeof cfg>);
    auth = getAuth(app);
    fs = getFirestore(app);
  }
  return { app: app!, auth: auth!, db: fs! };
}

/** Only drive.file: the app can see files it created itself – nothing else in your Drive. */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

const TOKEN_KEY = 'ink.driveToken';
/**
 * Google OAuth access tokens live ~1 hour and a browser app can't renew them silently. The token is kept in
 * localStorage until it expires so it survives closing/reopening the tab or installed app within that hour.
 * It is tied to the signed-in account and only grants drive.file (files this app created itself).
 */
export function getDriveToken(): string | null {
  try {
    sessionStorage.removeItem(TOKEN_KEY); // older builds kept it here
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
    const uid = auth?.currentUser?.uid;
    if (t && t.exp > Date.now() + 60_000 && (!uid || !t.uid || t.uid === uid)) return t.token;
    if (t) localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
  return null;
}
function saveDriveToken(token: string, uid: string) {
  localStorage.setItem(TOKEN_KEY, JSON.stringify({ token, uid, exp: Date.now() + 55 * 60_000 }));
}
export function clearDriveToken() {
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
}

export async function signIn(hintEmail?: string): Promise<User> {
  const f = fb();
  if (!f) throw new Error('Firebase is not configured');
  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_SCOPE);
  // Reconnecting for the same account: hint it so Google can close the window by itself (consent already given).
  provider.setCustomParameters(hintEmail ? { login_hint: hintEmail } : { prompt: 'select_account' });
  let res;
  try {
    res = await signInWithPopup(f.auth, provider);
  } catch (e) {
    throw new Error(explainAuthError(e));
  }
  if (OWNER_EMAIL && res.user.email?.toLowerCase() !== OWNER_EMAIL) {
    await fbSignOut(f.auth);
    throw new Error(`This workspace is private to ${OWNER_EMAIL}.`);
  }
  const cred = GoogleAuthProvider.credentialFromResult(res);
  if (cred?.accessToken) saveDriveToken(cred.accessToken, res.user.uid);
  return res.user;
}

/** Turn Firebase auth error codes into a plain instruction for fixing them. */
export function explainAuthError(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  const host = location.hostname;
  switch (code) {
    case 'auth/unauthorized-domain':
      return `This site (${host}) isn't allowed to sign in yet. Firebase console → Authentication → Settings → Authorized domains → Add domain → ${host}`;
    case 'auth/popup-blocked':
      return 'The browser blocked the Google sign-in popup. Allow popups for this site (icon at the right of the address bar) and click Sign in again.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Sign-in window was closed before finishing.';
    case 'auth/operation-not-allowed':
      return 'Google sign-in is switched off. Firebase console → Authentication → Sign-in method → Google → Enable.';
    case 'auth/invalid-api-key':
    case 'auth/api-key-not-valid.-please-pass-a-valid-api-key.':
      return 'The Firebase API key is wrong. Re-copy VITE_FIREBASE_API_KEY from Project settings (and the GitHub secret, if deployed).';
    case 'auth/configuration-not-found':
    case 'auth/invalid-auth-domain':
      return 'Firebase Authentication isn\'t set up for this project, or VITE_FIREBASE_AUTH_DOMAIN is wrong (it should be <project-id>.firebaseapp.com).';
    case 'auth/network-request-failed':
      return 'No connection to Google. Check your internet connection and try again.';
    case 'auth/internal-error':
      return 'Google sign-in couldn\'t start (auth/internal-error). Usual causes: an ad/tracker blocker or Brave Shields blocking apis.google.com – allow it for this site; your Gmail isn\'t a Test user, or the drive.file scope is missing (Google Cloud → OAuth consent screen); or a wrong value in the Firebase config.';
    default:
      return `Sign-in failed${code ? ` (${code})` : ''}: ${(e as Error)?.message ?? e}`;
  }
}

/**
 * Re-run the Google popup only to refresh the Drive access token. Must be called directly from a click
 * (before any other await), otherwise the browser blocks the popup.
 */
export async function reconnectDrive() {
  const email = fb()?.auth.currentUser?.email ?? undefined;
  const user = await signIn(email);
  if (!getDriveToken()) throw new Error('Google did not grant Drive access – tick the Google Drive box in the Google window and try again.');
  return user;
}

/** Make sure there is a Drive token, opening the Google window if needed. Call first thing in a click handler. */
export async function ensureDriveAccess() {
  if (getDriveToken()) return;
  await reconnectDrive();
}

export async function signOut() {
  clearDriveToken();
  const f = fb();
  if (f) await fbSignOut(f.auth);
}
