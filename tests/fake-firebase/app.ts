// TEST-ONLY stand-in for firebase/app (used by `INK_FAKE_FIREBASE=1` builds).
export function initializeApp(cfg: unknown) {
  return { name: 'fake', options: cfg };
}
