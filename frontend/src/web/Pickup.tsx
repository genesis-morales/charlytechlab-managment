import { useRef, useState, type FormEvent } from 'react'
import { BrandIcon } from './BrandIcon'
import { whatsappLink } from './site'

const zones = ['La Inmaculada', 'Quepos', 'Manuel Antonio', 'Otra zona (sujeta a cotización)']
const devices = ['Laptop', 'Computadora de escritorio', 'Mini PC / All-in-One']
const services = [
  'Mantenimiento preventivo',
  'Optimización',
  'Ampliación de RAM / cambio de SSD',
  'Instalación de Windows, Office o programas',
  'Reparación / cambio de componentes',
  'Diagnóstico (no sé qué tiene mi equipo)',
  'Varios servicios / otra consulta',
]

const steps = [
  { title: 'Enviás tu solicitud', description: 'Completá tu tarjeta y enviala por WhatsApp.' },
  { title: 'Confirmamos la recogida', description: 'Revisamos cobertura, disponibilidad, costo y horario de recolección.' },
  { title: 'Recibís tu equipo', description: 'Coordinamos la devolución y te contamos qué trabajo se hizo.' },
]

const pickupWhatsApp = whatsappLink('Hola, quisiera consultar por el servicio de pickup.')
const emptyRequest = { name: '', zone: '', otherZone: '', type: '', model: '', service: '', detail: '', time: '' }

export function WebPickupPage() {
  const [request, setRequest] = useState(emptyRequest)
  const title = useRef<HTMLHeadingElement>(null)
  const other = request.zone === zones[3]
  const zone = other ? request.otherZone.trim() : request.zone
  const equipment = [request.type, request.model.trim()].filter(Boolean).join(' · ')
  const name = request.name.trim()
  const detail = request.detail.trim()
  const time = request.time.trim()
  const valid = Boolean(name && zone && devices.includes(request.type) && services.includes(request.service))

  function change(field: keyof typeof emptyRequest, value: string) {
    setRequest(current => ({ ...current, [field]: value }))
  }

  function sendRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!valid) return
    const message = [
      'Hola, quisiera consultar por el pickup de mi equipo con Charly Tech Lab.',
      '',
      'Nombre: ' + name,
      'Zona: ' + zone,
      'Equipo: ' + equipment,
      'Servicio: ' + request.service,
      ...(detail ? ['Detalles: ' + detail] : []),
      ...(time ? ['Disponibilidad para recogida: ' + time] : []),
      '',
      '¿Podemos confirmar cobertura, costo y horario?',
    ].join('\n')
    window.open(whatsappLink(message), '_blank', 'noopener,noreferrer')
  }

  const summary = [
    ['Nombre', name || 'Por completar'],
    ['Zona', zone || 'Por completar'],
    ['Equipo', equipment || 'Por completar'],
    ['Servicio', request.service || 'Por completar'],
    ['Detalles', detail || 'Sin detalles adicionales'],
    ['Disponibilidad', time || 'Por coordinar'],
  ]

  return (
    <div className="page-width">
      <section className="page-intro">
        <p className="eyebrow">Servicio de recolección y entrega</p>
        <h1>Tu equipo va y vuelve. <span className="grad-text">Así de simple.</span></h1>
        <p>Coordiná la recolección y devolución de tu laptop o computadora para revisión o mantenimiento, sin tener que organizar el transporte por tu cuenta.</p>
      </section>
      <section className="pickup-hero">
        <div>
          <p className="eyebrow">Pickup Charly Tech Lab</p>
          <h2>Nos coordinamos para recibir tu equipo.</h2>
          <p>Contanos dónde estás, qué le pasa a tu equipo y qué tipo de atención necesitás. Podés consultar por Quepos, La Inmaculada, Manuel Antonio u otra zona cercana.</p>
          <div className="pickup-hero-actions">
            <a className="btn lime" href="#pickup-request" onClick={() => title.current?.focus({ preventScroll: true })}>Completar solicitud</a>
            <a className="pickup-direct" href={pickupWhatsApp} target="_blank" rel="noopener noreferrer"><BrandIcon brand="whatsapp" /> Consulta rápida por WhatsApp</a>
          </div>
        </div>
        <div className="pickup-visual">
          <div>
            <div className="route"><span>Vos</span><span className="route-line" /><span>Charly Tech Lab</span></div>
            <div className="sub">Recolección · Revisión · Devolución</div>
            <div className="fine">Sujeto a cobertura y coordinación previa</div>
          </div>
        </div>
      </section>
      <section id="pickup-request" aria-labelledby="pickup-request-title">
        <div className="pickup-request-layout">
          <form className="pickup-request-form" onSubmit={sendRequest} aria-describedby="pickup-privacy">
            <h2 id="pickup-request-title" ref={title} tabIndex={-1}>Solicitá el pickup de tu equipo.</h2>
            <p>Completá los datos y te preparamos el mensaje para WhatsApp. Acordamos con vos la cobertura, el costo y el horario antes de la recogida.</p>
            <div className="pickup-field-grid">
              <div className="pickup-field">
                <label htmlFor="pickup-name">Tu nombre</label>
                <input id="pickup-name" name="name" autoComplete="given-name" placeholder="Ej. María" required maxLength={80}
                  value={request.name} onChange={event => change('name', event.target.value)} />
              </div>
              <div className="pickup-field">
                <label htmlFor="pickup-zone">Zona de recogida</label>
                <select id="pickup-zone" name="zone" required value={request.zone} onChange={event => change('zone', event.target.value)}>
                  <option value="" disabled>Seleccioná tu zona</option>
                  {zones.map(value => <option key={value}>{value}</option>)}
                </select>
              </div>
              {other && (
                <div className="pickup-field full">
                  <label htmlFor="pickup-other-zone">¿En qué zona estás?</label>
                  <input id="pickup-other-zone" name="otherZone" required maxLength={100} placeholder="Ej. Parrita"
                    value={request.otherZone} onChange={event => change('otherZone', event.target.value)} />
                </div>
              )}
              <div className="pickup-field">
                <label htmlFor="pickup-type">Tipo de equipo</label>
                <select id="pickup-type" name="type" required value={request.type} onChange={event => change('type', event.target.value)}>
                  <option value="" disabled>Seleccioná el equipo</option>
                  {devices.map(value => <option key={value}>{value}</option>)}
                </select>
              </div>
              <div className="pickup-field">
                <label htmlFor="pickup-model">Marca y modelo <span className="optional">(opcional)</span></label>
                <input id="pickup-model" name="model" maxLength={100} placeholder="Ej. Lenovo ThinkPad E15"
                  value={request.model} onChange={event => change('model', event.target.value)} />
              </div>
              <div className="pickup-field full">
                <label htmlFor="pickup-service">¿Qué necesitás?</label>
                <select id="pickup-service" name="service" required value={request.service} onChange={event => change('service', event.target.value)}>
                  <option value="" disabled>Seleccioná el servicio</option>
                  {services.map(value => <option key={value}>{value}</option>)}
                </select>
              </div>
              <div className="pickup-field full">
                <label htmlFor="pickup-detail">Contanos un poquito más <span className="optional">(opcional)</span></label>
                <textarea id="pickup-detail" name="detail" placeholder="¿Qué le pasa a tu equipo o qué te gustaría mejorar?" maxLength={500}
                  aria-describedby="pickup-sensitive" value={request.detail} onChange={event => change('detail', event.target.value)} />
                <small id="pickup-sensitive">Evitá incluir contraseñas o información sensible.</small>
              </div>
              <div className="pickup-field full">
                <label htmlFor="pickup-time">Disponibilidad para la recogida <span className="optional">(opcional)</span></label>
                <input id="pickup-time" name="time" maxLength={120} placeholder="Ej. Entre semana, después de las 2 p. m."
                  value={request.time} onChange={event => change('time', event.target.value)} />
              </div>
            </div>
            <div className="pickup-form-footer">
              <button className="editorial-btn solid" type="submit" disabled={!valid}><BrandIcon brand="whatsapp" /> Abrir WhatsApp con mi solicitud</button>
              <p id="pickup-privacy" className="pickup-privacy">La web no guarda estos datos. Revisá el mensaje en WhatsApp y envialo cuando esté listo. Podés indicar tu zona sin escribir tu dirección exacta.</p>
              <noscript>
                <p className="pickup-privacy">Para solicitar el pickup con JavaScript desactivado, <a href={pickupWhatsApp}>escribinos por WhatsApp</a>.</p>
              </noscript>
            </div>
          </form>
          <aside className="pickup-request-summary" aria-labelledby="pickup-summary-title">
            <h2 id="pickup-summary-title">Tu tarjeta de solicitud</h2>
            <p>Revisá cómo quedarán tus datos antes de abrir WhatsApp.</p>
            <div className="pickup-summary-record">
              <dl>
                {summary.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
              </dl>
            </div>
            <p className="pickup-summary-note"><strong>¿Qué sigue?</strong><br />Te confirmamos cobertura, costo del transporte y horario por WhatsApp. La solicitud por sí sola no reserva una recogida.</p>
          </aside>
        </div>
      </section>
      <section className="pickup-process" aria-labelledby="pickup-process-title">
        <div className="section-head">
          <div><div className="eyebrow">Cómo funciona</div><h2 id="pickup-process-title">En tres pasos</h2></div>
        </div>
        <ol className="steps" role="list">
          {steps.map(({ title, description }, index) => (
            <li className="step" key={title}>
              <span className="step-num" aria-hidden="true">Paso {String(index + 1).padStart(2, '0')}</span>
              <h3>{title}</h3>
              <p>{description}</p>
            </li>
          ))}
        </ol>
        <div className="pickup-note">
          <h3>Un detalle importante</h3>
          <p>Enviar la solicitud inicia la coordinación por WhatsApp. La recolección y la entrega se acuerdan previamente según tu ubicación, la agenda y las condiciones del servicio.</p>
        </div>
      </section>
    </div>
  )
}
