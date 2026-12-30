const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash, randomBytes, randomUUID } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')

const url = new URL(process.env.TEST_DATABASE_URL || 'http://invalid')
if (process.env.ISOLATED_DATABASE_TEST !== '1' || url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' ||
    !/^\/ctlab_test_[a-f0-9]+$/.test(url.pathname) || process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL ||
    process.env.DIRECT_URL !== process.env.TEST_DATABASE_URL || !process.env.CTLAB_PRIVATE_INTAKE_DIR) {
  throw new Error('Se requiere el corredor PostgreSQL temporal y sintético')
}
const { createApp } = require('../dist/app.js')
const { prisma } = require('../dist/lib/db.js')

const money = value => Number(value).toFixed(2)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const tempSuffix = () => randomBytes(8).toString('hex')
const evidence = (acceptedAt = new Date().toISOString()) => ({
  channel: 'WHATSAPP', acceptedAt, acceptedByRef: 'Cliente de prueba',
  evidenceReference: `sintetico/${randomUUID()}`, writtenText: 'Acepto por escrito el alcance indicado para este equipo.',
})

test('cotizaciones emitidas y autorizaciones verificables por equipo', async t => {
  const app = await createApp()
  await app.ready()
  t.after(async () => { await app.close(); await prisma.$disconnect() })
  const user = async () => prisma.user.create({ data: {
    email: `${tempSuffix()}@example.invalid`, name: 'Operador sintético', passwordHash: randomBytes(32).toString('hex'),
  } })
  const actor = await user()
  const other = await user()
  const req = (method, route, payload, opts = {}) => app.inject({
    method, url: `/api${route}`, payload, headers: {
      'idempotency-key': opts.key ?? randomUUID(),
      ...(opts.anonymous ? {} : { authorization: `Bearer ${app.jwt.sign({ sub: (opts.actor ?? actor).id })}` }),
    },
  })
  function json(res, code = 200) {
    assert.equal(res.statusCode, code, res.body)
    return res.json()
  }
  const fixture = async (count = 1) => {
    const customer = await prisma.customer.create({ data: { name: 'Cliente sintético de cotización', phone: '00000000' } })
    const order = await prisma.workOrder.create({ data: { customerId: customer.id, number: `OT-QA-${tempSuffix()}` } })
    const units = []
    for (let index = 0; index < count; index++) {
      const device = await prisma.device.create({ data: { customerId: customer.id, ownerType: 'CUSTOMER',
        deviceType: 'Laptop sintética', model: `Unidad ${index + 1}` } })
      const html = '<html lang="es">Recepción sintética de cotización</html>'
      const now = new Date()
      const unit = await prisma.workOrderDevice.create({ data: {
        workOrderId: order.id, deviceId: device.id, workflowVersion: 1, problem: 'Ingreso sintético',
        intakes: { create: { stage: 'WORKSHOP', revision: 1, recordedById: actor.id,
          customerSnapshot: { name: customer.name }, equipmentSnapshot: { deviceType: device.deviceType },
          problemReported: 'Ingreso sintético', observations: {}, accessories: [],
          observedAt: now, finalizedAt: now, copyHtml: html, copyDigest: sha(html), copyTemplateVersion: 'intake-es-1',
        } },
      } })
      units.push(unit)
    }
    return { order, customer, units }
  }
  const item = (unit, overrides = {}) => ({
    description: 'Servicio sintético & <b>literal</b>', itemType: 'service', quantity: 1, unitPrice: 1200,
    workOrderDeviceId: unit.id, ...overrides,
  })
  const newQuote = (f, items = [item(f.units[0])], validUntil = new Date(Date.now() + 3600000).toISOString(), opts) =>
    req('POST', '/quotes', { workOrderId: f.order.id, workflowVersion: 1, validUntil, items }, opts)
  const detail = async id => json(await req('GET', `/quotes/${id}`))
  const issue = async (q, opts) => req('POST', `/quotes/${q.id}/versions/issue`, { expectedUpdatedAt: q.updatedAt }, opts)
  const version = async (id, v) => json(await req('GET', `/quotes/${id}/versions/${v}`))
  const unitPath = (f, i) => `/workorders/${f.order.id}/devices/${f.units[i].id}`
  const auth = (f, i, payload, opts) => req('POST', `${unitPath(f, i)}/authorizations`, payload, opts)
  const payment = (id, data = {}) => req('POST', `/quotes/${id}/payments`, { method: 'CASH', amount: 20, ...data })

  await t.test('migración conserva cotización, versiones anteriores repetidas y documento legado', async () => {
    const legacy = await detail('quote-legacy-fixture')
    assert.equal(legacy.workflowVersion, null)
    assert.equal(legacy.status, 'APPROVED')
    assert.equal(money(legacy.total), '432.10')
    assert.deepEqual(legacy.versions.map(row => row.version), [1, 1])
    assert.deepEqual(legacy.versions.map(row => row.snapshot.historical).sort(), ['a', 'b'])
    assert.equal((await req('GET', '/quotes/quote-legacy-fixture/pdf-data')).statusCode, 200)
    assert.equal((await req('GET', '/quotes/quote-legacy-fixture/versions/quote-legacy-version-a/document')).statusCode, 404)
  })

  await t.test('pertenencia por orden, emisión repetida y copia inmutable con sumas por equipo', async () => {
    const f = await fixture(2)
    const foreign = await fixture()
    assert.equal((await newQuote(f, [item(foreign.units[0])])).statusCode, 404)
    assert.equal((await newQuote(f, [{ ...item(f.units[0]), workOrderDeviceId: undefined }])).statusCode, 422)
    assert.equal((await newQuote(f, [item(f.units[0])], undefined, { actor: other })).statusCode, 422)
    const key = randomUUID()
    const items = [item(f.units[0], { quantity: 1.25, unitPrice: 432.10 }), item(f.units[1], { unitPrice: 350.05 })]
    const created = json(await newQuote(f, items, undefined, { key }), 201)
    const stored = await detail(created.id)
    assert.equal(stored.workflowVersion, 1)
    const listed = json(await req('GET', `/quotes?page=1&limit=20&q=${encodeURIComponent(stored.number)}&status=DRAFT`))
    assert.deepEqual(listed.meta, { total: 1, page: 1, limit: 20, pages: 1 })
    assert.equal(listed.data[0].id, stored.id)
    assert.deepEqual(listed.data[0]._count, { items: 2, payments: 0 })
    await assert.rejects(prisma.quoteItem.update({
      where: { id: stored.items[0].id }, data: { workOrderDeviceId: foreign.units[0].id },
    }), { code: 'P2003' })
    await assert.rejects(prisma.quoteItem.update({
      where: { id: stored.items[0].id }, data: { workOrderDeviceId: foreign.units[0].id, workOrderId: foreign.order.id },
    }), { code: 'P2003' })
    assert.equal((await req('POST', `/quotes/${stored.id}/send`)).statusCode, 422)
    const issueKey = randomUUID()
    const responses = await Promise.all([issue(stored, { key: issueKey }), issue(stored, { key: issueKey })])
    const issued = json(responses[0], 201)
    assert.deepEqual(json(responses[1], 201), issued)
    assert.equal((await issue(stored)).statusCode, 409)
    const v = await version(stored.id, issued.id)
    assert.equal(v.snapshot.total, '890.18')
    assert.equal(v.units.length, 2)
    assert.equal(v.units.find(unit => unit.workOrderDeviceId === f.units[0].id).totalCRC, '540.13')
    const url = `/quotes/${stored.id}/versions/${issued.id}/document`
    const doc = await req('GET', url)
    assert.equal(doc.statusCode, 200)
    assert.match(doc.body, /&amp; &lt;b&gt;literal&lt;\/b&gt;/)
    assert.match(doc.headers['cache-control'], /no-store/)
    assert.equal(sha(doc.rawPayload), v.documentDigest)
    assert.equal((await req('GET', url, undefined, { anonymous: true })).statusCode, 401)
    assert.equal((await req('GET', url.replace(stored.id, 'otra-cotizacion'))).statusCode, 404)
    await assert.rejects(prisma.quoteVersion.update({ where: { id: issued.id }, data: { documentHtml: '<html>Alterado</html>' } }))
    const line = v.units[0].services[0]
    await assert.rejects(prisma.quoteVersionService.update({ where: { id: line.id }, data: { description: 'Cambio inválido' } }))
    await assert.rejects(prisma.quoteVersionUnit.delete({ where: { id: v.units[0].id } }))
    const record = await prisma.idempotencyRecord.findUnique({ where: { userId_key: { userId: actor.id, key: issueKey } } })
    assert.deepEqual(record.response, issued)
  })

  await t.test('separa aceptación en plazo, cotización vencida y abono pendiente de conciliación', async () => {
    const f = await fixture(2)
    const expires = new Date(Date.now() + 3000).toISOString()
    const q = await detail(json(await newQuote(f, f.units.map(unit => item(unit)), expires), 201).id)
    const v = await version(q.id, json(await issue(q), 201).id)
    assert.equal((await payment(q.id)).statusCode, 422)
    assert.equal((await req('POST', `/quotes/${q.id}/approve`, { approvedBy: 'Nombre sin evidencia' })).statusCode, 422)
    assert.equal((await auth(f, 0, { kind: 'INTERVENTION', quoteVersionId: v.id, ...evidence(new Date(Date.parse(v.issuedAt) - 1).toISOString()) })).statusCode, 422)
    await delay(Math.max(Date.parse(expires) - Date.now() + 30, 1))
    assert.equal((await auth(f, 0, { kind: 'INTERVENTION', quoteVersionId: v.id, ...evidence() })).statusCode, 422)
    const first = { kind: 'INTERVENTION', quoteVersionId: v.id, ...evidence(v.issuedAt) }
    const key = randomUUID()
    const two = await Promise.all([auth(f, 0, first, { key }), auth(f, 0, first, { key })])
    assert.deepEqual(json(two[0], 201), json(two[1], 201))
    assert.equal((await payment(q.id)).statusCode, 422)
    assert.equal((await auth(f, 1, { ...first, writtenText: '' })).statusCode, 400)
    json(await auth(f, 1, { ...first, ...evidence(v.issuedAt) }), 201)
    const registered = json(await payment(q.id), 201)
    assert.equal(registered.fundsVerified, false)
    assert.equal((await payment(q.id, { transactionId: 'asiento-sintetico' })).statusCode, 422)
    assert.equal(json(await req('GET', `/quotes/${q.id}/payments`)).summary.confirmedForQuote, '0.00')
    const latest = await detail(q.id)
    assert.equal(latest.status, 'APPROVED')
    assert.equal((await req('PATCH', `/quotes/${q.id}`, { expectedUpdatedAt: latest.updatedAt, items: [item(f.units[0])] })).statusCode, 422)
    const revoked = json(two[0], 201)
    json(await req('POST', `${unitPath(f, 0)}/authorizations/${revoked.id}/revoke`, { reason: 'Revocación escrita sintética' }))
    assert.equal((await payment(q.id)).statusCode, 422)
    assert.equal((await detail(q.id)).status, 'SENT')
    assert.equal(await prisma.payment.count({ where: { quoteId: q.id } }), 1)
  })

  await t.test('compra exacta y diagnóstico escrito con bloqueo de unidad hermana y reparación', async () => {
    const f = await fixture(2)
    const inputs = [item(f.units[0], { itemType: 'part', description: 'Repuesto sintético exacto' }), item(f.units[1], { itemType: 'part' })]
    const q = await detail(json(await newQuote(f, inputs), 201).id)
    const v = await version(q.id, json(await issue(q), 201).id)
    const [a, b] = f.units.map(unit => v.units.find(item => item.workOrderDeviceId === unit.id))
    const part = { kind: 'PURCHASE', quoteVersionId: v.id, purchaseServiceId: a.services[0].id, ...evidence(v.issuedAt) }
    assert.equal((await auth(f, 1, part)).statusCode, 422)
    const permit = json(await auth(f, 0, part), 201)
    assert.equal((await req('GET', `${unitPath(f, 0)}/authorizations`, undefined, { actor: other })).statusCode, 404)
    assert.equal((await req('GET', `${unitPath(f, 0)}/authorizations`, undefined, { anonymous: true })).statusCode, 401)
    await assert.rejects(prisma.workAuthorization.update({ where: { id: permit.id }, data: { writtenText: 'Alterado' } }))
    const invalid = { workOrderDeviceId: f.units[1].id, quoteVersionUnitId: b.id, kind: 'PURCHASE', purchaseServiceId: a.services[0].id,
      recordedById: actor.id, channel: 'SIGNED', acceptedAt: new Date(v.issuedAt), acceptedByRef: 'Sintético',
      writtenText: 'Aceptación de prueba', evidenceReference: 'sintético', evidenceDigest: sha('Aceptación de prueba'), scopeSnapshot: {},
    }
    await assert.rejects(prisma.workAuthorization.create({ data: invalid }))
    const partRequest = (i, payload) => req('POST', `${unitPath(f, i)}/parts`, { description: 'Solicitud sintética', ...payload })
    assert.equal((await partRequest(0, { priceCRC: 100 })).statusCode, 422)
    assert.equal((await partRequest(1, { priceCRC: 100, authorizationId: permit.id })).statusCode, 422)
    assert.equal((await partRequest(0, { priceCRC: 1300, authorizationId: permit.id })).statusCode, 422)
    const partResults = await Promise.all([0, 1].map(() => partRequest(0, { priceCRC: 999, authorizationId: permit.id })))
    assert.deepEqual(partResults.map(entry => entry.statusCode).sort(), [201, 409])
    const createdPart = json(partResults.find(entry => entry.statusCode === 201), 201)
    assert.equal((await prisma.partRequest.findUnique({ where: { id: createdPart.id } })).description, 'Repuesto sintético exacto')
    const purchase = await req('POST', `${unitPath(f, 0)}/parts/${createdPart.id}/transition`, { toStatus: 'IN_TRANSIT' })
    assert.equal(purchase.statusCode, 422)
    assert.match(purchase.body, /stock|pedido|nacional/i)
    json(await req('POST', `${unitPath(f, 0)}/authorizations/${permit.id}/revoke`, { reason: 'Cancelación sintética' }))
    assert.equal((await req('POST', `${unitPath(f, 0)}/parts/${createdPart.id}/transition`, { toStatus: 'INSPECTED' })).statusCode, 422)

    const diag = (i, data) => req('POST', `${unitPath(f, i)}/diagnoses`, { diagnosis: 'Diagnóstico sintético', hasCost: true, ...data })
    assert.equal((await diag(0, { diagnosticCost: 300 })).statusCode, 422)
    const diagnostic = json(await auth(f, 0, { ...evidence(), kind: 'DIAGNOSIS', description: 'Prueba sintética autorizada', feeCRC: 300 }), 201)
    assert.equal((await diag(1, { diagnosticCost: 300, authorizationId: diagnostic.id })).statusCode, 422)
    assert.equal((await diag(0, { diagnosticCost: 350, authorizationId: diagnostic.id })).statusCode, 422)
    const saved = json(await diag(0, { diagnosticCost: 300, authorizationId: diagnostic.id }), 201)
    assert.equal(money((await prisma.diagnosis.findUnique({ where: { id: saved.id } })).diagnosticCost), '300.00')
    json(await req('POST', `${unitPath(f, 0)}/transition`, { toStatus: 'DIAGNOSING', authorizationId: diagnostic.id }))
    json(await req('POST', `${unitPath(f, 0)}/transition`, { toStatus: 'QUOTED' }))
    json(await req('POST', `${unitPath(f, 0)}/transition`, { toStatus: 'AWAITING_APPROVAL' }))
    assert.equal((await req('POST', `${unitPath(f, 0)}/transition`, { toStatus: 'APPROVED' })).statusCode, 422)
    const intervention = json(await auth(f, 0, { kind: 'INTERVENTION', quoteVersionId: v.id, ...evidence(v.issuedAt) }), 201)
    json(await req('POST', `${unitPath(f, 0)}/transition`, { toStatus: 'APPROVED', authorizationId: intervention.id }))
    const repair = await req('POST', `${unitPath(f, 0)}/transition`, { toStatus: 'REPAIRING', authorizationId: intervention.id })
    assert.equal(repair.statusCode, 422)
    assert.match(repair.body, /control inicial/)
  })

  await t.test('carrera de edición y emisión, revisión de precio y conservación de la evidencia anterior', async () => {
    const f = await fixture()
    const q = await detail(json(await newQuote(f), 201).id)
    const edit = data => req('PATCH', `/quotes/${q.id}`, data)
    const change = { expectedUpdatedAt: q.updatedAt, items: [item(f.units[0], { unitPrice: 1600 })] }
    const [emitted, edited] = await Promise.all([issue(q), edit(change)])
    assert.ok((emitted.statusCode === 201 && edited.statusCode === 409) || (emitted.statusCode === 409 && edited.statusCode === 200))
    const current = await detail(q.id)
    const original = emitted.statusCode === 201 ? json(emitted, 201) : json(await issue(current), 201)
    const v = await version(q.id, original.id)
    const documentPath = `/quotes/${q.id}/versions/${v.id}/document`
    const originalDoc = (await req('GET', documentPath)).body
    const consent = { kind: 'INTERVENTION', quoteVersionId: v.id, ...evidence(v.issuedAt) }
    const accepted = json(await auth(f, 0, consent), 201)
    const approved = await detail(q.id)
    json(await edit({ expectedUpdatedAt: approved.updatedAt, items: [item(f.units[0], { unitPrice: 1700 })] }))
    assert.equal((await auth(f, 0, consent)).statusCode, 422)
    const draft = await detail(q.id)
    assert.equal(draft.status, 'DRAFT')
    const next = json(await issue(draft), 201)
    assert.equal(next.version, v.version + 1)
    assert.equal((await auth(f, 0, consent)).statusCode, 422)
    assert.equal((await payment(q.id)).statusCode, 422)
    assert.equal((await req('GET', documentPath)).body, originalDoc)
    assert.equal((await prisma.workAuthorization.findUnique({ where: { id: accepted.id } })).writtenText, consent.writtenText)
    const revised = await version(q.id, next.id)
    json(await auth(f, 0, { ...consent, quoteVersionId: next.id, ...evidence(revised.issuedAt) }), 201)
    assert.equal((await detail(q.id)).status, 'APPROVED')
  })

  await t.test('rollbacks de emisión y autorización, seguidos por reintentos con la misma clave', async () => {
    const f = await fixture()
    const q = await detail(json(await newQuote(f), 201).id)
    async function withFailedAudit(run) {
      await prisma.$executeRawUnsafe('CREATE FUNCTION fail_written_quote_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION \'synthetic failure\'; END; $$')
      await prisma.$executeRawUnsafe('CREATE TRIGGER fail_written_quote_audit BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION fail_written_quote_audit()')
      try { await run() }
      finally {
        await prisma.$executeRawUnsafe('DROP TRIGGER fail_written_quote_audit ON "AuditLog"')
        await prisma.$executeRawUnsafe('DROP FUNCTION fail_written_quote_audit()')
      }
    }
    const issueKey = randomUUID()
    await withFailedAudit(async () => assert.equal((await issue(q, { key: issueKey })).statusCode, 500))
    assert.equal(await prisma.quoteVersion.count({ where: { quoteId: q.id } }), 0)
    assert.equal(await prisma.quoteVersionUnit.count({ where: { quoteId: q.id } }), 0)
    assert.equal(await prisma.idempotencyRecord.count({ where: { key: issueKey } }), 0)
    assert.equal((await detail(q.id)).status, 'DRAFT')
    const v = await version(q.id, json(await issue(q, { key: issueKey }), 201).id)
    const consentKey = randomUUID()
    const consent = { kind: 'INTERVENTION', quoteVersionId: v.id, ...evidence(v.issuedAt) }
    await withFailedAudit(async () => assert.equal((await auth(f, 0, consent, { key: consentKey })).statusCode, 500))
    assert.equal(await prisma.workAuthorization.count({ where: { workOrderDeviceId: f.units[0].id } }), 0)
    assert.equal((await detail(q.id)).status, 'SENT')
    const saved = json(await auth(f, 0, consent, { key: consentKey }), 201)
    assert.deepEqual(json(await auth(f, 0, consent, { key: consentKey }), 201), saved)
    const receipt = await prisma.idempotencyRecord.findUnique({ where: { userId_key: { userId: actor.id, key: consentKey } } })
    assert.deepEqual(receipt.response, saved)
    assert.equal(JSON.stringify(await prisma.auditLog.findFirst({ where: { entityId: saved.id } })).includes(consent.writtenText), false)
  })
})
