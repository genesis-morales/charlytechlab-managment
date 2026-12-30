const test = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes, randomUUID } = require('node:crypto')

const url = new URL(process.env.TEST_DATABASE_URL || 'http://invalid')
if (process.env.ISOLATED_DATABASE_TEST !== '1' || url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' ||
    !/^\/ctlab_test_[a-f0-9]+$/.test(url.pathname) || process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL ||
    process.env.DIRECT_URL !== process.env.TEST_DATABASE_URL) {
  throw new Error('Se requiere el corredor PostgreSQL temporal y sintético')
}

const { createApp } = require('../dist/app.js')
const { prisma } = require('../dist/lib/db.js')

test('el listado autenticado lee cotizaciones antes de la migración de autorizaciones', async t => {
  const app = await createApp()
  t.after(async () => { await app.close(); await prisma.$disconnect() })
  const actor = await prisma.user.create({ data: {
    name: 'Operador sintético de listado', email: `${randomUUID()}@example.invalid`, passwordHash: randomBytes(32).toString('hex'),
  }, select: { id: true } })
  await assert.rejects(prisma.quote.findUnique({ where: { id: 'quote-legacy-fixture' }, select: { workflowVersion: true } }),
    { code: 'P2022' })
  const url = '/api/quotes?page=1&limit=20'
  assert.equal((await app.inject({ method: 'GET', url })).statusCode, 401)
  const headers = { authorization: `Bearer ${app.jwt.sign({ sub: actor.id })}` }
  const response = await app.inject({ method: 'GET', url, headers })
  assert.equal(response.statusCode, 200, response.body)
  const { data, meta } = response.json()
  assert.deepEqual(meta, { total: 1, page: 1, limit: 20, pages: 1 })
  assert.equal(data[0].id, 'quote-legacy-fixture')
  assert.equal(data[0].status, 'APPROVED')
  assert.equal(Number(data[0].total), 432.10)
  assert.equal(data[0].customer.id, 'intake-legacy-customer')
  assert.equal(data[0].workOrder.number, 'OT-MIGRACION-SINTETICA')
  assert.deepEqual(data[0]._count, { items: 0, payments: 0 })
})
