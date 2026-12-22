/// <reference types="vitest/config" />
import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { buildKeys } from './scripts/signingKeys.mjs'

// The keys this build trusts (signed-web-app D3, D11): the official keys, or
// the public half of WEB_SIGNING_KEY. Built into the service worker, which
// trusts them on first use, and into the page, which names official ones.
const signing = buildKeys()
const meteorStable = process.env.VITE_METEOR_STABLE === '1'

const METEOR_BOOT_CSS = [
  ':root{--mtb-bg:#f3f7ff;--mtb-fg:#131926;--mtb-sub:#596882;--mtb-track:#dbe7f8;--mtb-bar:#1871ee}',
  'html[data-theme="dark"]{--mtb-bg:#10141d;--mtb-fg:#f5f8ff;--mtb-sub:#aab6cc;--mtb-track:#253047;--mtb-bar:#4d94ff}',
  '@media(prefers-color-scheme:dark){html:not([data-theme="light"]){--mtb-bg:#10141d;--mtb-fg:#f5f8ff;--mtb-sub:#aab6cc;--mtb-track:#253047;--mtb-bar:#4d94ff}}',
  '.mt-boot-splash{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;background:var(--mtb-bg);color:var(--mtb-fg);font:500 14px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;-webkit-font-smoothing:antialiased;z-index:9}',
  '.mt-boot-orb{display:inline-grid;place-items:center;width:46px;height:46px;border-radius:50%;background:radial-gradient(ellipse at 40% 45%,#fff 2%,#d9eaff 23%,transparent 45%),conic-gradient(from 215deg,#79c3ff,#a7f8ff 17%,#91c0ff 30%,#8173fc 48%,#e7aaff 68%,#ffb9c3 80%,#93a5ff 93%,#79c3ff);box-shadow:inset .5px 1px 1.5px #fffb,0 4px 14px #5b8ee23b}',
  '.mt-boot-orb i{display:block;width:44%;height:44%;background:#fff;clip-path:polygon(50% 0,56% 25%,62% 36%,75% 44%,100% 50%,75% 56%,63% 63%,56% 75%,50% 100%,44% 75%,37% 63%,25% 56%,0 50%,25% 44%,37% 37%,44% 25%)}',
  '.mt-boot-title{font-size:17px;font-weight:670;letter-spacing:-.35px}',
  '.mt-boot-bar{position:relative;display:block;width:min(208px,60vw);height:4.5px;border-radius:99px;background:var(--mtb-track);overflow:hidden}',
  '.mt-boot-bar i{position:absolute;inset:0 auto 0 0;width:44%;border-radius:99px;background:linear-gradient(90deg,var(--mtb-bar),#7aaeff);animation:mt-boot-slide 1.25s ease-in-out infinite}',
  '.mt-boot-sub{font-size:12.5px;color:var(--mtb-sub)}',
  '@keyframes mt-boot-slide{0%{transform:translateX(-105%)}100%{transform:translateX(235%)}}',
  '@media(prefers-reduced-motion:reduce){.mt-boot-bar i{width:62%;animation:none}}',
].join('')

const METEOR_BOOT_HTML =
  '<div class="mt-boot-splash" data-testid="meteor-boot-splash" role="status" aria-label="正在加载流星日程">' +
  '<span class="mt-boot-orb" aria-hidden="true"><i></i></span>' +
  '<strong class="mt-boot-title">流星日程</strong>' +
  '<span class="mt-boot-bar" aria-hidden="true"><i></i></span>' +
  '<span class="mt-boot-sub">正在加载最新界面…</span>' +
  '</div>'

// Replace only the built assets. Standard OpenTodo and the task share page keep their defaults.
function meteorIdentity(): Plugin {
  return {
    name: 'meteor-installation',
    apply: 'build',
    transformIndexHtml(html, ctx) {
      if (ctx.path !== '/index.html') return html
      return html.replace('<html lang="en">', '<html lang="zh-CN">')
        .replace(
          'content="width=device-width, initial-scale=1, viewport-fit=cover"',
          'content="width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1, user-scalable=no"',
        )
        .replace('<title>OpenTodo</title>', '<title>流星日程</title>')
        .replace('OpenTodo: your tasks, your server. Open-source, local-first task manager.', '用一句话整理今天的安排，手机与电脑随时同步。')
        .replace('#047857', '#397cf0')
        .replace('#0d0e10', '#10141d')
        .replace('<meta name="mobile-web-app-capable" content="yes" />', '<meta name="mobile-web-app-capable" content="yes" /><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />')
        .replace('</head>', `<style id="mt-boot-style">${METEOR_BOOT_CSS}</style></head>`)
        .replace('<div id="root"></div>', `<div id="root">${METEOR_BOOT_HTML}</div>`)
    },
    writeBundle(options) {
      const dir = options.dir ?? ''
      const from = path.resolve(import.meta.dirname, '../deploy/meteor')
      for (const [name, file] of Object.entries({
        'apple-touch-icon.png': 'icons/icon-180.png', 'favicon.svg': 'identity.svg',
        'pwa-192.png': 'icons/icon-192.png', 'pwa-512.png': 'icons/icon-512.png',
        'pwa-maskable-512.png': 'icons/maskable-512.png',
      })) fs.copyFileSync(path.join(from, file), path.join(dir, name))
    },
  }
}

// The production bundle is written into the Go module so it can be embedded in
// the single binary (see internal/web/web.go).
/**
 * The task page (task-pages D8) is not the app: no web app manifest and no service
 * worker registration in t.html, so a guest's browser never installs or precaches
 * the app. The PWA plugin adds both to every page; this takes them out of that one.
 */
function taskPageWithoutPwa(): Plugin {
  return {
    name: 'opentodo-task-page-without-pwa',
    enforce: 'post',
    // After everything is written: the PWA plugin adds its tags late in the build.
    writeBundle(options) {
      const file = path.join(options.dir ?? '', 't.html')
      if (!fs.existsSync(file)) return
      const html = fs.readFileSync(file, 'utf8')
        .replace(/<link rel="manifest"[^>]*>/g, '')
        .replace(/<script id="vite-plugin-pwa:register-sw"[^>]*><\/script>/g, '')
      fs.writeFileSync(file, html)
    },
  }
}

export default defineConfig({
  define: {
    __APP_KEYS__: JSON.stringify(signing.keys.map((k: { spki: string }) => k.spki)),
    __OFFICIAL_KEYS__: JSON.stringify(signing.official),
  },
  plugins: [
    react(),
    taskPageWithoutPwa(),
    ...(meteorStable ? [meteorIdentity()] : []),
    tailwindcss(),
    VitePWA({
      // Our own worker (OpenSpec attachments D9, signed-web-app): it installs
      // the app from the signed file list (scripts/app-manifest.mjs, whose
      // install/lazy rule matches the globs below) and handles the share
      // sheet's POST with files. The Workbox-format list is still injected, as
      // data for the Android apps that read it from sw.js (signed-web-app D6).
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectRegister: 'script-defer',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'pwa-maskable-512.png'],
      manifest: {
        name: meteorStable ? '流星日程' : 'OpenTodo',
        short_name: meteorStable ? '流星日程' : 'OpenTodo',
        description: meteorStable ? '一句话安排日程，手机和电脑同步。' : 'Your tasks, your server. Open-source, local-first task manager.',
        lang: meteorStable ? 'zh-CN' : 'en',
        ...(meteorStable ? { theme_color: '#397cf0' } : { theme_color: '#047857' }),
        // The dark canvas (DARK_BAR in src/ui/tokens/accents.ts): a manifest has one splash
        // colour, and a bright flash on a phone in dark mode is worse than a dark splash
        // before a light app. appearance.test.ts pins it to DARK_BAR.
        background_color: '#0d0e10',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        // OpenSpec share-capture and attachments D9: the installed app is offered in
        // the system share sheet, files included. The service worker (src/sw.ts)
        // answers the POST offline and hands the files to /share through IndexedDB.
        share_target: {
          action: '/share',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            title: 'title', text: 'text', url: 'url',
            files: [{ name: 'files', accept: ['image/*', 'application/pdf', 'text/*', 'audio/*', 'video/*', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.zip'] }],
          },
        },
        // voice-notes-capture D4: a long press on the installed app's icon offers New voice note.
        shortcuts: [{ name: meteorStable ? '新建语音笔记' : 'New voice note', short_name: meteorStable ? '语音笔记' : 'Voice note', url: '/notes?record=1', icons: [{ src: '/pwa-192.png', sizes: '192x192', type: 'image/png' }] }],
        // Rendered from web/src/ui/icons/brand.svg by scripts/brand-icons.mjs (sidebar-v2
        // D3). The paths stay, so installed apps pick up a new mark by content; the
        // maskable icon fills its square, the mark inside the safe zone.
        icons: [
          { src: '/pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
          { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      injectManifest: {
        // Precache only the built assets. The worker has deliberately no runtime
        // caching: nothing under /api/ (in particular the live event stream
        // /api/v1/sync/events) may ever be served from or stored in a cache.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,md}'],
        // The map (task-locations D5) is not precached: it needs the network for
        // its tiles anyway, and a device with maps off should never download it.
        globIgnores: ['**/MapView-*', '**/maplibre-gl-worker-*', 't.html', '**/assets/t-*'],
        // The in-app help (every docs page, one lazy chunk) is precached so it reads
        // offline. It passed Workbox's default limit of 2 MiB per file on 2026-11-13,
        // and a file over the limit fails the build instead of being left out.
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        // A classic worker: no module syntax, so every browser that runs the app runs it.
        rollupFormat: 'iife',
      },
    }),
  ],
  build: {
    outDir: '../internal/web/dist',
    // Kept false so internal/web/dist/.gitkeep survives; `npm run build` removes the
    // previous hashed assets first, so old bundles never pile up in the embed.
    emptyOutDir: false,
    sourcemap: false,
    // Dynamic imports: the optional Vim layer (vim-keybindings), the note document
    // code lib/richtext (Yjs) and the notes editor (ProseMirror), both
    // collaborative-rich-text. All are precached by the service worker, so the
    // preload helper would only add bytes to the main chunk; skip it.
    modulePreload: false,
    rollupOptions: {
      // The task page (task-pages D8) is its own small document: no app shell, no
      // local database, no editor. The server serves t.html for /t/<secret>.
      input: { main: 'index.html', t: 't.html' },
      // An interface catalogue is named lang-<code>-<hash>.js (precache-device-language
      // D1), so the signed list can tell it from the aisle vocabularies, which share
      // their file names: the worker installs a catalogue only once the device uses it.
      output: {
        chunkFileNames: (chunk) => (/\/src\/locales\/[a-z]{2,3}(-[A-Za-z]+)?\.json$/.test(chunk.facadeModuleId ?? '') ? 'assets/lang-[name]-[hash].js' : 'assets/[name]-[hash].js'),
      },
    },
  },
  server: {
    port: 5173,
    // changeOrigin stays false: the API's cross-site check compares Origin with Host,
    // and the browser's Origin is this dev server (localhost:5173).
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: false },
      '/healthz': { target: 'http://localhost:8080', changeOrigin: false },
    },
  },
  test: {
    environment: 'node',
    setupFiles: ['./src/test-setup.ts'],
    // Interaction tests seed IndexedDB and render whole screens; with every core
    // busy (parallel workers) a few take seconds. Conditions are awaited with
    // waitFor (ui/test-utils, 10 s), so the cap only has to catch a hang
    // (web-lint-and-test-hygiene).
    testTimeout: 30_000,
    // After-hooks run in the order they are declared: the shared teardown of
    // test-setup.ts first, while a file's own mocks still answer, then the file's.
    sequence: { hooks: 'list' },
    // Floating and zoned dates are pinned in UTC, as CI runs (planView's zoned due,
    // the "Calendars as of" time): a developer's own zone must not change results.
    env: { TZ: 'UTC' },
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.mjs'],
    // Scale tests (2,000 rows) run alone in their own run, `npm run test:perf`
    // (vitest.perf.config.ts): inside the parallel pool they raced every other file
    // for the CPU and timed out under load (test audit F4). Contract tests need the
    // server binary: `npm run test:contract` (vitest.contract.config.ts).
    exclude: [...configDefaults.exclude, 'src/**/*.perf.test.{ts,tsx}', 'src/**/*.contract.test.ts'],
    // Token tests read index.css as text (src/ui/tokens); other CSS stays stubbed.
    css: { include: [/index\.css/] },
  },
})
