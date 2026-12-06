import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const root = path.dirname(fileURLToPath(import.meta.url))

// Marketing pages are plain HTML. Shared header and footer live in partials/
// and are inlined wherever a page writes
//   <!-- @include partials/header.html active="product" -->
// `active` marks the matching nav item with aria-current="page".
const INCLUDE_RE = /<!--\s*@include\s+([\w./-]+)(?:\s+active="([\w-]*)")?\s*-->/g

function includePartials() {
    return {
        name: 'alignsolar-include-partials',
        transformIndexHtml: {
            order: 'pre',
            handler(html) {
                return html.replace(INCLUDE_RE, (_match, file, active) => {
                    let partial = fs.readFileSync(path.resolve(root, file), 'utf8').trim()
                    if (active) {
                        partial = partial.replace(`data-nav="${active}"`, `data-nav="${active}" aria-current="page"`)
                    }
                    return partial
                })
            },
        },
        configureServer(server) {
            // Reload the open page when a partial changes, since it is inlined at request time.
            server.watcher.add(path.resolve(root, 'partials'))
            server.watcher.on('change', (file) => {
                if (file.includes(`${path.sep}partials${path.sep}`)) {
                    server.ws.send({ type: 'full-reload', path: '*' })
                }
            })
        },
    }
}

// Dev-server routing that matches vercel.json: clean marketing URLs
// (/calculator -> calculator.html) and the app at /app, /login, /signup and
// customer links /p/<token>. The app itself reads window.location, so only
// the internal request path changes here.
const APP_PATHS = new Set(['/app', '/login', '/signup'])

function devRouting() {
    return {
        name: 'alignsolar-dev-routing',
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                const url = new URL(req.url || '/', 'http://localhost')
                const pathname = url.pathname
                let target = null

                if (APP_PATHS.has(pathname.replace(/\/$/, '')) || pathname.startsWith('/app/') || pathname.startsWith('/p/')) {
                    target = '/app/index.html'
                } else {
                    const page = pathname.match(/^\/([a-z0-9-]+)\/?$/)
                    if (page && fs.existsSync(path.resolve(root, `${page[1]}.html`))) {
                        target = `/${page[1]}.html`
                    }
                }

                if (target) {
                    req.url = target + url.search
                }
                next()
            })
        },
    }
}

export default defineConfig({
    plugins: [react(), includePartials(), devRouting()],
    server: {
        // Listen on the local network too, so phones on the same Wi-Fi can open
        // customer links like http://<this-PC-IP>:5173/p/<token>.
        host: true,
        proxy: {
            '/api': {
                target: 'http://127.0.0.1:8000',
                changeOrigin: true,
            },
        },
    },
    build: {
        rollupOptions: {
            input: {
                home: path.resolve(root, 'index.html'),
                product: path.resolve(root, 'product.html'),
                solutions: path.resolve(root, 'solutions.html'),
                pricing: path.resolve(root, 'pricing.html'),
                calculator: path.resolve(root, 'calculator.html'),
                'sample-proposal': path.resolve(root, 'sample-proposal.html'),
                faq: path.resolve(root, 'faq.html'),
                notFound: path.resolve(root, '404.html'),
                app: path.resolve(root, 'app/index.html'),
            },
        },
    },
})
