// TEST-ONLY stand-in for firebase/auth: a fixed Google account, no popup.
type User = { uid: string; email: string; displayName: string; photoURL: string | null };
const listeners = new Set<(u: User | null) => void>();
const KEY = 'fake.auth.user';
const current = (): User | null => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    return null;
  }
};
export function getAuth() {
  return {
    fake: true,
    get currentUser() {
      return current();
    },
  };
}
export class GoogleAuthProvider {
  addScope() {}
  setCustomParameters(p: Record<string, string>) {
    (window as unknown as { __fakePopupParams?: unknown }).__fakePopupParams = p;
  }
  static credentialFromResult() {
    return { accessToken: 'fake-drive-token' };
  }
}
export async function signInWithPopup() {
  const w = window as unknown as { __fakePopups?: number };
  w.__fakePopups = (w.__fakePopups ?? 0) + 1;
  const user: User = { uid: 'vivek-uid', email: 'vivek@example.com', displayName: 'Vivek', photoURL: null };
  localStorage.setItem(KEY, JSON.stringify(user));
  setTimeout(() => listeners.forEach((l) => l(user)), 0);
  return { user };
}
export async function signOut() {
  localStorage.removeItem(KEY);
  listeners.forEach((l) => l(null));
}
export function onAuthStateChanged(_auth: unknown, cb: (u: User | null) => void) {
  listeners.add(cb);
  setTimeout(() => cb(current()), 0);
  return () => listeners.delete(cb);
}
