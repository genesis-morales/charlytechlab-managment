const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const { mkdir, readFile, writeFile } = require('node:fs/promises')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

const { createApp } = require('../dist/app.js')
const { prisma } = require('../dist/lib/db.js')
const { syntheticIntakeDirectory } = require('../dist/modules/workorders/intake.js')

async function until(read, label) {
  for (let attempt = 0; attempt < 70; attempt++) {
    const value = await read()
    if (value) return value
    await delay(100)
  }
  throw new Error(`La prueba de navegador no encontró ${label}`)
}

async function connect(url, onEvent) {
  const socket = new WebSocket(url)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  let id = 0
  const pending = new Map()
  socket.addEventListener('message', event => {
    const reply = JSON.parse(event.data)
    if (reply.method) onEvent(reply)
    const call = pending.get(reply.id)
    if (!call) return
    pending.delete(reply.id)
    if (reply.error) call.reject(new Error('El navegador rechazó un comando de prueba'))
    else call.resolve(reply.result)
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  return { send, close: () => socket.close() }
}

async function checkBrowser() {
  const storage = syntheticIntakeDirectory()
  const cluster = process.env.CTLAB_ISOLATED_DB_DIR
  if (!storage || !cluster || path.dirname(cluster) !== path.dirname(storage)) {
    throw new Error('Se requiere el corredor aislado de Charly Tech Lab')
  }
  const app = await createApp()
  const dist = path.resolve('frontend/dist')
  const index = await readFile(path.join(dist, 'index.html'))
  const profile = path.join(path.dirname(storage), 'browser-profile')
  const syntheticPhoto = path.join(path.dirname(storage), 'browser-synthetic.png')
  const downloads = path.join(path.dirname(storage), 'browser-downloads')
  await mkdir(downloads)
  await writeFile(syntheticPhoto, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII=', 'base64'))
  app.get('/ordenes/*', async (_req, reply) => reply.type('text/html').send(index))
  app.get('/cotizaciones/*', async (_req, reply) => reply.type('text/html').send(index))
  app.get('/assets/:asset', async (req, reply) => {
    const { asset } = req.params
    if (!/^[\w-]+\.(js|css|webp)$/.test(asset)) return reply.code(404).send()
    const mime = { js: 'text/javascript', css: 'text/css', webp: 'image/webp' }
    return reply.type(mime[asset.split('.').pop()]).send(await readFile(path.join(dist, 'assets', asset)))
  })
  let browser, devtools, spawnFailed
  let inspectPage
  const diagnostics = []
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    const user = await prisma.user.create({
      data: { email: 'browser-intake@example.invalid', name: 'Operador sintético', passwordHash: randomBytes(32).toString('hex') },
    })
    const customer = await prisma.customer.create({ data: { name: 'Cliente sintético navegador', phone: '00000000' } })
    const account = await prisma.financialAccount.create({ data: { name: 'Caja sintética navegador' } })
    const device = await prisma.device.create({
      data: { ownerType: 'CUSTOMER', customerId: customer.id, deviceType: 'Laptop', model: 'Navegador' },
    })
    await prisma.workOrder.create({
      data: { customerId: customer.id, number: 'OT-NAVEGADOR-SINTETICA', devices: { create: {
        deviceId: device.id, status: 'DELIVERED', problem: 'Ingreso anterior sintético',
        history: { create: { toStatus: 'DELIVERED' } },
      } } },
    })
    const sessionUser = { id: user.id, email: user.email, name: user.name }
    const token = app.jwt.sign({ sub: user.id })
    browser = spawn(process.env.CTLAB_BROWSER_BIN, [
      '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profile}`, 'about:blank',
    ], { stdio: 'ignore', windowsHide: true })
    browser.on('error', () => { spawnFailed = true })
    const port = await until(async () => {
      if (spawnFailed) throw new Error('El navegador local no se pudo iniciar')
      const content = await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')
      return /^\d+/.exec(content)?.[0]
    }, 'el puerto de automatización')
    const page = await until(async () => {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
      return targets.find(target => target.type === 'page' && target.url === 'about:blank')
    }, 'la pestaña de ensayo')
    devtools = await connect(page.webSocketDebuggerUrl, ({ method, params }) => {
      if (method === 'Runtime.exceptionThrown') {
        diagnostics.push(params.exceptionDetails.exception?.description?.split('\n')[0] ?? 'Error de JavaScript')
      }
      if (method === 'Network.responseReceived' && params.response.status >= 400) {
        diagnostics.push(`${params.response.status} ${new URL(params.response.url).pathname}`)
      }
    })
    const { send } = devtools
    await send('Page.enable')
    await send('Network.enable')
    await send('Runtime.enable')
    await send('Network.setBlockedURLs', { urls: ['https://*', 'http://localhost:*'] })
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
    await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
    const savedSession = JSON.stringify({ version: 0, state: { token, user: sessionUser } })
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `if (location.origin === ${JSON.stringify(origin)}) localStorage.setItem('ctlab-auth', ${JSON.stringify(savedSession)})`,
    })
    const evalJs = async expression => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (result.exceptionDetails) throw new Error('Error de DOM durante la prueba de recepción')
      return result.result.value
    }
    inspectPage = () => evalJs(`({
      path: location.pathname, state: document.readyState, title: document.title,
      body: document.body?.innerText.trim().slice(0, 500)
    })`)
    const has = text => evalJs(`document.body?.innerText.includes(${JSON.stringify(text)})`)
    const button = text => evalJs(`(() => {
      const element = [...document.querySelectorAll('button')].find(item => item.textContent.trim() === ${JSON.stringify(text)});
      if (!element || element.disabled) return false; element.click(); return true;
    })()`)
    const field = (label, value) => evalJs(`(() => {
      const element = [...document.querySelectorAll('label')].find(item => item.firstChild.textContent.trim() === ${JSON.stringify(label)})?.control;
      if (!element) return false;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, ${JSON.stringify(value)});
      element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', {bubbles:true})); return true;
    })()`)
    const navigation = await send('Page.navigate', { url: `${origin}/ordenes/nueva?clienteId=${customer.id}` })
    if (navigation.errorText) throw new Error(navigation.errorText)
    await until(() => has('Ficha del equipo'), 'el formulario real de recepción')
    assert.ok(await field('Ficha del equipo', 'existing'))
    await until(() => evalJs(`document.querySelector('option[value="${device.id}"]') !== null`), 'la ficha histórica')
    assert.ok(await field('Equipo del cliente', device.id))
    await until(() => has('Visitas recientes del equipo'), 'el historial de visitas')
    assert.ok(await field('Problema reportado', 'Ingreso sintético en navegador'))
    assert.ok(await field('Condición física inicial', 'Marcas leves'))
    assert.ok(await field('Estado', 'DEFECTIVE'))
    assert.ok(await button('Agregar accesorio'))
    assert.ok(await field('Accesorio', 'Cable sintético'))
    assert.ok(await field('Condición', 'Completo'))
    assert.ok(await button('Registrar ingreso'))
    await until(() => has('Adjuntar fotografía'), 'el expediente abierto')
    assert.ok(await evalJs('document.documentElement.scrollWidth <= innerWidth'))

    const { root } = await send('DOM.getDocument')
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type="file"]' })
    assert.ok(nodeId)
    await send('DOM.setFileInputFiles', { nodeId, files: [syntheticPhoto] })
    assert.ok(await button('Adjuntar fotografía'))
    await until(() => has('Evidencias privadas'), 'la fotografía privada guardada')
    assert.ok(await evalJs("([...document.querySelectorAll('summary')].find(s => s.textContent === 'Justificar vistas sin fotografía').click(),true)"))
    for (const view of ['Base', 'Pantalla', 'Teclado', 'Lado izquierdo', 'Lado derecho', 'Identificación y serie', 'Daños visibles']) {
      assert.ok(await field(view, 'Vista omitida en el escenario sintético'))
    }
    assert.ok(await button('Finalizar y generar copia'))
    await until(() => has('Descargar copia de recepción'), 'la recepción finalizada')
    assert.ok(await button('Descargar copia de recepción'))
    const copy = await until(() => readFile(path.join(downloads, 'recepcion.html'), 'utf8').catch(() => ''), 'la descarga protegida')
    assert.match(copy, /Cable sintético/)
    assert.match(copy, /Defectuoso/)

    assert.ok(await button('+ Cotización'))
    await until(() => has('Equipo del renglón'), 'la asignación de cotización desde la orden')
    const orderId = await evalJs("new URLSearchParams(location.search).get('ordenId')")
    const workUnit = await prisma.workOrderDevice.findFirst({ where: { workOrderId: orderId, workflowVersion: 1 } })
    assert.ok(await field('Equipo del renglón', workUnit.id))
    const input = (label, value) => evalJs(`(() => {
      const element = document.querySelector('[aria-label="' + ${JSON.stringify(label)} + '"]');
      if (!element) return false;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, ${JSON.stringify(value)});
      element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', {bubbles:true})); return true;
    })()`)
    assert.ok(await input('Descripción del renglón', 'Servicio sintético navegador'))
    assert.ok(await input('Precio unitario del renglón', '1200'))
    assert.ok(await input('Tipo de renglón', 'service'))
    await until(() => has('Código de checklist del servicio'), 'el código de checklist')
    assert.ok(await field('Código de checklist del servicio', 'qa-navegador'))
    assert.ok(await field('Política de garantía del servicio', 'HARDWARE_MAINTENANCE'))
    const tomorrow = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Costa_Rica' }).format(new Date(Date.now() + 86400000))
    assert.ok(await field('Válida hasta (fin del día en Costa Rica)', tomorrow))
    assert.ok(await button('Crear cotización'))
    await until(() => has('Emitir versión'), 'el borrador generado')
    assert.ok(await button('Emitir versión'))
    await until(() => has('Descargar versión imprimible'), 'la emisión de la versión exacta')
    const issued = await prisma.quoteVersion.findFirst({
      where: { quote: { workOrderId: orderId }, sealedAt: { not: null } }, include: { quote: { select: { number: true } } },
    })
    const filename = `${issued.quote.number}-v${issued.version}.html`
    assert.ok(await button('Descargar versión imprimible'))
    const quoteDocument = await until(() => readFile(path.join(downloads, filename), 'utf8').catch(() => ''), 'la descarga exacta de cotización')
    assert.match(quoteDocument, /Servicio sintético navegador/)
    assert.ok(await button('Registrar autorización escrita'))
    const acceptedAt = Math.ceil(issued.issuedAt.getTime() / 1000) * 1000
    await delay(Math.max(acceptedAt - Date.now() + 10, 0))
    const costaRica = new Date(acceptedAt - 6 * 3600000).toISOString().slice(0, 19)
    assert.ok(await field('Fecha y hora de aceptación en Costa Rica', costaRica))
    assert.ok(await field('Quién autorizó', 'Cliente sintético navegador'))
    assert.ok(await field('Referencia del mensaje o firma', 'Caso sintético de aceptación'))
    assert.ok(await field('Texto exacto donde consta la aceptación', 'Acepto la versión y los servicios del equipo.'))
    assert.ok(await button('Guardar autorización'))
    await until(() => has('Aprobada'), 'la aprobación escrita registrada')

    await until(() => button('+ Registrar abono pendiente'), 'el formulario de abono pendiente')
    assert.ok(await input('Monto del abono', '1200'))
    assert.ok(await button('Registrar'))
    await until(() => button('Verificar ingreso'), 'la conciliación del abono')
    await until(() => evalJs(`document.querySelector('option[value="${account.id}"]') !== null`), 'la cuenta receptora sintética')
    assert.ok(await field('Cuenta receptora', account.id))
    assert.ok(await field('Folio interno del efectivo', 'CAJA-QA-SINTETICA'))
    assert.ok(await field('Fecha y hora del ingreso en Costa Rica', costaRica))
    assert.ok(await field('Importe verificado en la fuente', '1200'))
    assert.ok(await field('Referencia del respaldo de origen', 'Recibo sintético de caja'))
    assert.ok(await field('Qué se verificó en la fuente', 'Cotejo sintético del recibo y el monto.'))
    assert.ok(await field('Referencia del respaldo de la obligación', `${issued.quote.number} v${issued.version}`))
    assert.ok(await field('Cómo se comprobó el vínculo con esta cotización', 'El expediente sintético acredita el vínculo.'))
    assert.ok(await button('Agregar aplicación'))
    const obligation = await prisma.quoteVersionUnit.findFirst({ where: { quoteVersionId: issued.id } })
    assert.ok(await field('Equipo de esta cotización', obligation.id))
    assert.ok(await field('Importe', '1200'))
    assert.ok(await button('Acreditar ingreso'))
    await until(() => has('Fondos acreditados'), 'el ingreso acreditado desde la cotización')

    await send('Page.navigate', { url: `${origin}/ordenes/${orderId}` })
    const openDetails = label => evalJs(`(() => {
      const detail = [...document.querySelectorAll('summary')].find(item => item.textContent.trim().startsWith(${JSON.stringify(label)}));
      if (!detail) return false;
      detail.parentElement.open = true; return true;
    })()`)
    await until(() => openDetails('Control de calidad'), 'el panel de calidad')
    assert.ok(await openDetails('Plantillas de calidad'))
    assert.ok(await field('Código de checklist en la cotización', 'qa-navegador'))
    assert.ok(await field('Referencia de aprobación de criterios', 'Referencia sintética de navegador'))
    assert.ok(await field('Código de prueba', 'prueba-navegador'))
    assert.ok(await field('Nombre de la prueba', 'Comprobación sintética'))
    assert.ok(await field('Criterio aprobado', 'Criterio exclusivo del ensayo sintético.'))
    assert.ok(await button('Publicar versión de plantilla'))
    await until(() => has('Plantilla v1 publicada'), 'la plantilla de calidad')
    await until(() => button('Abrir control inicial'), 'el inicio de una ejecución')
    await until(() => openDetails('Comprobación sintética'), 'la prueba de la ejecución')
    assert.ok(await field('Resultado', 'PASSED'))
    assert.ok(await button('Guardar resultado'))
    await until(() => has('Comprobación sintética · Aprobada'), 'el resultado aprobado')
    await until(() => button('Cerrar ejecución'), 'el cierre de QA')
    await until(() => has('Control inicial · revisión 1 · Cerrado'), 'la ejecución cerrada')

    const unitApi = `/workorders/${orderId}/devices/${workUnit.id}`
    const submit = async (method, url, payload, expected = 200) => {
      const response = await app.inject({ method, url: `/api${url}`, payload,
        headers: { authorization: `Bearer ${token}`, 'idempotency-key': randomBytes(18).toString('hex') } })
      assert.equal(response.statusCode, expected, `Preparación sintética de ${url} devolvió ${response.statusCode}`)
      return response.json()
    }
    const diagnosis = await submit('POST', `${unitApi}/authorizations`, { kind: 'DIAGNOSIS', channel: 'SIGNED',
      acceptedAt: new Date().toISOString(), acceptedByRef: 'Cliente sintético', evidenceReference: 'Firma de prueba',
      writtenText: 'Se autorizó el diagnóstico sintético.', description: 'Diagnóstico de prueba', feeCRC: 0 }, 201)
    const authorization = await prisma.workAuthorization.findFirst({ where: { workOrderDeviceId: workUnit.id, kind: 'INTERVENTION' } })
    await submit('POST', `${unitApi}/transition`, { toStatus: 'DIAGNOSING', authorizationId: diagnosis.id })
    await submit('POST', `${unitApi}/transition`, { toStatus: 'QUOTED' })
    await submit('POST', `${unitApi}/transition`, { toStatus: 'AWAITING_APPROVAL' })
    await submit('POST', `${unitApi}/transition`, { toStatus: 'APPROVED', authorizationId: authorization.id })
    await submit('POST', `${unitApi}/transition`, { toStatus: 'REPAIRING', authorizationId: authorization.id })
    const done = Math.ceil(Date.now() / 1000) * 1000
    await delay(Math.max(done - Date.now() + 10, 0))
    await submit('POST', `${unitApi}/transition`, { toStatus: 'QUALITY_CHECK', authorizationId: authorization.id })
    await submit('POST', '/quality/templates', { stage: 'FINAL', serviceCode: 'qa-navegador', deviceType: device.deviceType,
      approvalReference: 'Aprobación sintética de navegador', items: [{ code: 'final-navegador', label: 'Comprobación final sintética',
        required: true, criteria: { instruction: 'Ejecutar la prueba sintética final.', measurementRequired: false, evidenceRequired: false,
          allowNotApplicable: false } }] }, 201)
    const final = await submit('POST', `${unitApi}/quality-runs`, { stage: 'FINAL', authorizationId: authorization.id }, 201)
    const lookupFinal = async () => (await submit('GET', `${unitApi}/quality-runs`)).data.find(item => item.id === final.id)
    const snapshot = await lookupFinal()
    await submit('PATCH', `${unitApi}/quality-runs/${final.id}/checks/${snapshot.checks[0].id}`, { expectedUpdatedAt: snapshot.updatedAt, outcome: 'PASSED' })
    await submit('POST', `${unitApi}/quality-runs/${final.id}/finalize`, { expectedUpdatedAt: (await lookupFinal()).updatedAt })
    await submit('POST', `${unitApi}/transition`, { toStatus: 'READY_FOR_DELIVERY', authorizationId: authorization.id })
    await send('Page.navigate', { url: `${origin}/ordenes/${orderId}` })
    await until(() => openDetails('Entrega o devolución'), 'el panel de salida física')
    await until(() => has('Tipo de cierre'), 'el formulario de entrega')
    assert.ok(await evalJs('document.documentElement.scrollWidth <= innerWidth'), 'la entrega debe caber en una pantalla móvil')
    assert.ok(await field('Tipo de cierre', 'REPAIRED'))
    assert.ok(await field('Receptor', 'Receptor sintético navegador'))
    assert.ok(await field('Condición de salida', 'El equipo sintético sale operativo.'))
    assert.ok(await field('Accesorios devueltos, uno por línea', 'Cable sintético'))
    assert.ok(await field('Servicio sintético navegador', 'Servicio de verificación completado.'))
    assert.ok(await field('Fecha y hora de finalización en Costa Rica', new Date(done - 6 * 3600000).toISOString().slice(0, 19)))
    assert.ok(await field('Referencia del respaldo', 'Firma sintética de entrega'))
    assert.ok(await field('Constancia escrita de la salida', 'Se documentó el retiro sintético del equipo.'))
    assert.ok(await button('Registrar y sellar cierre'))
    await until(() => has('Entregado ·'), 'el cierre de custodia')
    assert.equal(await button('Registrar y sellar cierre'), false, 'un cierre sellado no vuelve a ofrecer el formulario')
    await until(() => button('Consultar / preparar certificado'), 'la consulta del certificado')
    await until(() => button('Ver / Imprimir'), 'la vista imprimible del certificado')
    await until(() => has('Coberturas por servicio'), 'la cobertura de la intervención')
    const warrantyPdf = await send('Page.printToPDF')
    assert.ok(Buffer.from(warrantyPdf.data, 'base64').subarray(0, 4).equals(Buffer.from('%PDF')))

    await send('Page.navigate', { url: 'about:blank' })
    await until(() => evalJs("location.href === 'about:blank'"), 'la vista de impresión aislada')
    const { frameTree } = await send('Page.getFrameTree')
    await send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: copy })
    const { data: pdf } = await send('Page.printToPDF')
    assert.ok(Buffer.from(pdf, 'base64').subarray(0, 4).equals(Buffer.from('%PDF')))
    console.log('Navegador local: recepción, cotización, acreditación, QA, entrega y certificado imprimible verificados.')
  } catch (error) {
    for (const diagnostic of diagnostics.slice(-12)) console.error(diagnostic)
    if (inspectPage) console.error(JSON.stringify(await inspectPage().catch(() => null)))
    throw error
  } finally {
    devtools?.close()
    if (browser && browser.exitCode === null) {
      const exited = new Promise(resolve => browser.once('exit', resolve))
      browser.kill()
      await Promise.race([exited, delay(1000)])
    }
    await app.close()
    await prisma.$disconnect()
  }
}

checkBrowser().catch(error => { console.error(error.message); process.exitCode = 1 })
