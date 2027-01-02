import { ArrowRight, Check, Cpu, Gauge, HardDrive, Laptop, MapPin, MessageCircle, Monitor, Search, ShieldCheck, Truck, Wrench } from 'lucide-react'
import { Link } from 'react-router-dom'
import { BrandIcon } from './BrandIcon'
import { CatalogPreview } from './Catalog'
import { assets, maintenanceReel, profiles, WA_COMPUTADORA, WA_EQUIPO, WA_GENERAL, WA_LAPTOP, WA_SERVICIO, whatsappLink } from './site'

const highlights = [
  { Icon: Truck, title: 'Pickup coordinado', description: 'Quepos, La Inmaculada y Manuel Antonio. Consultá cobertura.' },
  { Icon: Laptop, title: 'Equipos reacondicionados', description: 'Venta en línea y envíos nacionales.' },
  { Icon: MessageCircle, title: 'Atención directa', description: 'Consultas y cotizaciones por WhatsApp.' },
  { Icon: ShieldCheck, title: 'Garantía comercial', description: 'Según el servicio o equipo.' },
]

const equipment = [
  { Icon: Laptop, title: 'Laptops', description: 'Para estudio, productividad y trabajo.', link: WA_LAPTOP },
  { Icon: Monitor, title: 'Computadoras', description: 'Para tu hogar, oficina o negocio.', link: WA_COMPUTADORA },
]

const homeServices = [
  { Icon: Wrench, title: 'Mantenimiento', description: 'Limpieza interna y cambio de pasta térmica.' },
  { Icon: Gauge, title: 'Optimización', description: 'Ajustes del sistema según el estado del equipo.' },
  { Icon: Cpu, title: 'Reparación y hardware', description: 'Memoria, SSD, teclados y componentes.' },
  { Icon: Monitor, title: 'Software', description: 'Windows, Office y programas con licencia válida.' },
]

const services = [
  { Icon: Wrench, title: 'Mantenimiento', description: 'Limpieza interna, cambio de pasta térmica y revisión general del equipo.' },
  { Icon: Gauge, title: 'Optimización', description: 'Revisión y ajustes del sistema según el estado y la capacidad del equipo.' },
  { Icon: HardDrive, title: 'Cambio de SSD', description: 'Sustitución o ampliación del almacenamiento según compatibilidad.' },
  { Icon: Cpu, title: 'Ampliación de RAM', description: 'Evaluamos la compatibilidad y las opciones de memoria disponibles.' },
  { Icon: Monitor, title: 'Instalación de Windows', description: 'Instalación y configuración de Windows 10 u 11 según compatibilidad y con licencia válida.' },
  { Icon: Search, title: 'Diagnóstico', description: 'Identificación inicial de fallas y explicación de las opciones de reparación.' },
]

const social = [
  { brand: 'instagram', label: 'Instagram', url: profiles.instagram, copy: 'Equipos, novedades y contenido de Charly Tech Lab.', handle: '@charly.techlab' },
  { brand: 'facebook', label: 'Facebook', url: profiles.facebook, copy: 'Publicaciones y actualizaciones del negocio.', handle: 'Charly Tech Lab' },
  { brand: 'tiktok', label: 'TikTok', url: profiles.tiktok, copy: 'Trabajos reales y consejos de mantenimiento.', handle: '@charly.techlab' },
] as const

export function WebHomePage() {
  return (
    <div className="home-revision">
      <section className="premium-stage">
        <div className="home-width premium-hero">
          <div className="premium-copy">
            <p className="premium-local"><MapPin className="i" aria-hidden="true" /> Equipos y servicio técnico en Quepos</p>
            <h1>Equipos <br className="premium-break" /><em>reacondicionados</em><br className="premium-break" /> y servicio técnico.</h1>
            <p>Encontrá tu próxima laptop o computadora para trabajar, estudiar y disfrutar. También cuidamos el equipo que ya tenés, con servicio técnico y pickup coordinado.</p>
            <div className="editorial-actions">
              <Link className="editorial-btn solid" to="/equipos">Ver equipos</Link>
              <Link className="editorial-btn border" to="/pickup">Solicitá pickup</Link>
            </div>
          </div>
          <figure className="premium-image">
            <img className="hero-original-photo" src={assets.hero} alt="Cambio de teclado de una laptop Dell Latitude realizado por Charly Tech Lab"
              width={620} height={1100} decoding="async" fetchPriority="high" />
            <figcaption>Trabajo real de Charly Tech Lab · Dell Latitude 5490</figcaption>
          </figure>
        </div>
        <div className="premium-benefits">
          <div className="home-width home-benefits" aria-label="Nuestra forma de trabajo">
            {highlights.map(({ Icon, title, description }) => (
              <div key={title}><Icon className="i" aria-hidden="true" /><div><strong>{title}</strong><span>{description}</span></div></div>
            ))}
          </div>
        </div>
      </section>
      <div className="home-width home-main">
        <section className="home-section equipment-priority" aria-labelledby="equipos-priority-title">
          <div className="home-section-head"><h2 id="equipos-priority-title">Equipos reacondicionados</h2><Link className="home-link" to="/equipos">Ver catálogo</Link></div>
          <div className="equipment-lead">
            <div className="equipment-choices">
              {equipment.map(({ Icon, title, description, link }) => (
                <article className="equipment-category" key={title}>
                  <div className="equipment-category-body">
                    <div className="equipment-icon"><Icon className="i" aria-hidden="true" /></div>
                    <h3>{title}</h3><p>{description}</p>
                    <a className="equipment-action" href={link} target="_blank" rel="noopener noreferrer"><BrandIcon brand="whatsapp" /> Consultar {title.toLowerCase()}</a>
                  </div>
                </article>
              ))}
            </div>
            <div className="equipment-assist">
              <div className="equipment-availability"><MessageCircle className="i" aria-hidden="true" /> Atención personalizada</div>
              <h3>Encontrá el equipo adecuado.</h3>
              <p>Contanos qué necesitás y tu presupuesto. Te orientamos sobre las opciones disponibles.</p>
              <a className="editorial-btn solid" href={WA_EQUIPO} target="_blank" rel="noopener noreferrer"><BrandIcon brand="whatsapp" /> Consultar por WhatsApp</a>
            </div>
          </div>
          <p className="catalog-note"><ShieldCheck className="i" aria-hidden="true" /> Cada equipo indica su disponibilidad en el catálogo.</p>
          <CatalogPreview />
        </section>
        <section className="home-section service-home">
          <div className="home-section-head"><h2>Servicios técnicos</h2><Link className="home-link" to="/servicios">Ver todos los servicios</Link></div>
          <div className="home-service-grid">
            {homeServices.map(({ Icon, title, description }) => (
              <Link className="home-service" key={title} to="/servicios">
                <Icon className="i" aria-hidden="true" /><span><b>{title}</b><small>{description}</small></span>
              </Link>
            ))}
          </div>
        </section>
        <section className="premium-pickup">
          <div className="home-pickup-copy">
            <p className="pickup-kicker">Recogida y entrega</p>
            <h2>Tu equipo va y vuelve.</h2>
            <p>La atención es digital. Coordinamos el traslado de tu computadora y realizamos el trabajo en nuestro taller privado.</p>
            <Link className="editorial-btn solid" to="/pickup">Coordinar recogida</Link>
          </div>
          <div className="pickup-steps-mini">
            <div><BrandIcon brand="whatsapp" /><span>Completá tu solicitud y enviala por WhatsApp</span></div>
            <div><Truck className="i" aria-hidden="true" /><span>Confirmamos cobertura, costo y horario</span></div>
            <div><Check className="i" aria-hidden="true" /><span>Coordinamos la entrega de tu equipo</span></div>
          </div>
        </section>
        <section className="premium-work">
          <figure className="work-lower-image">
            <img src={assets.maintenance} alt="Interior de una computadora durante un mantenimiento de Charly Tech Lab"
              width={618} height={1100} loading="lazy" decoding="async" />
          </figure>
          <div className="work-lower-copy">
            <h2>Conocé cómo trabajamos.</h2>
            <p>Un vistazo al mantenimiento completo: desarme, limpieza interna, cambio de pasta térmica y revisión de temperaturas.</p>
            <div className="reel-platforms" role="group" aria-label="Ver el reel en tu red preferida">
              {maintenanceReel.map(({ brand, label, url }) => (
                <a key={brand} className="editorial-btn border" href={url} target="_blank" rel="noopener noreferrer"
                  aria-label={'Ver el reel de mantenimiento en ' + label}><BrandIcon brand={brand} />{label}</a>
              ))}
            </div>
          </div>
        </section>
        <section className="google-trust">
          <div className="google-trust-copy">
            <div className="google-trust-mark"><BrandIcon brand="google" /></div>
            <div><h2>Encontranos también en Google.</h2><p>Consultá nuestro perfil. Si ya conocés nuestro trabajo, podés compartir tu experiencia.</p></div>
          </div>
          <div className="google-trust-actions">
            <a className="editorial-btn solid" href={profiles.google} target="_blank" rel="noopener noreferrer">Ver perfil en Google</a>
            <a className="editorial-btn border" href={profiles.reviews} target="_blank" rel="noopener noreferrer">Dejá una reseña</a>
          </div>
        </section>
        <section className="home-warranty">
          <ShieldCheck className="i" aria-hidden="true" /><div><h2>Garantía comercial</h2><p>Consultá las condiciones de tu servicio o equipo.</p></div>
          <Link className="editorial-btn border" to="/garantias">Ver condiciones</Link>
        </section>
        <section className="home-social">
          <div><h2>Seguinos en redes.</h2><p>Trabajos reales, consejos y novedades.</p></div>
          <div>{social.map(({ brand, label, url }) => (
            <a key={brand} href={url} target="_blank" rel="noopener noreferrer"><BrandIcon brand={brand} /> {label}</a>
          ))}</div>
        </section>
      </div>
    </div>
  )
}

export function WebServiciosPage() {
  return (
    <div className="page-width">
      <section className="page-intro">
        <p className="eyebrow">Servicio técnico en Quepos</p>
        <h1>Que tu equipo vuelva a dar <span className="grad-text">lo mejor.</span></h1>
        <p>Mantenimiento de computadoras y reparación de laptops en Quepos y alrededores. Coordinamos recogida y entrega por WhatsApp en Quepos, Manuel Antonio y La Inmaculada, según cobertura.</p>
      </section>
      <div className="service-grid">
        {services.map(({ Icon, title, description }) => (
          <article className="service" key={title}>
            <div className="service-mark"><Icon className="i" aria-hidden="true" /></div><h2>{title}</h2><p>{description}</p>
          </article>
        ))}
      </div>
      <section className="split-cta">
        <div><p className="eyebrow">Antes de reparar</p><h2>Te explicamos qué encontramos.</h2><p>La consulta inicial por WhatsApp es gratuita. El diagnóstico, los repuestos, las licencias y el transporte se cotizan por separado cuando corresponda.</p></div>
        <div className="editorial-actions">
          <Link className="editorial-btn solid" to="/pickup">Solicitá pickup</Link>
          <a className="editorial-btn border" href={WA_SERVICIO} target="_blank" rel="noopener noreferrer"><BrandIcon brand="whatsapp" /> Consultar servicio</a>
        </div>
      </section>
    </div>
  )
}

export function WebGarantiasPage() {
  return (
    <div className="page-width">
      <section className="page-intro">
        <p className="eyebrow">Respaldo Charly Tech Lab</p>
        <h1>Comprar con confianza también es saber <span className="grad-text">qué pasa después.</span></h1>
        <p>La cobertura comercial empieza desde la entrega. La constancia de cada venta o servicio detalla su alcance y vigencia.</p>
      </section>
      <div className="warranty-cards">
        <article className="warranty-card featured">
          <div className="warranty-card-top"><span className="warranty-symbol"><Laptop className="i" aria-hidden="true" /></span><span className="warranty-tag">Equipos vendidos</span></div>
          <div className="warranty-duration">6 <small>meses</small></div>
          <h2>Garantía comercial en equipos</h2>
          <p>Informamos el estado y los defectos conocidos antes de la compra. La constancia digital identifica el equipo y su cobertura.</p>
        </article>
        <article className="warranty-card">
          <div className="warranty-card-top"><span className="warranty-symbol"><Wrench className="i" aria-hidden="true" /></span><span className="warranty-tag">Servicios técnicos</span></div>
          <div className="warranty-duration">3 <small>meses</small></div>
          <h2>Mantenimiento y hardware</h2>
          <p>La cobertura corresponde al trabajo realizado y se documenta por servicio. Los trabajos de software y afines tienen una cobertura comercial de <strong>30 días hábiles</strong>.</p>
        </article>
      </div>
      <section className="warranty-explainer">
        <div><p className="eyebrow">Evaluación individual</p><h2>¿Qué sucede si aparece una falla?</h2><p>Escribinos para coordinar la recepción del equipo. Te pediremos la constancia y revisaremos si la falla corresponde al trabajo o equipo cubierto.</p></div>
        <div className="warranty-steps">
          <div><b>Contacto</b><span>Contanos qué sucede y compartí tu constancia si la tenés a mano.</span></div>
          <div><b>Revisión</b><span>Documentamos el estado y evaluamos técnicamente la falla.</span></div>
          <div><b>Respuesta</b><span>Te explicamos los hallazgos y la solución que corresponda.</span></div>
        </div>
      </section>
      <section className="split-cta">
        <div><h2>¿Ya tenés un certificado?</h2><p>Usá el enlace que aparece en tu certificado para verificarlo. Si tenés dudas sobre la cobertura, consultanos por WhatsApp.</p></div>
        <a className="btn primary" href={whatsappLink('Hola, quisiera consultar sobre la garantía de Charly Tech Lab.')} target="_blank" rel="noopener noreferrer"><BrandIcon brand="whatsapp" /> Consultar garantía</a>
      </section>
      <p className="warranty-disclaimer">Información general sobre la cobertura comercial. Consultá las condiciones específicas en tu certificado.</p>
    </div>
  )
}

export function WebNosotrosPage() {
  return (
    <div className="page-width">
      <section className="page-intro">
        <p className="eyebrow">Conocé Charly Tech Lab</p>
        <h1>Tecnología, explicada <span className="grad-text">sin enredos.</span></h1>
        <p>Somos un emprendimiento tecnológico de Quepos, Puntarenas. Vendemos laptops y computadoras reacondicionadas y ofrecemos mantenimiento y reparación de equipos.</p>
      </section>
      <div className="about-box">
        <section className="about-copy">
          <h2>Comprar tecnología debería sentirse sencillo.</h2>
          <p>Queremos que sepás qué estás comprando, qué opciones tenés y qué necesita realmente tu equipo. Te explicamos su estado, sus especificaciones y su disponibilidad, y te recomendamos opciones según el uso que le vas a dar y tu presupuesto.</p>
          <p>Atendemos en línea y coordinamos envíos de equipos a todo Costa Rica. Para mantenimiento o reparación, podés consultar el pickup local y acordar la recogida y la entrega por WhatsApp.</p>
          <a className="btn primary" href={WA_GENERAL} target="_blank" rel="noopener noreferrer"><BrandIcon brand="whatsapp" /> Conversemos</a>
        </section>
        <section className="about-card">
          <div className="eyebrow">Nuestra forma de trabajar</div>
          <h2>Claro desde el primer mensaje.</h2>
          <p>Escuchamos lo que necesitás, revisamos las opciones y te explicamos el siguiente paso antes de avanzar.</p>
        </section>
      </div>
    </div>
  )
}

export function WebContactoPage() {
  return (
    <div className="page-width">
      <section className="page-intro">
        <p className="eyebrow">Contacto</p>
        <h1>Estamos para <span className="grad-text">ayudarte.</span></h1>
        <p>Consultas sobre equipos, disponibilidad, servicios técnicos o pickup. Elegí el canal que te quede más cómodo.</p>
      </section>
      <div className="contact-grid">
        <article className="contact-card">
          <div className="service-mark social-mark"><BrandIcon brand="whatsapp" /></div><h2>WhatsApp</h2><p>Consultas, cotizaciones y coordinación.</p>
          <a className="text-link" href={WA_GENERAL} target="_blank" rel="noopener noreferrer">Escribir al 7013-4952 <ArrowRight className="i" aria-hidden="true" /></a>
        </article>
        {social.map(({ brand, label, url, copy, handle }) => (
          <article className="contact-card" key={brand}>
            <div className="service-mark social-mark"><BrandIcon brand={brand} /></div><h2>{label}</h2><p>{copy}</p>
            <a className="text-link" href={url} target="_blank" rel="noopener noreferrer" aria-label={label + ' de Charly Tech Lab'}>{handle} <ArrowRight className="i" aria-hidden="true" /></a>
          </article>
        ))}
        <article className="contact-card">
          <div className="service-mark social-mark"><BrandIcon brand="google" /></div><h2>Google Business</h2><p>Consultá nuestro perfil y compartí tu experiencia.</p>
          <div className="google-contact-actions">
            <a className="text-link" href={profiles.google} target="_blank" rel="noopener noreferrer">Ver perfil</a>
            <a className="text-link" href={profiles.reviews} target="_blank" rel="noopener noreferrer">Dejá una reseña</a>
          </div>
        </article>
        <article className="contact-card">
          <div className="service-mark"><MapPin className="i" aria-hidden="true" /></div>
          <h2>Zona de atención</h2><p>Quepos, Puntarenas, Costa Rica. Consultá la cobertura para recogida y entrega.</p>
          <Link className="text-link" to="/pickup">Consultar pickup <ArrowRight className="i" aria-hidden="true" /></Link>
        </article>
      </div>
    </div>
  )
}
