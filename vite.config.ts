import react from '@vitejs/plugin-react'
import { createReadStream, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

/**
 * Lead lists, buyer packs and research workbooks hold real people's names, phones and mailing
 * addresses. They used to live in `public/`, which Vite copies into every build — so the
 * production site served them to anyone who asked, with no sign-in (found 2026-10-04).
 *
 * They now live in `private-data/` and are served ONLY by the local dev and preview servers,
 * at the same URLs the app already fetches. A build never contains them, so a deployed site
 * answers 404 and the app's loaders fall back to "no bundled lists" (they already treat a
 * missing manifest as empty). The practice workspace (VITE_WDW_PRACTICE=1) gets none of it:
 * its banner promises made-up data only.
 */
const PRIVATE_DATA_DIR = fileURLToPath(new URL('./private-data', import.meta.url))
const PRIVATE_DATA_ROUTES = ['/campaigns/', '/buyer-packs/', '/workspaces/']
const CONTENT_TYPES: Record<string, string> = {
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

function localPrivateData(): Plugin {
  const serve = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = decodeURIComponent((req.url ?? '').split('?')[0])
    if (process.env.VITE_WDW_PRACTICE === '1' || !PRIVATE_DATA_ROUTES.some((r) => path.startsWith(r))) {
      return next()
    }
    const file = resolve(join(PRIVATE_DATA_DIR, path))
    // Never step outside private-data/, whatever the URL says.
    if (!file.startsWith(PRIVATE_DATA_DIR + sep)) return next()
    try {
      if (!statSync(file).isFile()) return next()
    } catch {
      return next()
    }
    res.setHeader('Content-Type', CONTENT_TYPES[extname(file)] ?? 'application/octet-stream')
    res.setHeader('Cache-Control', 'no-store')
    createReadStream(file).pipe(res)
  }
  return {
    name: 'wdw-local-private-data',
    configureServer: (server) => { server.middlewares.use(serve) },
    configurePreviewServer: (server) => { server.middlewares.use(serve) },
  }
}

/**
 * Ports are pinned, not negotiated.
 *
 * This app keeps everything in IndexedDB, which the browser scopes to the ORIGIN. A server
 * that quietly moves to the next free port hands you a different origin, and a different
 * origin is an empty database — first-use setup, restore from backup, start again. So every
 * server here binds one fixed port and fails loudly if it is taken, rather than drifting.
 *
 *   4173  dev server (HMR)   — the working origin; this is where the data lives
 *   4175  practice workspace — `./practice.sh`: made-up leads, no cloud, a phone that never rings
 *   4180  preview (built)    — for checking a production bundle, deliberately separate
 *   4190  Playwright         — see playwright.config.ts; never touches the working origin
 *
 * 4173 is conventionally Vite's *preview* port, and it is the dev server here on purpose:
 * that origin already holds the operating dataset, and moving the dev server to the data is
 * cheaper and safer than migrating the data to the dev server.
 */
export default defineConfig({
  plugins: [react(), localPrivateData()],
  // Vercel serves the build at the origin root. Routing is hash-based, so direct links do not
  // require a server rewrite rule and a reload never loses the current screen.
  base: '/',
  server: {
    port: 4173,
    strictPort: true,
  },
  preview: {
    port: 4180,
    strictPort: true,
  },
})
