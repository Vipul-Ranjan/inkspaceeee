import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import './lib/install'; // catch the browser's install prompt before the app finishes loading
import { useWorkspace } from './store/workspace';
import { startSync, useSync } from './lib/sync';
import { installClipboard } from './lib/clipboard';
import { toast } from './lib/toast';

window.addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  if (/QuotaExceeded/i.test(String(e.reason))) toast('This device is out of storage space – download a backup and free some space.', 'error', 10000);
});

installClipboard();
// handy for debugging from DevTools: __inkspace.board.getState()
(window as unknown as Record<string, unknown>).__inkspace = { board: (await import('./store/board')).useBoard, workspace: useWorkspace, sync: useSync, live: (await import('./canvas/liveStore')).useLive };
useWorkspace
  .getState()
  .init()
  .then(() => startSync())
  .catch((e) => {
    console.error(e);
    toast('Could not open local storage: ' + (e as Error).message, 'error', 10000);
  });

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
