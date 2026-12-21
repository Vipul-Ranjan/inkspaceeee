import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// BASE_PATH is set by the GitHub Actions workflow to "/<repo-name>/".
// Locally it is "/".
const base = process.env.BASE_PATH || '/';

// TEST-ONLY: `INK_FAKE_FIREBASE=1` swaps the Firebase SDK for in-repo stand-ins (tests/fake-firebase)
// so two-device sync can be tested without Google. Normal builds are unaffected.
const fake = process.env.INK_FAKE_FIREBASE === '1';
const fakeAlias = fake
  ? [
      { find: /^firebase\/app$/, replacement: fileURLToPath(new URL('./tests/fake-firebase/app.ts', import.meta.url)) },
      { find: /^firebase\/auth$/, replacement: fileURLToPath(new URL('./tests/fake-firebase/auth.ts', import.meta.url)) },
      { find: /^firebase\/firestore$/, replacement: fileURLToPath(new URL('./tests/fake-firebase/firestore.ts', import.meta.url)) },
    ]
  : [];

export default defineConfig({
  base,
  resolve: { alias: fakeAlias },
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        id: base,
        name: 'Inkspace – Personal Workspace',
        short_name: 'Inkspace',
        description: 'Private infinite notebook and whiteboard',
        theme_color: '#4f46e5',
        background_color: '#f8fafc',
        display: 'standalone',
        start_url: base,
        scope: base,
        icons: [
          // regenerate with `node scripts/generate-icons.cjs` after changing public/icon.svg
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,mjs,woff2}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: base + 'index.html',
      },
    }),
  ],
  build: { chunkSizeWarningLimit: 2000, target: 'es2022' },
});
