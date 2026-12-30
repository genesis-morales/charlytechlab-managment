const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash, randomBytes, randomUUID } = require('node:crypto')

const target = new URL(process.env.TEST_DATABASE_URL || 'http://invalid')
if (process.env.ISOLATED_DATABASE_TEST !== '1' || target.hostname !== '127.0.0.1' ||
    target.protocol !== 'postgresql:' || !/^\/ctlab_test_[a-f0-9]+$/.test(target.pathname) ||
    process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL || process.env.DIRECT_URL !== process.env.TEST_DATABASE_URL ||
    !process.env.CTLAB_PRIVATE_INTAKE_DIR) throw new Error('Ejecutá las pruebas únicamente con el corredor temporal')

const { createApp } = require('../dist/app.js')
const { prisma } = require('../dist/lib/db.js')
const digest = input => createHash('sha256').update(input).digest('hex')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII=', 'base64')
const deviceType = 'Laptop sintética de calidad'
const serviceCode = 'servicio-sintetico-qa'
const copy = '<!doctype html><title>Recepción sintética</title>'
const body = (response, code = 200) => {
  assert.equal(response.statusCode, code, response.body)
  return response.json()
}

test('calidad, fondos, custodia y garantía de la unidad correcta', async t => {
  const app = await createApp()
  await app.ready()
  t.after(async () => { await app.close(); await prisma.$disconnect() })
  const makeUser = () => prisma.user.create({
    data: { name: 'Administrador sintético QA', email: `${randomUUID()}@example.invalid`, passwordHash: randomBytes(32).toString('hex') },
  })
  const user = await makeUser(), outsider = await makeUser()
  let remoteAddress = '127.0.0.1'
  const request = (method, route, payload, options = {}) => app.inject({
    method, url: `/api${route}`, payload, remoteAddress,
    headers: { 'idempotency-key': options.key ?? randomUUID(),
      ...(options.actor === null ? {} : { authorization: `Bearer ${app.jwt.sign({ sub: options.actor?.id ?? user.id })}` }) },
  })
  async function fixture({ units = 1, specialPart = false, firstPart = false, partMode = 'IMPORTED',
    handoverCode } = {}) {
    const customer = await prisma.customer.create({ data: { name: 'Cliente sintético de QA', phone: '00000000' } })
    const order = await prisma.workOrder.create({ data: { customerId: customer.id, number: `OT-QAFIN-${randomUUID()}` } })
    const devices = []
    const items = []
    for (let index = 0; index < units; index++) {
      const device = await prisma.device.create({ data: { ownerType: 'CUSTOMER', customerId: customer.id, deviceType, model: `Equipo ${index}` } })
      const now = new Date()
      const unit = await prisma.workOrderDevice.create({ data: {
        workOrderId: order.id, deviceId: device.id, status: 'APPROVED', workflowVersion: 1, problem: 'Prueba sintética',
        intakes: { create: { stage: 'WORKSHOP', revision: 1, recordedById: user.id,
          copyHtml: copy, copyDigest: digest(copy), copyTemplateVersion: 'intake-es-1',
          customerSnapshot: {}, equipmentSnapshot: {}, problemReported: 'Sintético', observations: {},
          observedAt: now, finalizedAt: now, accessories: [] } },
      } })
      const url = `/workorders/${order.id}/devices/${unit.id}`
      devices.push({ ...unit, url })
      items.push({ description: handoverCode ? 'Mantenimiento sintético' : 'Servicio sintético', workOrderDeviceId: unit.id,
        itemType: 'service', unitPrice: 100, qualityServiceCode: handoverCode ?? serviceCode,
        warrantyPolicy: handoverCode && 'HARDWARE_MAINTENANCE' })
      if (specialPart) items.push({ description: 'Segundo servicio sintético', workOrderDeviceId: unit.id,
        itemType: 'labor', unitPrice: 10, qualityServiceCode: `${handoverCode ?? serviceCode}-labor`, warrantyPolicy: handoverCode && 'SOFTWARE_AFFINE' })
      if (firstPart && index === 0) items.push({ description: 'Repuesto de pedido sintético', workOrderDeviceId: unit.id,
        itemType: 'part', unitPrice: 180, procurementMode: partMode, importCostsCRC: partMode === 'IMPORTED' ? 30 : undefined })
    }
    const quote = body(await request('POST', '/quotes', { workflowVersion: 1, workOrderId: order.id,
      validUntil: new Date(Date.now() + 3600000).toISOString(), items }), 201)
    const url = `/quotes/${quote.id}`
    const draft = body(await request('GET', url))
    const issue = body(await request('POST', `${url}/versions/issue`, { expectedUpdatedAt: draft.updatedAt }), 201)
    const issued = body(await request('GET', `${url}/versions/${issue.id}`))
    const approvals = []
    for (const unit of devices) approvals.push(body(await request('POST', `${unit.url}/authorizations`, {
      kind: 'INTERVENTION', quoteVersionId: issued.id, channel: 'EMAIL', acceptedAt: issued.issuedAt,
      acceptedByRef: 'Persona sintética', evidenceReference: `correo-${randomUUID()}`, writtenText: 'Acepto el alcance de prueba de la versión.',
    }), 201))
    return { quote, url, issued, devices, approvals, order, customer }
  }
  const transition = (f, index, toStatus, authorizationId = f.approvals[index].id) =>
    request('POST', `${f.devices[index].url}/transition`, { toStatus, authorizationId })
  const template = (stage, serviceCode, config = {}) => request('POST', '/quality/templates', {
    stage, serviceCode, deviceType, approvalReference: 'Referencia sintética que no constituye una política', items: [{
      code: 'encendido', label: 'Encendido sintético', required: true, criteria: {
        instruction: 'Comprobar condición sintética del fixture', measurementRequired: false, evidenceRequired: false,
        allowNotApplicable: false, ...config,
      },
    }],
  })
  const runs = async unit => body(await request('GET', `${unit.url}/quality-runs`)).data
  const start = (f, index, stage, options) => request('POST', `${f.devices[index].url}/quality-runs`,
    { stage, authorizationId: f.approvals[index].id }, options)
  const runPath = (unit, run) => `${unit.url}/quality-runs/${run.id}`
  const setResult = (unit, run, check, outcome, options = {}) => request('PATCH', `${runPath(unit, run)}/checks/${check.id}`,
    { expectedUpdatedAt: run.updatedAt, outcome, ...options })
  const finish = (unit, run, options) => request('POST', `${runPath(unit, run)}/finalize`,
    { expectedUpdatedAt: run.updatedAt }, options)
  async function approveInitial(f, index = 0) {
    const unit = f.devices[index]
    body(await start(f, index, 'INITIAL'), 201)
    const [run] = await runs(unit)
    for (const check of run.checks) body(await setResult(unit, (await runs(unit))[0], check, 'PASSED', check.criteriaSnapshot.measurementRequired
      ? { measurement: { value: 7, unit: 'unidad sintética' } } : {}))
    body(await finish(unit, (await runs(unit))[0]))
  }
  async function failAudit(action) {
    await prisma.$executeRawUnsafe(`CREATE FUNCTION fail_qa_fin_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic audit regression'; END; $$`)
    await prisma.$executeRawUnsafe('CREATE TRIGGER fail_qa_fin_audit BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION fail_qa_fin_audit()')
    try { await action() }
    finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER fail_qa_fin_audit ON "AuditLog"')
      await prisma.$executeRawUnsafe('DROP FUNCTION fail_qa_fin_audit()')
    }
  }

  await t.test('01.3 fija plantillas equivalentes, transiciones, revisiones fallidas y nueva ejecución con evidencia privada', async () => {
    const f = await fixture({ units: 2, specialPart: true })
    const unit = f.devices[0]
    assert.equal((await transition(f, 0, 'REPAIRING')).statusCode, 422)
    assert.equal((await start(f, 0, 'INITIAL')).statusCode, 422)
    assert.equal((await request('GET', '/quality/templates', undefined, { actor: null })).statusCode, 401)
    const initial = body(await template('INITIAL', serviceCode), 201)
    body(await template('INITIAL', `${serviceCode}-labor`), 201)
    await assert.rejects(prisma.qualityTemplateVersion.update({ where: { id: initial.id }, data: { approvalReference: 'Cambio inválido' } }))
    const key = randomUUID()
    await failAudit(async () => assert.equal((await start(f, 0, 'INITIAL', { key })).statusCode, 500))
    assert.equal((await runs(unit)).length, 0)
    const initialRuns = await Promise.all([start(f, 0, 'INITIAL', { key }), start(f, 0, 'INITIAL', { key })])
    assert.deepEqual(body(initialRuns[0], 201), body(initialRuns[1], 201))
    const [draft] = await runs(unit)
    assert.equal(draft.checks.length, 1)
    assert.equal(draft.checks[0].sources.length, 2)
    const changes = await Promise.all([setResult(unit, draft, draft.checks[0], 'PASSED'), setResult(unit, draft, draft.checks[0], 'FAILED')])
    assert.deepEqual(changes.map(res => res.statusCode).sort(), [200, 409])
    body(await setResult(unit, (await runs(unit))[0], draft.checks[0], 'PASSED'))
    body(await finish(unit, (await runs(unit))[0]))
    body(await template('INITIAL', serviceCode, { measurementRequired: true }), 201)
    assert.equal((await runs(unit))[0].checks[0].criteriaSnapshot.measurementRequired, false)
    body(await transition(f, 0, 'REPAIRING'))
    body(await transition(f, 0, 'QUALITY_CHECK'))
    assert.equal((await transition(f, 0, 'READY_FOR_DELIVERY')).statusCode, 422)
    const checklist = { measurementRequired: true, evidenceRequired: true, allowNotApplicable: true }
    body(await template('FINAL', serviceCode, checklist), 201)
    body(await template('FINAL', `${serviceCode}-labor`, checklist), 201)
    body(await start(f, 0, 'FINAL'), 201)
    let final = (await runs(unit)).find(run => run.stage === 'FINAL')
    assert.equal((await transition(f, 0, 'READY_FOR_DELIVERY')).statusCode, 422)
    assert.equal((await setResult(unit, final, final.checks[0], 'NOT_APPLICABLE')).statusCode, 422)
    assert.equal((await setResult(unit, final, final.checks[0], 'FAILED')).statusCode, 422)
    body(await setResult(unit, final, final.checks[0], 'FAILED', { measurement: { value: 12, unit: 'unidad sintética' } }))
    final = (await runs(unit)).find(run => run.stage === 'FINAL')
    assert.equal((await finish(unit, final)).statusCode, 422)
    const attachment = `${runPath(unit, final)}/checks/${final.checks[0].id}/evidence`
    const boundary = 'synthetic-quality-only'
    const bytes = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="test.png"\r\nContent-Type: image/png\r\n\r\n`),
      png, Buffer.from(`\r\n--${boundary}--\r\n`)])
    const uploadKey = randomUUID()
    const upload = () => app.inject({ method: 'POST', url: `/api${attachment}`, payload: bytes, headers: {
      'idempotency-key': uploadKey, 'content-type': `multipart/form-data; boundary=${boundary}`,
      authorization: `Bearer ${app.jwt.sign({ sub: user.id })}`,
    } })
    const photos = await Promise.all([upload(), upload()])
    assert.deepEqual(body(photos[0], 201), body(photos[1], 201))
    assert.equal((await request('GET', attachment, undefined, { actor: outsider })).statusCode, 404)
    assert.equal((await request('GET', attachment.replace(unit.url, f.devices[1].url))).statusCode, 404)
    const file = await request('GET', attachment)
    assert.equal(file.statusCode, 200)
    assert.ok(file.rawPayload.equals(png))
    assert.match(file.headers['cache-control'], /no-store/)
    final = (await runs(unit)).find(run => run.stage === 'FINAL')
    body(await finish(unit, final))
    assert.equal((await transition(f, 0, 'READY_FOR_DELIVERY')).statusCode, 422)
    await assert.rejects(prisma.qualityRunCheck.update({ where: { id: final.checks[0].id }, data: { outcome: 'PASSED' } }))
    body(await transition(f, 0, 'REPAIRING'))
    body(await transition(f, 0, 'QUALITY_CHECK'))
    body(await start(f, 0, 'FINAL'), 201)
    const current = (await runs(unit)).find(run => run.stage === 'FINAL' && run.revision === 2)
    body(await setResult(unit, current, current.checks[0], 'NOT_APPLICABLE', { notApplicableReason: 'La función sintética no existe en el fixture' }))
    body(await finish(unit, (await runs(unit)).find(run => run.id === current.id)))
    body(await transition(f, 0, 'READY_FOR_DELIVERY'))
    assert.equal((await transition(f, 0, 'DELIVERED')).statusCode, 422)
    body(await request('POST', `${unit.url}/authorizations/${f.approvals[0].id}/revoke`, { reason: 'Revocación de prueba' }))
    assert.equal((await prisma.workOrderDevice.findUnique({ where: { id: unit.id } })).status, 'QUALITY_CHECK')
  })

  const register = async (f, amount, method) => body(await request('POST', `${f.url}/payments`, { amount, method }), 201)
  const cashAccount = () => prisma.financialAccount.create({ data: { name: 'Cuenta sintética de prueba' } })
  const paymentProof = (f, p, account, options = {}) => ({
    paymentId: p.id, method: p.method, accountId: account.id, sourceAmount: Number(p.amount), occurredAt: new Date().toISOString(),
    ...(p.method === 'CASH' ? { cashFolio: `FOL-${randomUUID()}` } : { bankMovementKey: `MOV-${randomUUID()}` }),
    originEvidence: { reference: 'Identificador del recibo o asiento sintético', text: 'Se cotejó el movimiento sintético con su importe y receptor.' },
    obligationEvidence: { reference: f.issued.snapshot.folio, text: 'La referencia sintética documenta la obligación autorizada.' }, ...options,
  })
  const reconcile = (f, payload, opts) => request('POST', `${f.url}/income-reconciliations`, payload, opts)
  const settle = async f => body(await request('GET', `${f.url}/settlement`))
  const balance = async account => (await prisma.financialAccount.findUnique({ where: { id: account.id } })).balance.toFixed(2)

  await t.test('01.4 concilia una sola vez, combina medios, distribuye por unidad y exige anticipo del repuesto', async () => {
    const f = await fixture({ units: 2, firstPart: true })
    const foreign = await fixture({ units: 2 })
    const account = await cashAccount()
    const [main, second] = await Promise.all(f.devices.map(async device => (await settle(f)).units.find(unit => unit.unitId === device.id)))
    const bank = await register(f, 150, 'SINPE')
    const sibling = await register(foreign, 150, 'SINPE')
    const bag = paymentProof(f, bank, account, { bankMovementKey: 'mov-01-qa-bank', allocations: [
      { quoteVersionUnitId: main.id, purpose: 'PART_ADVANCE', partServiceId: main.parts[0].id, amount: 100 },
      { quoteVersionUnitId: second.id, purpose: 'UNIT_BALANCE', amount: 50 },
    ] })
    assert.equal((await reconcile(foreign, bag)).statusCode, 422)
    assert.equal((await reconcile(f, { ...bag, sourceAmount: 149 })).statusCode, 422)
    const key = randomUUID()
    await failAudit(async () => assert.equal((await reconcile(f, bag, { key })).statusCode, 500))
    assert.equal(await balance(account), '0.00')
    assert.equal(await prisma.incomeReconciliation.count({ where: { quoteId: f.quote.id } }), 0)
    const retries = await Promise.all([reconcile(f, bag, { key }), reconcile(f, bag, { key })])
    const accredited = body(retries[0], 201)
    assert.deepEqual(accredited, body(retries[1], 201))
    const entry = `${f.url}/income-reconciliations/${accredited.id}`
    assert.equal(body(await request('GET', entry)).originEvidenceText, bag.originEvidence.text)
    assert.equal((await request('GET', entry, undefined, { actor: outsider })).statusCode, 404)
    assert.equal((await reconcile(foreign, paymentProof(foreign, sibling, account, { bankMovementKey: ' MOV-01-QA-BANK ' }))).statusCode, 409)
    assert.equal(await balance(account), '150.00')
    assert.equal((await settle(f)).units.find(unit => unit.id === main.id).parts[0].applied, '100.00')
    const offer = f.issued.units.find(unit => unit.workOrderDeviceId === f.devices[0].id)
    const part = offer.services.find(line => line.itemType === 'part')
    const permit = body(await request('POST', `${f.devices[0].url}/authorizations`, {
      kind: 'PURCHASE', quoteVersionId: f.issued.id, purchaseServiceId: part.id, channel: 'WHATSAPP',
      acceptedAt: f.issued.issuedAt, acceptedByRef: 'Cliente sintético', evidenceReference: 'Mensaje sintético de repuesto',
      writtenText: 'Autorizo comprar el repuesto importado de esta versión.',
    }), 201)
    const purchase = body(await request('POST', `${f.devices[0].url}/parts`, { description: part.description, priceCRC: 150, authorizationId: permit.id }), 201)
    const purchasePath = `${f.devices[0].url}/parts/${purchase.id}/transition`
    await approveInitial(f)
    assert.equal((await transition(f, 0, 'REPAIRING')).statusCode, 422)
    assert.equal((await request('POST', purchasePath, { toStatus: 'PURCHASED' })).statusCode, 422)
    const cash = await register(f, 80, 'CASH')
    const cashProof = paymentProof(f, cash, account, { allocations: [
      { quoteVersionUnitId: main.id, purpose: 'PART_ADVANCE', partServiceId: main.parts[0].id, amount: 80 },
    ] })
    body(await reconcile(f, cashProof), 201)
    body(await request('POST', purchasePath, { toStatus: 'PURCHASED' }))
    body(await transition(f, 0, 'REPAIRING'))
    assert.equal((await request('POST', `${f.url}/payments/${cash.id}/reverse-accreditation`,
      { reason: 'Corrección sintética posterior a compra', reference: 'prueba' })).statusCode, 422)
    const wire = await register(f, 25, 'BANK_TRANSFER')
    body(await reconcile(f, paymentProof(f, wire, account)), 201)
    const wrongUnit = (await settle(foreign)).units[0]
    assert.equal((await request('POST', `${f.url}/payments/${wire.id}/allocations`, { allocations: [
      { quoteVersionUnitId: wrongUnit.id, purpose: 'UNIT_BALANCE', amount: 25 },
    ] })).statusCode, 422)
    const allocation = () => request('POST', `${f.url}/payments/${wire.id}/allocations`, { allocations: [
      { quoteVersionUnitId: second.id, purpose: 'UNIT_BALANCE', amount: 25 },
    ] })
    const racingAllocations = await Promise.all([allocation(), allocation()])
    assert.deepEqual(racingAllocations.map(res => res.statusCode).sort(), [201, 422])
    assert.equal(await balance(account), '255.00')
    assert.equal((await settle(f)).units.find(unit => unit.id === second.id).balance, '25.00')
    const summary = body(await request('GET', `${f.url}/payments`)).summary
    assert.equal(summary.confirmedForQuote, '255.00')
    assert.equal(summary.pendingReconciliation, '0.00')
  })

  await t.test('01.4 bloquea referencias de legado, corrige una acreditación sin cambiar custodia y conserva los movimientos', async () => {
    const f = await fixture({ firstPart: true })
    const account = await cashAccount()
    const pay = await register(f, 180, 'CASH')
    const folio = 'FOLIO-QA-REVERSIÓN'.replace('Ó', 'O')
    const historical = await prisma.financialTransaction.create({ data: {
      accountId: account.id, type: 'OWNER_INVESTMENT', amount: 180, reference: ' Ref Legado QAF ',
      description: 'Aporte anterior sintético', isConfirmed: true,
    } })
    assert.equal((await reconcile(f, paymentProof(f, pay, account, { cashFolio: 'REFLEGADOQAF' }))).statusCode, 409)
    const unit = (await settle(f)).units[0]
    const originalProof = paymentProof(f, pay, account, { cashFolio: folio, allocations: [
      { quoteVersionUnitId: unit.id, purpose: 'UNIT_BALANCE', amount: 180 },
    ] })
    assert.equal((await reconcile(f, originalProof)).statusCode, 422)
    assert.equal(await balance(account), '0.00')
    const income = body(await reconcile(f, { ...originalProof, allocations: [{ quoteVersionUnitId: unit.id,
      purpose: 'PART_ADVANCE', partServiceId: unit.parts[0].id, amount: 180 }] }), 201)
    const original = await prisma.payment.findUniqueOrThrow({ where: { id: pay.id } })
    assert.equal((await request('POST', `/financial/transactions/${original.transactionId}/void`, { reason: 'No permitida' })).statusCode, 422)
    assert.equal((await request('GET', `${f.url}/settlement`, undefined, { actor: null })).statusCode, 401)
    const reversal = `${f.url}/payments/${pay.id}/reverse-accreditation`
    const correction = { reason: 'Corrección sintética respaldada', reference: 'nota sintética' }
    const key = randomUUID()
    const response = await Promise.all([request('POST', reversal, correction, { key }), request('POST', reversal, correction, { key })])
    assert.deepEqual(body(response[0]), body(response[1]))
    assert.equal(await balance(account), '0.00')
    assert.equal((await settle(f)).units[0].balance, '280.00')
    assert.equal((await prisma.workOrderDevice.findUnique({ where: { id: f.devices[0].id } })).status, 'APPROVED')
    assert.equal((await prisma.financialTransaction.findUnique({ where: { id: historical.id } })).type, 'OWNER_INVESTMENT')
    assert.equal(await prisma.paymentAllocation.count({ where: { reconciliationId: income.id } }), 1)
    const repeat = await register(f, 180, 'CASH')
    assert.equal((await reconcile(f, paymentProof(f, repeat, account, { cashFolio: folio }))).statusCode, 409)
  })

  const closing = (f, index) => `${f.devices[index].url}/handover`
  function closingBody(f, index, kind, performedAt, only) {
    const offer = f.issued.units.find(unit => unit.workOrderDeviceId === f.devices[index].id)
    return {
      kind, authorizationId: f.approvals[index]?.id, recipient: 'Receptor sintético', condition: 'Condición de salida sintética',
      accessories: ['Cargador sintético'], ...(kind === 'RETURNED' && { returnReason: 'Devolución a solicitud registrada' }),
      evidence: { channel: 'SIGNED', reference: 'Firma sintética del cierre', text: 'Firma sintética de conformidad de salida física.' },
      performed: performedAt ? offer.services.filter(line => line.itemType !== 'part' && (!only || only.includes(line.id)))
        .map(line => ({ serviceId: line.id, performedAt, summary: 'Trabajo sintético efectivamente realizado' })) : [],
    }
  }
  const newTemplates = async (code, mixed = false) => {
    for (const stage of ['INITIAL', 'FINAL']) {
      body(await template(stage, code), 201)
      if (mixed) body(await template(stage, `${code}-labor`, { instruction: 'Control diferente del segundo servicio sintético' }), 201)
    }
  }
  const passage = async (f, index, statuses = []) => {
    body(await transition(f, index, 'REPAIRING'))
    const performedAt = new Date().toISOString()
    body(await transition(f, index, 'QUALITY_CHECK'))
    body(await start(f, index, 'FINAL'), 201)
    const unit = f.devices[index]
    const first = (await runs(unit)).find(run => run.stage === 'FINAL')
    for (const [index, check] of first.checks.entries()) body(await setResult(unit, (await runs(unit)).find(run => run.id === first.id),
      check, typeof statuses === 'function' ? statuses(check) : statuses[index] ?? 'PASSED'))
    body(await finish(unit, (await runs(unit)).find(run => run.id === first.id)))
    return performedAt
  }
  const fund = async (f, account, method, allocations) => {
    const p = await register(f, allocations.reduce((sum, row) => sum + row.amount, 0), method)
    body(await reconcile(f, paymentProof(f, p, account, { allocations })), 201)
    return p
  }

  await t.test('01.5 mantenimiento y software, entrega única, coberturas distintas y reingreso verificable', async () => {
    const code = 'cierre-mantenimiento'
    const f = await fixture({ specialPart: true, handoverCode: code })
    const other = await fixture({ handoverCode: code })
    const unit = f.devices[0]
    const offer = f.issued.units[0]
    await newTemplates(code, true)
    await approveInitial(f)
    const done = await passage(f, 0)
    const data = closingBody(f, 0, 'REPAIRED', done)
    assert.equal((await request('POST', closing(f, 0), data)).statusCode, 422)
    body(await transition(f, 0, 'READY_FOR_DELIVERY'))
    assert.equal((await request('POST', closing(f, 0), data)).statusCode, 422)
    const account = await cashAccount()
    await fund(f, account, 'SINPE', [{ quoteVersionUnitId: offer.id, purpose: 'UNIT_BALANCE', amount: 110 }])
    assert.equal((await request('POST', closing(f, 0), { ...data, authorizationId: other.approvals[0].id })).statusCode, 422)
    assert.equal((await request('POST', closing(f, 0), { ...data, performed: data.performed.slice(0, 1) })).statusCode, 422)
    const boundary = 'synthetic-handover-boundary'
    const photoPayload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="synthetic.png"\r\nContent-Type: image/png\r\n\r\n`),
      png, Buffer.from(`\r\n--${boundary}--\r\n`),
    ])
    const stagedPhoto = body(await app.inject({ method: 'POST', url: `/api${closing(f, 0)}/photo`, payload: photoPayload,
      headers: { authorization: `Bearer ${app.jwt.sign({ sub: user.id })}`, 'idempotency-key': randomUUID(),
        'content-type': `multipart/form-data; boundary=${boundary}` } }), 201)
    data.evidence.photoId = stagedPhoto.id
    const key = randomUUID()
    await failAudit(async () => assert.equal((await request('POST', closing(f, 0), data, { key })).statusCode, 500))
    assert.equal(await prisma.unitHandover.count({ where: { workOrderDeviceId: unit.id } }), 0)
    assert.equal(await prisma.warranty.count({ where: { workOrderDeviceId: unit.id } }), 0)
    const both = await Promise.all([0, 1].map(() => request('POST', closing(f, 0), data, { key })))
    const result = body(both[0], 201)
    assert.deepEqual(body(both[1], 201), result)
    assert.equal((await request('POST', closing(f, 0), closingBody(f, 0, 'RETURNED'))).statusCode, 409)
    assert.equal((await request('GET', closing(f, 0), undefined, { actor: null })).statusCode, 401)
    assert.equal((await request('GET', closing(f, 0), undefined, { actor: outsider })).statusCode, 404)
    const returnedPhoto = await request('GET', `${closing(f, 0)}/photo`)
    assert.equal(returnedPhoto.statusCode, 200)
    assert.ok(returnedPhoto.rawPayload.equals(png))
    assert.equal((await request('GET', `${closing(f, 0)}/photo`, undefined, { actor: null })).statusCode, 401)
    const certificate = body(await request('GET', `/warranties/certificates/${result.certificateId}`))
    assert.equal(certificate.snapshot.schemaVersion, 2)
    assert.equal(certificate.snapshot.coverages.length, 2)
    assert.notEqual(certificate.snapshot.coverages[0].expiresAt, certificate.snapshot.coverages[1].expiresAt)
    assert.ok(certificate.snapshot.coverages.every(item => item.startsAt === certificate.snapshot.operation.date))
    const verified = body(await request('POST', '/public/certificates/verify', { token: certificate.verificationPath.split('#')[1] }, { actor: null }))
    assert.equal(verified.coverages.length, 2)
    assert.doesNotMatch(JSON.stringify(verified), /Receptor|Cargador|Mantenimiento sintético|Firma/)
    assert.equal((await request('GET', `/warranties/certificates/${result.certificateId}`, undefined, { actor: null })).statusCode, 401)
    assert.equal((await request('GET', `${closing(f, 0)}/document`)).statusCode, 404)
    await assert.rejects(prisma.unitHandover.update({ where: { id: result.id }, data: { recipientRef: 'Cambio inválido' } }))
    assert.equal((await request('POST', `/warranties/sources/repair/${unit.id}/certificates`, { fromHandover: true })).statusCode, 409)
    body(await request('POST', `/warranties/certificates/${result.certificateId}/revoke`, { reason: 'Reemisión documental sintética' }))
    const reissue = body(await request('POST', `/warranties/sources/repair/${unit.id}/certificates`, { fromHandover: true }), 201)
    const after = body(await request('GET', `/warranties/certificates/${reissue.id}`))
    assert.deepEqual(after.snapshot.coverages, certificate.snapshot.coverages)
    assert.equal(after.snapshot.version, 2)
    const intake = { customerId: f.customer.id, workflowVersion: 1, receptions: [{
      stage: 'WORKSHOP', device: { existingDeviceId: unit.deviceId },
      records: { problemReported: 'Reingreso sintético', observations: { physicalCondition: 'Rayón leve',
        functions: [{ name: 'Pantalla', state: 'NOT_CHECKED' }] }, accessories: [] },
    }] }
    body(await request('POST', '/workorders', intake), 201)
    assert.equal((await request('POST', '/workorders', intake)).statusCode, 409)
    assert.equal((await prisma.workOrderDevice.findUnique({ where: { id: unit.id } })).status, 'DELIVERED')
  })

  await t.test('01.6 repuesto nacional e importado, anticipos y diferencia entre fondo aplicado a cada equipo', async () => {
    const code = 'cierre-repuestos'
    await newTemplates(code)
    for (const mode of ['NATIONAL', 'IMPORTED']) {
      const f = await fixture({ firstPart: true, partMode: mode, handoverCode: code, units: 2 })
      const a = f.issued.units.find(item => item.workOrderDeviceId === f.devices[0].id)
      const b = f.issued.units.find(item => item.workOrderDeviceId === f.devices[1].id)
      const part = a.services.find(item => item.itemType === 'part')
      const permit = body(await request('POST', `${f.devices[0].url}/authorizations`, {
        kind: 'PURCHASE', quoteVersionId: f.issued.id, purchaseServiceId: part.id, channel: 'WHATSAPP',
        acceptedAt: f.issued.issuedAt, acceptedByRef: 'Cliente sintético', evidenceReference: 'Compra sintética',
        writtenText: 'Autorización sintética de la compra de repuesto.',
      }), 201)
      const purchase = body(await request('POST', `${f.devices[0].url}/parts`, {
        description: part.description, priceCRC: 180, authorizationId: permit.id,
      }), 201)
      const buying = `${f.devices[0].url}/parts/${purchase.id}/transition`
      assert.equal((await request('POST', buying, { toStatus: 'PURCHASED' })).statusCode, 422)
      const account = await cashAccount()
      await fund(f, account, 'BANK_TRANSFER', [
        { quoteVersionUnitId: a.id, purpose: 'PART_ADVANCE', partServiceId: part.id, amount: 180 },
        { quoteVersionUnitId: b.id, purpose: 'UNIT_BALANCE', amount: 100 },
      ])
      body(await request('POST', buying, { toStatus: 'PURCHASED' }))
      await approveInitial(f)
      const done = await passage(f, 0)
      body(await transition(f, 0, 'READY_FOR_DELIVERY'))
      assert.equal((await request('POST', closing(f, 0), closingBody(f, 0, 'REPAIRED', done))).statusCode, 422)
      await fund(f, account, 'CASH', [{ quoteVersionUnitId: a.id, purpose: 'UNIT_BALANCE', amount: 100 }])
      const result = body(await request('POST', closing(f, 0), closingBody(f, 0, 'REPAIRED', done)), 201)
      assert.equal(await prisma.handoverAllocation.count({ where: { handoverId: result.id } }), 2)
      assert.equal((await prisma.workOrderDevice.findUnique({ where: { id: f.devices[1].id } })).status, 'APPROVED')
      assert.equal((await settle(f)).units.find(item => item.id === b.id).balance, '0.00')
    }
  })

  await t.test('01.5 devolución con saldo pendiente y devolución parcial con cobertura del servicio realizado', async () => {
    remoteAddress = '127.0.0.2'
    const code = 'cierre-parcial'
    await newTemplates(code, true)
    const untouched = await fixture({ handoverCode: code })
    const recorded = await register(untouched, 25, 'CASH')
    assert.equal((await request('POST', `${untouched.url}/reject`, { reason: 'Retiro con abono pendiente' })).statusCode, 422)
    const giveBack = closingBody(untouched, 0, 'RETURNED')
    await assert.rejects(prisma.workOrderDevice.update({ where: { id: untouched.devices[0].id }, data: { status: 'CLOSED' } }))
    const competing = await Promise.all([0, 1].map(() => request('POST', closing(untouched, 0), giveBack)))
    assert.deepEqual(competing.map(res => res.statusCode).sort(), [201, 409])
    const returned = body(competing.find(res => res.statusCode === 201), 201)
    assert.equal(returned.certificateId, null)
    const receiptPath = `${closing(untouched, 0)}/document`
    const document = await request('GET', receiptPath)
    assert.equal(document.statusCode, 200)
    assert.doesNotMatch(document.body, /Firma sintética/)
    assert.equal((await request('GET', receiptPath, undefined, { actor: null })).statusCode, 401)
    assert.equal((await prisma.payment.findUnique({ where: { id: recorded.id } })).isVoided, false)
    const account = await cashAccount()
    body(await reconcile(untouched, paymentProof(untouched, recorded, account)), 201)
    assert.equal((await prisma.workOrderDevice.findUnique({ where: { id: untouched.devices[0].id } })).status, 'CLOSED')
    assert.equal((await request('POST', `/warranties/sources/repair/${untouched.devices[0].id}/certificates`, { fromHandover: true })).statusCode, 422)
    assert.equal((await request('GET', receiptPath)).body, document.body)

    const partial = await fixture({ specialPart: true, handoverCode: code })
    await approveInitial(partial)
    const done = await passage(partial, 0, check => check.sources.some(source => source.templateItem.templateVersion.serviceCode.endsWith('-labor'))
      ? 'FAILED' : 'PASSED')
    const only = partial.issued.units[0].services.filter(item => item.itemType === 'service').map(item => item.id)
    const result = body(await request('POST', closing(partial, 0), closingBody(partial, 0, 'RETURNED', done, only)), 201)
    const cert = body(await request('GET', `/warranties/certificates/${result.certificateId}`))
    assert.equal(cert.snapshot.handover.kind, 'RETURNED')
    assert.equal(cert.snapshot.coverages.length, 1)
    assert.equal(cert.snapshot.coverages[0].service, 'Mantenimiento sintético')
    assert.equal(await prisma.handoverAllocation.count({ where: { handoverId: result.id } }), 0)

    const unresolved = await fixture({ specialPart: true, handoverCode: code })
    await approveInitial(unresolved)
    body(await transition(unresolved, 0, 'REPAIRING'))
    const partialDone = new Date().toISOString()
    const unverified = body(await request('POST', closing(unresolved, 0), closingBody(unresolved, 0, 'RETURNED', partialDone,
      unresolved.issued.units[0].services.filter(item => item.itemType === 'service').map(item => item.id))), 201)
    assert.equal(unverified.certificateId, null)
    assert.equal(body(await request('GET', closing(unresolved, 0))).closed.coverageReviewRequired, true)
    assert.equal((await request('POST', `/warranties/sources/repair/${unresolved.devices[0].id}/certificates`, { fromHandover: true })).statusCode, 422)
  })

  await t.test('01.6 cancela antes de intervenir, sin inventar pagos, QA ni garantía para la devolución', async () => {
    const cancelled = await fixture({ handoverCode: 'cancelado-sin-intervencion' })
    const cancellationPath = `${cancelled.url}/reject`
    const reason = { reason: 'Cancelación sintética antes de intervenir' }
    const operation = { key: randomUUID() }
    const first = body(await request('POST', cancellationPath, reason, operation))
    assert.equal(first.data.status, 'REJECTED')
    assert.deepEqual(body(await request('POST', cancellationPath, reason, operation)), first)
    assert.equal((await transition(cancelled, 0, 'REPAIRING')).statusCode, 422)
    const result = body(await request('POST', closing(cancelled, 0), closingBody(cancelled, 0, 'RETURNED')), 201)
    assert.equal(result.certificateId, null)
    assert.equal(await prisma.qualityRun.count({ where: { workOrderDeviceId: cancelled.devices[0].id } }), 0)
    assert.equal(await prisma.payment.count({ where: { quoteId: cancelled.quote.id } }), 0)
  })
})
