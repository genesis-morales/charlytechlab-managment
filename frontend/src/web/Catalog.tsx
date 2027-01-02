import { AlertCircle, ArrowDown, ArrowRight, ChevronLeft, ChevronRight, Laptop, Monitor, RefreshCw, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { usePublicProducts, type PublicProduct } from '../api/public'
import { BrandIcon } from './BrandIcon'
import { WA_COMPUTADORA, WA_EQUIPO, WA_LAPTOP, whatsappLink } from './site'

const money = new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC', maximumFractionDigits: 0 })
const filters = [
  { value: 'todos', label: 'Todos', status: undefined },
  { value: 'disponibles', label: 'Disponibles', status: 'AVAILABLE' },
  { value: 'proximamente', label: 'Próximamente', status: 'COMING_SOON' },
] as const

function ProductCard({ product }: { product: PublicProduct }) {
  const photo = product.photos?.[0]?.url
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null)
  const available = product.status === 'AVAILABLE'

  return (
    <article className="catalog-product">
      <div className="catalog-photo">
        {photo && failedPhoto !== photo ? (
          <img src={photo} alt={product.title} loading="lazy" decoding="async" onError={() => setFailedPhoto(photo)} />
        ) : (
          <span className="photo-placeholder"><Laptop aria-hidden="true" /> Fotografía no disponible</span>
        )}
        <span className={available ? 'stock-status available' : 'stock-status upcoming'}>{available ? 'Disponible' : 'Próximamente'}</span>
      </div>
      <div className="catalog-product-body">
        <h3>{product.title}</h3>
        {product.displaySpecs && (
          <ul className="catalog-specs" aria-label="Especificaciones">
            {Object.entries(product.displaySpecs).slice(0, 4).map(([key, value]) => <li key={key}>{value}</li>)}
          </ul>
        )}
        <div className="catalog-product-actions">
          <strong>{money.format(Number(product.askingPriceCRC))}</strong>
          {available && (
            <a href={whatsappLink('Hola, quisiera consultar por este equipo de Charly Tech Lab: ' + product.title)}
              aria-label={'Consultar por ' + product.title + ' en WhatsApp'} className="editorial-btn solid" target="_blank" rel="noopener noreferrer">
              <BrandIcon brand="whatsapp" /> Consultar
            </a>
          )}
        </div>
      </div>
    </article>
  )
}

interface CatalogResultsProps {
  result: ReturnType<typeof usePublicProducts>
  filtered?: boolean
  outOfRange?: boolean
  resetPage?: string
}

function CatalogResults(props: CatalogResultsProps) {
  const { result, filtered, outOfRange } = props
  let emptyHeading = ''
  if (result.isSuccess && result.data.data.length === 0) {
    if (outOfRange) emptyHeading = 'No hay equipos en esta página.'
    else if (filtered) emptyHeading = 'No hay equipos con esta disponibilidad.'
    else emptyHeading = 'Aún no hay equipos publicados.'
  }

  return (
    <>
      <p className="sr-only" role="status">{emptyHeading}</p>
      <CatalogResultsContent {...props} emptyHeading={emptyHeading} />
    </>
  )
}

function CatalogResultsContent({ result, filtered, outOfRange, resetPage, emptyHeading }: CatalogResultsProps & { emptyHeading: string }) {
  if (result.isPending) return <p className="catalog-progress" role="status">Cargando equipos…</p>

  if (result.isError) return (
    <div className="stock-empty" role="alert">
      <span className="stock-empty-icon"><AlertCircle className="i" aria-hidden="true" /></span>
      <div>
        <h3>No pudimos cargar los equipos</h3>
        <p>Intentá de nuevo o consultanos por WhatsApp.</p>
        <div className="inventory-buttons catalog-next">
          <button type="button" className="editorial-btn border" onClick={() => { void result.refetch() }} disabled={result.isFetching}>
            <RefreshCw className="i" aria-hidden="true" /> {result.isFetching ? 'Consultando…' : 'Volver a intentar'}
          </button>
          <a className="editorial-btn solid" href={WA_EQUIPO} target="_blank" rel="noopener noreferrer"><BrandIcon brand="whatsapp" /> Consultar disponibilidad</a>
        </div>
      </div>
    </div>
  )

  if (emptyHeading) return (
    <div className="stock-empty">
      <span className="stock-empty-icon"><Laptop className="i" aria-hidden="true" /></span>
      <div>
        <h3>{emptyHeading}</h3>
        <p>{outOfRange || filtered
          ? 'Podés consultar disponibilidad y opciones por WhatsApp.'
          : 'Cuando publiquemos un equipo, acá vas a encontrar su precio, especificaciones y fotografías reales. Mientras tanto, podés consultarnos por WhatsApp.'}</p>
        <div className="inventory-buttons catalog-next">
          {outOfRange && resetPage && <Link className="editorial-btn border" to={resetPage}>Ir a la primera página</Link>}
          <a className="editorial-btn solid" href={WA_EQUIPO} target="_blank" rel="noopener noreferrer"><BrandIcon brand="whatsapp" /> Consultar</a>
        </div>
      </div>
    </div>
  )

  return (
    <div className="catalog-grid" aria-busy={result.isFetching}>
      {result.data.data.map((product) => <ProductCard key={product.id} product={product} />)}
    </div>
  )
}

export function CatalogPreview() {
  const result = usePublicProducts({ limit: 6 })
  return (
    <>
      <CatalogResults result={result} />
      {(result.data?.meta.total ?? 0) > 6 && (
        <Link className="editorial-btn border catalog-next" to="/equipos">Ver todos los equipos <ArrowRight className="i" aria-hidden="true" /></Link>
      )}
    </>
  )
}

export function WebEquiposPage() {
  const [searchParams] = useSearchParams()
  const filter = filters.find(({ value }) => value === searchParams.get('estado')) ?? filters[0]
  const requestedPage = Number(searchParams.get('pagina') ?? 1)
  const page = Number.isInteger(requestedPage) && requestedPage > 0 && requestedPage <= 1_000_000 ? requestedPage : 1
  const result = usePublicProducts({ page, status: filter.status })
  const metadata = result.data?.meta

  function catalogPath(nextPage: number, nextFilter: string = filter.value) {
    const next = new URLSearchParams(searchParams)
    if (nextFilter === 'todos') next.delete('estado')
    else next.set('estado', nextFilter)
    if (nextPage === 1) next.delete('pagina')
    else next.set('pagina', String(nextPage))
    const query = next.toString()
    return query ? '/equipos?' + query : '/equipos'
  }

  return (
    <section className="page-width inventory-view">
      <div className="inventory-intro">
        <div>
          <p className="inventory-kicker">Charly Tech Lab · Venta en línea</p>
          <h1>Equipos reacondicionados.</h1>
          <p>Laptops y computadoras para estudio, trabajo y uso diario. Consultá las opciones disponibles con atención personalizada y envíos nacionales en Costa Rica.</p>
          <div className="inventory-intro-actions">
            <a className="editorial-btn solid" href={WA_EQUIPO} target="_blank" rel="noopener noreferrer"><BrandIcon brand="whatsapp" /> Consultar disponibilidad</a>
            <a className="catalog-jump" href="#catalogo">Ver catálogo y filtros <ArrowDown className="i" aria-hidden="true" /></a>
          </div>
        </div>
      </div>
      <div className="inventory-head"><h2 id="catalogo" tabIndex={-1}>Catálogo</h2><span>Precios en colones</span></div>
      <nav className="catalog-filter-bar" aria-labelledby="catalog-filter-label">
        <p id="catalog-filter-label">Filtrar por disponibilidad</p>
        <div className="catalog-filters">
          {filters.map(({ value, label }) => (
            <Link key={value} to={catalogPath(1, value)} aria-current={filter.value === value ? 'true' : undefined}>{label}</Link>
          ))}
        </div>
      </nav>
      {metadata && !result.isError && metadata.total > 0 && page <= metadata.pages && (
        <p className="catalog-count" role="status">
          {metadata.total} {metadata.total === 1 ? 'equipo' : 'equipos'} · Página {page} de {metadata.pages}
        </p>
      )}
      <CatalogResults result={result} filtered={filter.status !== undefined} outOfRange={page > 1} resetPage={catalogPath(1)} />
      {metadata && !result.isError && metadata.total > 0 && (metadata.pages > 1 || page > 1) && (
        <nav className="catalog-pagination" aria-label="Páginas del catálogo">
          {page > 1 && <Link to={catalogPath(page - 1)} className="editorial-btn border"><ChevronLeft className="i" aria-hidden="true" /> Anterior</Link>}
          {page < metadata.pages && <Link to={catalogPath(page + 1)} className="editorial-btn border">Siguiente <ChevronRight className="i" aria-hidden="true" /></Link>}
        </nav>
      )}
      <section className="inventory-help">
        <div><h2>¿Qué tipo de equipo buscás?</h2><p>Te ayudamos a elegir una computadora según el uso que necesitás y tu presupuesto.</p></div>
        <div className="inventory-buttons">
          <a className="editorial-btn border" href={WA_LAPTOP} target="_blank" rel="noopener noreferrer"><Laptop className="i" aria-hidden="true" /> Consultar laptops</a>
          <a className="editorial-btn border" href={WA_COMPUTADORA} target="_blank" rel="noopener noreferrer"><Monitor className="i" aria-hidden="true" /> Consultar computadoras</a>
        </div>
      </section>
      <section className="home-warranty inventory-warranty">
        <ShieldCheck className="i" aria-hidden="true" /><div><h2>Garantía comercial</h2><p>Consultá la cobertura antes de adquirir tu equipo.</p></div>
        <Link className="editorial-btn border" to="/garantias">Ver condiciones</Link>
      </section>
    </section>
  )
}
