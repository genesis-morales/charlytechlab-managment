import { assets, profiles } from './site'

export const pageMetadata = {
  '/': {
    title: 'Equipos reacondicionados y servicio técnico en Quepos',
    description: 'Charly Tech Lab vende laptops y computadoras reacondicionadas con envíos en Costa Rica. Ofrece mantenimiento y reparación en Quepos con pickup coordinado.',
  },
  '/equipos': {
    title: 'Laptops y computadoras reacondicionadas en Costa Rica',
    description: 'Consultá equipos reacondicionados de Charly Tech Lab con fotografías, precios en colones, disponibilidad, garantía comercial y envíos nacionales.',
  },
  '/servicios': {
    title: 'Mantenimiento y reparación de laptops en Quepos',
    description: 'Mantenimiento de computadoras, diagnóstico, cambios de SSD, ampliación de RAM e instalación de Windows. Pickup coordinado en Quepos y zonas cercanas.',
  },
  '/pickup': {
    title: 'Recogida y entrega de computadoras en Quepos',
    description: 'Prepará una solicitud de pickup por WhatsApp para Quepos, Manuel Antonio, La Inmaculada u otra zona cercana. Confirmamos cobertura, costo y horario con vos.',
  },
  '/garantias': {
    title: 'Garantías de equipos y servicios técnicos',
    description: 'Conocé la cobertura comercial según el equipo vendido o el servicio realizado y cómo verificar tu certificado de Charly Tech Lab.',
  },
  '/nosotros': {
    title: 'Sobre Charly Tech Lab',
    description: 'Conocé nuestro negocio en Quepos, Puntarenas. Venta en línea de computadoras reacondicionadas y servicio técnico local con recogida coordinada.',
  },
  '/contacto': {
    title: 'Contacto, WhatsApp y redes',
    description: 'Consultá a Charly Tech Lab por WhatsApp sobre equipos, servicio técnico y pickup. Encontrá nuestros perfiles oficiales y reseñas en Google.',
  },
}

export type PublicPath = keyof typeof pageMetadata

const blockedRobots = 'noindex, nofollow, noarchive'
export const headStart = '<!-- seo:start -->'
export const headEnd = '<!-- seo:end -->'

export function publicPath(pathname: string): PublicPath | undefined {
  const path = pathname.replace(/\/+$/, '') || '/'
  return Object.prototype.hasOwnProperty.call(pageMetadata, path) ? path as PublicPath : undefined
}

function escapeMarkup(value: string) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] ?? character)
}

function structuredData(path: PublicPath, origin: string) {
  const business = origin + '/#charly-tech-lab'
  const site = origin + '/#sitio-web'
  const url = new URL(path, origin).href
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': business,
        name: 'Charly Tech Lab',
        description: 'Venta de laptops y computadoras reacondicionadas con envíos en Costa Rica y servicio técnico local con recogida coordinada.',
        url: origin + '/',
        logo: new URL(assets.logo, origin).href,
        telephone: '+50670134952',
        areaServed: { '@type': 'Country', name: 'Costa Rica' },
        sameAs: [profiles.instagram, profiles.facebook, profiles.tiktok, profiles.google],
      },
      {
        '@type': 'WebSite',
        '@id': site,
        url: origin + '/',
        name: 'Charly Tech Lab',
        inLanguage: 'es-CR',
        publisher: { '@id': business },
      },
      {
        '@type': path === '/contacto' ? 'ContactPage' : path === '/nosotros' ? 'AboutPage' : 'WebPage',
        '@id': url + '#pagina',
        url,
        name: pageMetadata[path].title,
        description: pageMetadata[path].description,
        inLanguage: 'es-CR',
        isPartOf: { '@id': site },
        about: { '@id': path === '/servicios' || path === '/pickup' ? origin + '/servicios#servicio-tecnico' : business },
      },
      ...(path === '/' || path === '/servicios' || path === '/pickup' ? [{
        '@type': 'Service',
        '@id': origin + '/servicios#servicio-tecnico',
        name: 'Mantenimiento y reparación de computadoras',
        serviceType: 'Mantenimiento y reparación de laptops y computadoras con pickup coordinado',
        url: origin + '/servicios',
        provider: { '@id': business },
        areaServed: 'Quepos, Puntarenas, Costa Rica. Consultar cobertura en Manuel Antonio y La Inmaculada.',
      }] : []),
    ],
  }
}

export function buildPublicHead(pathname: string, origin?: string) {
  const path = publicPath(pathname)
  const metadata = path ? pageMetadata[path] : undefined
  const title = metadata ? metadata.title + ' | Charly Tech Lab' :
    pathname === '/garantias/verificar' ? 'Verificar certificado | Charly Tech Lab' :
    pathname === '/404' ? 'Página no encontrada | Charly Tech Lab' : 'Charly Tech Lab'
  const tag = (name: string, value: string, property = false) =>
    '<meta data-public-head ' + (property ? 'property' : 'name') + '="' + name + '" content="' + escapeMarkup(value) + '">'
  const entries = ['<title data-public-head>' + escapeMarkup(title) + '</title>']
  if (metadata) entries.push(tag('description', metadata.description))
  entries.push(tag('robots', path && origin ? 'index, follow, max-image-preview:large' : blockedRobots))

  if (metadata) {
    entries.push(
      tag('og:title', title, true),
      tag('og:description', metadata.description, true),
      tag('og:type', 'website', true),
      tag('og:site_name', 'Charly Tech Lab', true),
      tag('og:locale', 'es_CR', true),
    )
  }

  if (path && origin) {
    const url = new URL(path, origin).href
    entries.push(
      '<link data-public-head rel="canonical" href="' + escapeMarkup(url) + '">',
      tag('og:url', url, true),
      tag('og:image', new URL(assets.hero, origin).href, true),
      tag('og:image:alt', 'Cambio de teclado de una laptop Dell Latitude realizado por Charly Tech Lab', true),
      '<script data-public-head type="application/ld+json">' + JSON.stringify(structuredData(path, origin)).replace(/</g, '\\u003c') + '</script>',
    )
  }

  return entries.join('\n')
}
