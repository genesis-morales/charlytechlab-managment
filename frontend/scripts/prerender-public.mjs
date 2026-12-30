import { mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = new URL('../dist/', import.meta.url)

function productionOrigin() {
  const vercelEnvironment = process.env.VERCEL_ENV
  if (process.env.PUBLIC_SITE_INDEXABLE !== '1' || (vercelEnvironment && vercelEnvironment !== 'production')) return
  const configuredURL = process.env.PUBLIC_SITE_URL ?? ''
  const url = URL.canParse(configuredURL) ? new URL(configuredURL) : undefined
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' ||
    url.search || url.hash || !url.hostname.includes('.') || url.hostname.endsWith('.vercel.app') ||
    url.hostname.endsWith('.chatgpt.site')) {
    throw new Error('PUBLIC_SITE_URL debe ser el origen HTTPS del dominio oficial de Charly Tech Lab.')
  }
  return url.origin
}

const escape = value => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character])

const origin = productionOrigin()
const template = await readFile(new URL('index.html', output), 'utf8')
const compiled = await build({
  configFile: false,
  root,
  css: { postcss: { plugins: [] } },
  esbuild: { jsx: 'automatic' },
  ssr: { noExternal: ['react-router-dom', 'react-router', 'cookie', 'set-cookie-parser'] },
  build: {
    ssr: 'src/web/prerender.tsx',
    write: false,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
})
const renderer = compiled.output.find(chunk => chunk.type === 'chunk' && chunk.isEntry)
if (!renderer) throw new Error('Vite no generó el código para renderizar las rutas públicas.')

const cache = join(root, 'node_modules', '.cache')
await mkdir(cache, { recursive: true })
const temporary = await mkdtemp(join(cache, 'public-prerender-'))
const entry = join(temporary, 'render.mjs')

try {
  await writeFile(entry, renderer.code)
  const { buildPublicHead, headStart, headEnd, paths, renderPublicPage } =
    await import(pathToFileURL(entry).href)
  const start = template.indexOf(headStart)
  const end = template.indexOf(headEnd, start)
  if (start === -1 || end === -1 || !template.includes('<div id="root"></div>')) {
    throw new Error('La plantilla de Vite perdió los marcadores de prerenderizado.')
  }

  const verification = process.env.PUBLIC_SITE_GOOGLE_VERIFICATION
  const configuration = origin ? [
    '<meta name="public-site-origin" content="' + escape(origin) + '">',
    ...(verification ? ['<meta name="google-site-verification" content="' + escape(verification) + '">'] : []),
  ].join('\n') : ''

  const render = (path, staticBody) => {
    const html = template.slice(0, start) + buildPublicHead(path, origin) + '\n' + configuration + template.slice(end + headEnd.length)
    const withPath = html.replace('<html lang="es">', '<html lang="es" data-seo-path="' + path + '">')
    return staticBody ? withPath.replace('<div id="root"></div>', () =>
      '<div id="root" data-prerendered="' + path + '">' + renderPublicPage(path) + '</div>') : withPath
  }

  const pages = paths.map(path => ({
    name: path === '/' ? 'index.html' : path.slice(1) + '.html',
    html: render(path, true),
  }))
  pages.push({ name: '404.html', html: render('/404', true) })
  pages.push({ name: 'app-shell.html', html: render('/app-shell', false) })
  await Promise.all(pages.map(({ name, html }) => writeFile(new URL(name, output), html)))

  const robots = 'User-agent: *\nDisallow: /api/\n' + (origin ? 'Sitemap: ' + origin + '/sitemap.xml\n' : '')
  await writeFile(new URL('robots.txt', output), robots)
  if (origin) {
    const entries = paths.map(path => '  <url><loc>' + escape(new URL(path, origin).href) + '</loc></url>')
    const sitemap = '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + entries.join('\n') + '\n</urlset>\n'
    await writeFile(new URL('sitemap.xml', output), sitemap)
  } else {
    await rm(new URL('sitemap.xml', output), { force: true })
  }
  console.log('HTML inicial generado para ' + paths.length + ' rutas públicas. Indexación ' + (origin ? 'habilitada para el dominio oficial.' : 'desactivada.'))
} finally {
  await rm(entry, { force: true })
  await rmdir(temporary)
}
