import { Menu, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { BrandIcon } from './BrandIcon'
import { assets, profiles, WA_GENERAL } from './site'
import './web.css'

const navigation = [
  ['/', 'Inicio'],
  ['/equipos', 'Equipos'],
  ['/servicios', 'Servicios'],
  ['/pickup', 'Pickup'],
  ['/garantias', 'Garantía'],
  ['/nosotros', 'Nosotros'],
] as const

function Brand() {
  return (
    <Link className="brand" to="/" aria-label="Charly Tech Lab, inicio">
      <span className="brand-mark brand-mascot">
        <img src={assets.logo} alt="" width={108} height={192} />
      </span>
      <span>
        <span className="brand-name">Charly<span>Tech Lab</span></span>
        <small>TECNOLOGÍA CON CRITERIO</small>
      </span>
    </Link>
  )
}

function Navbar() {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [open])

  return (
    <>
      <div className="topline">Quepos, Costa Rica · Envíos nacionales de equipos</div>
      <header>
        <div className="nav">
          <Brand />
          <button type="button" ref={button} className="menu-toggle" aria-label={open ? 'Cerrar menú' : 'Abrir menú'}
            aria-controls="navegacion-publica" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <X className="i" aria-hidden="true" /> : <Menu className="i" aria-hidden="true" />}
            <span className="menu-label">Menú</span>
          </button>
          <nav className={open ? 'navlinks open' : 'navlinks'} id="navegacion-publica" aria-label="Navegación principal">
            {navigation.map(([path, label]) => (
              <NavLink key={path} to={path} end={path === '/'} onClick={() => setOpen(false)}>{label}</NavLink>
            ))}
            <NavLink className="mobile-contact" to="/contacto" onClick={() => setOpen(false)}>
              <BrandIcon brand="whatsapp" /> Contacto
            </NavLink>
          </nav>
          <div className="nav-actions">
            <NavLink className="btn primary small" to="/contacto"><BrandIcon brand="whatsapp" /> Contacto</NavLink>
          </div>
        </div>
      </header>
    </>
  )
}

function Footer() {
  return (
    <footer>
      <div className="footer-inner">
        <div>
          <Brand />
          <p className="footer-summary">Equipos, mantenimiento y soluciones tecnológicas con atención cercana.</p>
        </div>
        <div>
          <h2>Explorar</h2>
          <div className="footer-links">
            {navigation.slice(1).map(([path, label]) => <Link key={path} to={path}>{label}</Link>)}
          </div>
        </div>
        <div>
          <h2>Contacto</h2>
          <div className="footer-links footer-social">
            <a href={WA_GENERAL} target="_blank" rel="noopener noreferrer"><BrandIcon brand="whatsapp" /> WhatsApp</a>
            <a href={profiles.instagram} target="_blank" rel="noopener noreferrer"><BrandIcon brand="instagram" /> Instagram</a>
            <a href={profiles.facebook} target="_blank" rel="noopener noreferrer"><BrandIcon brand="facebook" /> Facebook</a>
            <a href={profiles.tiktok} target="_blank" rel="noopener noreferrer"><BrandIcon brand="tiktok" /> TikTok</a>
            <a href={profiles.google} target="_blank" rel="noopener noreferrer"><BrandIcon brand="google" /> Google Business</a>
          </div>
        </div>
        <div>
          <h2>Zona de atención</h2>
          <p>Quepos, Puntarenas<br />Costa Rica</p>
          <Link to="/contacto">Escribinos</Link>
        </div>
      </div>
      <div className="footer-bottom">
        <small>© 2026 Charly Tech Lab. Todos los derechos reservados.</small>
        <small className="credit">Desarrollado por <a href="https://genesismorales.dev" target="_blank" rel="noopener noreferrer">Genesis Morales</a></small>
      </div>
    </footer>
  )
}

export function PublicLayout({ children }: { children: ReactNode }) {
  const { pathname, hash } = useLocation()
  const lastPath = useRef(pathname)
  const main = useRef<HTMLElement>(null)

  useEffect(() => {
    const changedPage = lastPath.current !== pathname
    lastPath.current = pathname
    if (hash) {
      document.getElementById(hash.slice(1))?.scrollIntoView()
    } else if (changedPage) {
      window.scrollTo({ top: 0, behavior: 'instant' })
      main.current?.focus({ preventScroll: true })
    }
  }, [pathname, hash])

  return (
    <div className="public-site">
      <a className="public-skip" href="#contenido-publico">Saltar al contenido</a>
      <Navbar key={pathname} />
      <main id="contenido-publico" ref={main} tabIndex={-1}>{children}</main>
      <Footer />
      <a className="wa-float" href={WA_GENERAL} target="_blank" rel="noopener noreferrer" aria-label="Escribinos por WhatsApp">
        <BrandIcon brand="whatsapp" /><span>Escribinos</span>
      </a>
    </div>
  )
}
