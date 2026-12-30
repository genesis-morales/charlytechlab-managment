const test = require('node:test')
const assert = require('node:assert/strict')
const { createHash, randomBytes, randomUUID } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')

const url = new URL(process.env.TEST_DATABASE_URL || 'http://invalid')
const storage = process.env.CTLAB_PRIVATE_INTAKE_DIR
if (process.env.ISOLATED_DATABASE_TEST !== '1' || url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' ||
    !/^\/ctlab_test_[a-f0-9]+$/.test(url.pathname) || process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL ||
    process.env.DIRECT_URL !== process.env.TEST_DATABASE_URL ||
    !storage || path.basename(storage) !== 'private-intakes' || !path.basename(path.dirname(storage)).startsWith('ctlab-db-')) {
  throw new Error('Ejecutá esta suite con scripts/run-integration.mjs y almacenamiento temporal verificado')
}
const { createApp } = require('../dist/app.js')
const { prisma } = require('../dist/lib/db.js')

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII=', 'base64')
const views = ['BASE', 'DISPLAY', 'KEYBOARD', 'LEFT_SIDE', 'RIGHT_SIDE', 'SERIAL', 'DAMAGE']
const fields = () => ({
  problemReported: 'Problema sintético <entrada>',
  observations: {
    physicalCondition: 'Marca sintética',
    functions: [{ name: 'Batería', state: 'DEFECTIVE' }, { name: 'Pantalla', state: 'NOT_CHECKED' }],
    internalNotes: 'NOTA_RESERVADA_INTK',
    photoOmissions: [],
  },
  accessories: [{ name: 'Cargador sintético', quantity: 2, condition: 'En buen estado' }],
})
const newEntry = (code, stage = 'WORKSHOP', records = fields()) => ({
  device: { newDevice: { deviceType: 'Laptop', brand: 'Prueba', model: 'INTK', serialNumber: code } }, stage, records,
})
const receptionPath = (order, unit) => `/workorders/${order.id}/devices/${unit.id}/intakes`
const closedFixture = {
  customer: 'intake-legacy-customer', order: 'intake-legacy-order', unit: 'intake-legacy-unit', device: 'intake-legacy-device',
}

test('recepción individual, custodia inicial y evidencias privadas', async t => {
  const app = await createApp()
  await app.ready()
  t.after(async () => { await app.close(); await prisma.$disconnect() })
  const user = async () => prisma.user.create({
    data: { email: `${randomUUID()}@example.invalid`, name: 'Operador sintético', passwordHash: randomBytes(32).toString('hex') },
  })
  const initialActor = await user()
  const secondActor = await user()
  const token = actor => ({ authorization: `Bearer ${app.jwt.sign({ sub: actor.id })}` })
  const request = (method, url, payload, options = {}) => app.inject({
    method, url: `/api${url}`, payload,
    headers: { ...(options.anonymous ? {} : token(options.actor ?? initialActor)), 'idempotency-key': options.key ?? randomUUID() },
  })
  const customer = await prisma.customer.create({ data: { name: 'Cliente sintético INTK', phone: '00000000' } })
  const createOrder = (entries, customerId = customer.id, options) =>
    request('POST', '/workorders', { workflowVersion: 1, customerId, receptions: entries }, options)
  const body = (response, expected = 200) => {
    assert.equal(response.statusCode, expected, `${response.statusCode} ${response.body}`)
    return response.json()
  }
  const upload = (url, view, bytes = png, options = {}) => {
    const boundary = 'intake-synthetic-boundary'
    const content = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="sintetica.png"\r\nContent-Type: image/png\r\n\r\n`),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ])
    return app.inject({
      method: 'POST', url: `/api${url}/evidence?view=${view}`, payload: content,
      headers: { ...token(options.actor ?? initialActor), 'idempotency-key': options.key ?? randomUUID(),
        'content-type': `multipart/form-data; boundary=${boundary}` },
    })
  }
  let order, base, primary

  await t.test('ordena varios equipos con condiciones y accesorios separados, anexión y reintento exacto', async () => {
    assert.deepEqual(body(await request('GET', '/workorders/intake-capabilities')), { version: 1, handover: true })
    assert.equal((await request('GET', '/workorders/intake-capabilities', undefined, { anonymous: true })).statusCode, 401)
    const key = randomUUID()
    const second = fields()
    second.accessories = []
    second.observations.physicalCondition = 'Otra condición de ingreso'
    const entries = [newEntry('INTK-MULTI1'), newEntry('INTK-MULTI2', 'PICKUP', second)]
    const results = await Promise.all([createOrder(entries, customer.id, { key }), createOrder(entries, customer.id, { key })])
    order = body(results[0], 201)
    assert.deepEqual(body(results[1], 201), order)
    assert.equal(order.units.length, 2)
    assert.notEqual(order.units[0].intakeId, order.units[1].intakeId)
    assert.equal(body(await request('GET', `/workorders/${order.id}`)).devices.length, 2)
    base = receptionPath(order, order.units[0])
    primary = `${base}/${order.units[0].intakeId}`
    const first = body(await request('GET', base)).data[0]
    const other = body(await request('GET', receptionPath(order, order.units[1]))).data[0]
    assert.deepEqual(first.accessories, fields().accessories)
    assert.deepEqual(first.observations.functions.map(item => item.state), ['DEFECTIVE', 'NOT_CHECKED'])
    assert.equal(other.observations.physicalCondition, second.observations.physicalCondition)
    assert.deepEqual(other.accessories, [])
    const receipt = await prisma.idempotencyRecord.findUnique({ where: { userId_key: { userId: initialActor.id, key } } })
    assert.deepEqual(receipt.response, order)
    assert.equal(JSON.stringify(receipt).includes('NOTA_RESERVADA_INTK'), false)
    const audit = await prisma.auditLog.findFirst({ where: { entityId: order.id } })
    assert.deepEqual(Object.keys(audit.data), ['requestHash'])
    const appendKey = randomUUID()
    const append = () => request('POST', `/workorders/${order.id}/devices`,
      { workflowVersion: 1, reception: newEntry('INTK-APPENDED') }, { key: appendKey })
    assert.deepEqual(body(await append(), 201), body(await append(), 201))
    assert.equal(body(await request('GET', `/workorders/${order.id}`)).devices.length, 3)
    assert.equal((await request('POST', `/workorders/${order.id}/devices`, { deviceType: 'Legacy', problem: 'Sintético' })).statusCode, 422)
  })

  await t.test('reingresa una ficha con salida histórica verificable, sin modificar ni inferir el historial', async () => {
    const legacy = body(await request('GET', `/workorders/${closedFixture.order}`))
    assert.equal(legacy.devices[0].workflowVersion, null)
    assert.equal(legacy.devices[0].device.physicalCondition, 'Condición anterior')
    assert.equal(legacy.devices[0].history[0].id, 'intake-legacy-delivery')
    assert.equal(await prisma.intakeRecord.count({ where: { workOrderDeviceId: closedFixture.unit } }), 0)
    const existing = [{ stage: 'WORKSHOP', device: { existingDeviceId: closedFixture.device }, records: fields() }]
    assert.equal((await createOrder(existing, customer.id)).statusCode, 404)
    const attempts = await Promise.all(existing.map(() => createOrder(existing, closedFixture.customer))
      .concat(createOrder(existing, closedFixture.customer)))
    assert.deepEqual(attempts.map(result => result.statusCode).sort(), [201, 409])
    const current = body(attempts.find(result => result.statusCode === 201), 201)
    assert.equal(body(await request('GET', `/workorders/${current.id}`)).devices[0].deviceId, closedFixture.device)
    assert.deepEqual(body(await request('GET', `/workorders/${closedFixture.order}`)), legacy)
    assert.equal(await prisma.device.count({ where: { customerId: closedFixture.customer } }), 1)
    const list = body(await request('GET', `/devices?customerId=${closedFixture.customer}&q=INTAKE-LEGACY`))
    assert.equal(list.data.length, 1)
    assert.equal(list.data[0].workOrderDevices.length, 2)
    assert.equal((await request('GET', receptionPath({ id: closedFixture.order }, { id: closedFixture.unit }))).statusCode, 404)
    assert.equal((await request('GET', '/devices')).statusCode, 400)
    assert.equal(body(await request('GET', `/devices?customerId=${customer.id}&q=INTAKE-LEGACY`)).data.length, 0)
    assert.equal((await createOrder([newEntry('intake-legacy-serial')], closedFixture.customer)).statusCode, 409)
    const uncertain = await prisma.device.create({
      data: { ownerType: 'CUSTOMER', customerId: closedFixture.customer, deviceType: 'Laptop', model: 'Custodia incierta' },
    })
    const incomplete = await prisma.workOrderDevice.create({
      data: { workOrderId: closedFixture.order, deviceId: uncertain.id, status: 'CLOSED', problem: 'Historial sintético incompleto' },
    })
    const incompleteEntry = [{ ...existing[0], device: { existingDeviceId: uncertain.id } }]
    assert.equal((await createOrder(incompleteEntry, closedFixture.customer)).statusCode, 409)
    await prisma.workOrderStatusHistory.createMany({ data: [
      { workOrderDeviceId: incomplete.id, toStatus: 'DELIVERED', createdAt: new Date('2026-11-18T10:00:00Z') },
      { workOrderDeviceId: incomplete.id, fromStatus: 'DELIVERED', toStatus: 'WARRANTY_CLAIM', createdAt: new Date('2026-11-20T10:00:00Z') },
      { workOrderDeviceId: incomplete.id, fromStatus: 'WARRANTY_CLAIM', toStatus: 'CLOSED', createdAt: new Date('2026-11-21T10:00:00Z') },
    ] })
    assert.equal((await createOrder(incompleteEntry, closedFixture.customer)).statusCode, 409)
  })

  await t.test('edición concurrente y cierre detectan la revisión anterior', async () => {
    const draft = body(await request('GET', base)).data[0]
    const patch = { ...fields(), expectedUpdatedAt: draft.updatedAt }
    const changed = { ...patch, problemReported: 'Otro problema sintético' }
    const results = await Promise.all([request('PATCH', primary, patch), request('PATCH', primary, changed)])
    assert.deepEqual(results.map(result => result.statusCode).sort(), [200, 409])
    assert.equal((await request('POST', `${primary}/finalize`, patch)).statusCode, 409)
    const fresh = body(await request('GET', base)).data[0]
    assert.notEqual(fresh.updatedAt, draft.updatedAt)
    assert.equal((await request('POST', `${primary}/finalize`, { ...fields(), expectedUpdatedAt: fresh.updatedAt })).statusCode, 422)
  })

  await t.test('la carga y descarga exigen sesión, autor, orden, unidad y revisión exactos', async () => {
    assert.equal((await request('GET', base, undefined, { anonymous: true })).statusCode, 401)
    assert.equal((await request('GET', base, undefined, { actor: secondActor })).statusCode, 404)
    assert.equal((await upload(primary, 'TOP', png, { actor: secondActor })).statusCode, 404)
    assert.equal((await upload(primary, 'TOP', Buffer.from('archivo sintético sin formato'))).statusCode, 400)
    const key = randomUUID()
    const [first, retry] = await Promise.all([upload(primary, 'TOP', png, { key }), upload(primary, 'TOP', png, { key })])
    const evidence = body(first, 201)
    assert.deepEqual(body(retry, 201), evidence)
    assert.equal((await upload(primary, 'BASE', png, { key })).statusCode, 409)
    const resource = `${primary}/evidence/${evidence.id}/content`
    const content = await request('GET', resource)
    assert.equal(content.statusCode, 200)
    assert.equal(content.headers['content-type'], 'image/png')
    assert.match(content.headers['cache-control'], /no-store/)
    assert.ok(content.rawPayload.equals(png))
    assert.equal((await request('GET', resource, undefined, { anonymous: true })).statusCode, 401)
    assert.equal((await request('GET', resource, undefined, { actor: secondActor })).statusCode, 404)
    assert.equal((await request('GET', resource.replace(order.units[0].id, order.units[1].id))).statusCode, 404)
    assert.equal((await request('GET', resource.replace(order.id, closedFixture.order))).statusCode, 404)
    assert.equal((await request('GET', `/public/evidence/${evidence.id}`, undefined, { anonymous: true })).statusCode, 404)
    const images = await prisma.privateEvidence.findMany({ where: { workOrderDeviceId: order.units[0].id } })
    assert.equal(images.length, 1)
    await assert.rejects(prisma.privateEvidence.update({
      where: { id: evidence.id }, data: { contentDigest: '1'.repeat(64) },
    }))
    assert.ok(!JSON.stringify(body(await request('GET', base))).includes(images[0].storageKey))
    await assert.rejects(prisma.intakeEvidence.create({
      data: { intakeId: order.units[1].intakeId, workOrderDeviceId: order.units[1].id, evidenceId: evidence.id, view: 'TOP' },
    }), error => error.code === 'P2003')
    await fs.writeFile(path.join(storage, images[0].storageKey), Buffer.from('objeto sintético alterado'))
    try {
      assert.equal((await request('GET', resource)).statusCode, 404)
      const draft = body(await request('GET', base)).data[0]
      const finalFields = fields()
      finalFields.observations.photoOmissions = views.map(view => ({ view, reason: 'Justificación sintética disponible' }))
      const closure = await request('POST', `${primary}/finalize`, { ...finalFields, expectedUpdatedAt: draft.updatedAt })
      assert.equal(closure.statusCode, 422)
      assert.match(closure.body, /no se pudo verificar/)
      assert.equal((await request('GET', `${primary}/copy`)).statusCode, 404)
    } finally {
      await fs.writeFile(path.join(storage, images[0].storageKey), png)
    }
  })

  await t.test('finaliza copia exacta, protege registros cerrados y conserva revisiones anteriores', async () => {
    const current = body(await request('GET', base)).data[0]
    const finalFields = fields()
    finalFields.observations.photoOmissions = views.map(view => ({ view, reason: 'Vista no disponible en este caso de prueba' }))
    const payload = { ...finalFields, expectedUpdatedAt: current.updatedAt }
    const key = randomUUID()
    const [one, two] = await Promise.all([
      request('POST', `${primary}/finalize`, payload, { key }), request('POST', `${primary}/finalize`, payload, { key }),
    ])
    assert.deepEqual(body(one), body(two))
    const copy = await request('GET', `${primary}/copy`)
    assert.equal(copy.statusCode, 200)
    assert.match(copy.headers['content-disposition'], /attachment/)
    assert.match(copy.body, /&lt;entrada&gt;/)
    assert.match(copy.body, /Defectuoso/)
    assert.match(copy.body, /No verificado/)
    assert.match(copy.body, /Cargador sintético/)
    assert.doesNotMatch(copy.body, /NOTA_RESERVADA_INTK|Vista no disponible/)
    assert.equal((await request('GET', `${primary}/copy`, undefined, { actor: secondActor })).statusCode, 404)
    assert.equal(sha(copy.rawPayload), (await prisma.intakeRecord.findUnique({ where: { id: current.id } })).copyDigest)
    assert.equal((await request('PATCH', primary, payload)).statusCode, 409)
    assert.equal((await upload(primary, 'DAMAGE')).statusCode, 409)
    await assert.rejects(prisma.intakeRecord.update({ where: { id: current.id }, data: { problemReported: 'Cambio inválido' } }))
    await assert.rejects(prisma.intakeEvidence.deleteMany({ where: { intakeId: current.id } }))
    assert.equal((await request('POST', base, { ...fields(), stage: 'WORKSHOP' })).statusCode, 422)
    const revision = body(await request('POST', base, { ...fields(), stage: 'WORKSHOP', correctionReason: 'Corrección sintética' }), 201)
    assert.notEqual(revision.id, current.id)
    assert.equal((await request('GET', `${primary}/copy`)).body, copy.body)
    const revised = body(await request('GET', base)).data.find(record => record.id === revision.id)
    assert.equal(revised.revision, 2)
    assert.equal(revised.evidence.length, 0)
  })

  await t.test('recogida y entrada al taller registran observaciones independientes', async () => {
    const pickupBase = receptionPath(order, order.units[1])
    const record = body(await request('GET', pickupBase)).data[0]
    const pickup = `${pickupBase}/${record.id}`
    assert.equal(record.stage, 'PICKUP')
    assert.equal((await request('POST', pickupBase, { ...fields(), stage: 'WORKSHOP' })).statusCode, 409)
    body(await request('POST', `${pickup}/finalize`, { ...fields(), expectedUpdatedAt: record.updatedAt }))
    assert.equal((await request('GET', `${pickup}/copy`)).statusCode, 404)
    body(await request('POST', pickupBase, { ...fields(), stage: 'WORKSHOP', problemReported: 'Observación al llegar al taller' }), 201)
    const versions = body(await request('GET', pickupBase)).data
    assert.equal(versions.length, 2)
    assert.notEqual(versions[0].problemReported, versions[1].problemReported)
    assert.deepEqual(versions.map(version => version.stage).sort(), ['PICKUP', 'WORKSHOP'])
  })

  await t.test('un error revierte el alta completa y el reintento vuelve a crear sólo una orden', async () => {
    const key = randomUUID()
    const before = await prisma.workOrder.count({ where: { customerId: customer.id } })
    const entries = [newEntry('INTK-ROLLBACK'), newEntry('INTK-ROLLBACK')]
    assert.equal((await createOrder(entries, customer.id, { key })).statusCode, 409)
    assert.equal(await prisma.device.count({ where: { serialNumber: 'INTK-ROLLBACK' } }), 0)
    assert.equal(await prisma.workOrder.count({ where: { customerId: customer.id } }), before)
    assert.equal(await prisma.idempotencyRecord.count({ where: { key } }), 0)
    entries[1] = newEntry('INTK-ROLLBACK-2')
    const created = body(await createOrder(entries, customer.id, { key }), 201)
    assert.deepEqual(body(await createOrder(entries, customer.id, { key }), 201), created)
    assert.equal(await prisma.workOrder.count({ where: { customerId: customer.id } }), before + 1)
  })

  await t.test('las rutas antiguas no habilitan intervención ni cotización sobre la orden controlada', async () => {
    const unit = `/workorders/${order.id}/devices/${order.units[0].id}`
    assert.equal((await request('POST', `${unit}/transition`, { toStatus: 'DIAGNOSING' })).statusCode, 422)
    assert.equal((await request('POST', '/quotes', { workOrderId: order.id, items: [
      { description: 'Servicio sintético', itemType: 'service', quantity: 1, unitPrice: 100 },
    ] })).statusCode, 422)
  })

  await t.test('un fallo de auditoría durante la carga deja el borrador intacto y el reintento publica una sola asociación privada', async () => {
    const unit = order.units[1]
    const draft = body(await request('GET', receptionPath(order, unit))).data.find(record => record.stage === 'WORKSHOP')
    const target = `${receptionPath(order, unit)}/${draft.id}`
    const key = randomUUID()
    await prisma.$executeRawUnsafe(`CREATE FUNCTION fail_intake_evidence_audit() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'synthetic audit failure'; END; $$`)
    await prisma.$executeRawUnsafe('CREATE TRIGGER fail_intake_evidence_audit BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION fail_intake_evidence_audit()')
    try {
      assert.equal((await upload(target, 'DISPLAY', png, { key })).statusCode, 500)
      assert.equal(await prisma.privateEvidence.count({ where: { workOrderDeviceId: unit.id } }), 0)
      assert.equal(await prisma.idempotencyRecord.count({ where: { key } }), 0)
      assert.equal((await prisma.intakeRecord.findUnique({ where: { id: draft.id } })).finalizedAt, null)
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER fail_intake_evidence_audit ON "AuditLog"')
      await prisma.$executeRawUnsafe('DROP FUNCTION fail_intake_evidence_audit()')
    }
    const retry = body(await upload(target, 'DISPLAY', png, { key }), 201)
    assert.deepEqual(body(await upload(target, 'DISPLAY', png, { key }), 201), retry)
    assert.equal(await prisma.privateEvidence.count({ where: { workOrderDeviceId: unit.id } }), 1)
  })

  await t.test('el cierre concurrente con otra foto conserva únicamente asociaciones confirmadas', async () => {
    const unit = order.units[1]
    const draft = body(await request('GET', receptionPath(order, unit))).data.find(record => record.stage === 'WORKSHOP')
    const target = `${receptionPath(order, unit)}/${draft.id}`
    const finalFields = fields()
    finalFields.observations.photoOmissions = ['TOP', ...views.filter(view => view !== 'DISPLAY')]
      .map(view => ({ view, reason: 'Omisión documentada en la prueba' }))
    const [closure, photo] = await Promise.all([
      request('POST', `${target}/finalize`, { ...finalFields, expectedUpdatedAt: draft.updatedAt }),
      upload(target, 'KEYBOARD'),
    ])
    assert.equal(closure.statusCode, 200)
    assert.ok([201, 409].includes(photo.statusCode))
    const after = body(await request('GET', receptionPath(order, unit))).data.find(record => record.id === draft.id)
    assert.ok(after.finalizedAt)
    assert.equal(after.evidence.length, photo.statusCode === 201 ? 2 : 1)
    assert.equal((await request('GET', `${target}/copy`)).statusCode, 200)
  })
})
