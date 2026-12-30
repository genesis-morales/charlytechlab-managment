import { useEffect } from 'react'
import { Link, Route, useLocation } from 'react-router-dom'
import { WebEquiposPage } from './Catalog'
import { PublicLayout } from './Layout'
import { WebPickupPage } from './Pickup'
import { buildPublicHead } from './seo'
import { WebContactoPage, WebGarantiasPage, WebHomePage, WebNosotrosPage, WebServiciosPage } from './WebPages'

export const publicRoutes = {
  '/': WebHomePage,
  '/equipos': WebEquiposPage,
  '/servicios': WebServiciosPage,
  '/pickup': WebPickupPage,
  '/garantias': WebGarantiasPage,
  '/nosotros': WebNosotrosPage,
  '/contacto': WebContactoPage,
}

export function publicRouteElements() {
  return Object.entries(publicRoutes).map(([path, Page]) => (
    <Route key={path} path={path} element={<PublicLayout><Page /></PublicLayout>} />
  ))
}

export function PublicNotFound() {
  return (
    <PublicLayout>
      <div className="page-width">
        <section className="page-intro" data-public-not-found>
          <h1>Página no encontrada</h1>
          <p>Podés volver al inicio o consultar nuestro catálogo de equipos.</p>
          <div className="editorial-actions">
            <Link className="editorial-btn solid" to="/">Volver al inicio</Link>
            <Link className="editorial-btn border" to="/equipos">Ver equipos</Link>
          </div>
        </section>
      </div>
    </PublicLayout>
  )
}

export function RouteMetadata() {
  const { pathname } = useLocation()

  useEffect(() => {
    const configuredOrigin = document.querySelector<HTMLMetaElement>('meta[name="public-site-origin"]')?.content
    const origin = configuredOrigin === window.location.origin ? configuredOrigin : undefined
    if (document.documentElement.dataset.seoPath === pathname && configuredOrigin === origin) return
    const pagePath = document.querySelector('[data-public-not-found]') ? '/404' : pathname
    document.head.querySelectorAll('[data-public-head]').forEach(node => node.remove())
    document.head.insertAdjacentHTML('beforeend', buildPublicHead(pagePath, origin))
    document.documentElement.dataset.seoPath = pathname
  }, [pathname])

  return null
}
