const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID, randomBytes } = require('node:crypto')
const { Writable } = require('node:stream')

// Explicitly fail rather than falling back to a developer's real database.
const url = new URL(process.env.TEST_DATABASE_URL || 'http://invalid')
if (process.env.ISOLATED_DATABASE_TEST !== '1' || url.protocol !== 'postgresql:' ||
    !['127.0.0.1', 'localhost'].includes(url.hostname) || !/^\/ctlab_test_[a-f0-9]+$/.test(url.pathname)) {
  throw new Error('Estas pruebas solo se ejecutan con scripts/run-integration.mjs y una base temporal aislada')
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL
process.env.DIRECT_URL = process.env.TEST_DATABASE_URL
process.env.NODE_ENV = 'test'
const { createApp } = require('../dist/app.js')
const { prisma } = require('../dist/lib/db.js')
const { operationIdentity } = require('../dist/lib/operation.js')

test('operations preserve data under concurrency, retries and database failures', async (t) => {
  const app = await createApp()
  await app.ready()
  t.after(async () => { await app.close(); await prisma.$disconnect() })
  const user = await prisma.user.create({ data: { email: 'admin@example.invalid', name: 'Test', passwordHash: randomBytes(32).toString('hex') } })
  const authorization = `Bearer ${app.jwt.sign({ sub: user.id })}`
  const request = (method, path, payload, key = randomUUID()) => app.inject({
    method, url: `/api${path}`, payload,
    headers: { authorization, 'idempotency-key': key },
  })
  const account = async (balance = 0) => prisma.financialAccount.create({ data: { name: 'Test account', balance } })
  const item = async (quantity) => prisma.inventoryItem.create({ data: { name: 'Test stock', category: 'SPARE_PART', quantity } })
  const quote = async (total) => prisma.quote.create({
    data: { number: randomUUID(), total, status: 'APPROVED', approvedBy: 'Test customer', approvedAt: new Date() },
  })
  const product = async () => {
    const device = await prisma.device.create({ data: { ownerType: 'OWN', deviceType: 'laptop', ownStatus: 'LISTED', notes: 'private device notes', serialNumber: 'private serial' } })
    return prisma.product.create({
      data: { deviceId: device.id, title: 'Test product', askingPriceCRC: 100, costCRC: 20, status: 'AVAILABLE', publishedAt: new Date() },
    })
  }
  const workOrderPayload = async () => {
    const customer = await prisma.customer.create({ data: { name: 'Workshop test', phone: '00000000' } })
    return { customerId: customer.id, devices: [{ deviceType: 'laptop', problem: 'Test reported issue' }] }
  }
  const createOrder = async () => {
    const response = await request('POST', '/workorders', await workOrderPayload())
    assert.equal(response.statusCode, 201, response.body)
    return response.json()
  }

  await t.test('all administrative modules reject missing JWTs', async () => {
    for (const route of ['customers', 'devices', 'workorders', 'quotes', 'financial/accounts', 'inventory', 'imports', 'products', 'suppliers', 'dashboard', 'auth/me']) {
      const response = await app.inject({ method: 'GET', url: `/api/${route}` })
      assert.equal(response.statusCode, 401, route)
    }
    for (const payload of [{}, { sub: 'deleted-user' }]) {
      const response = await app.inject({ method: 'GET', url: '/api/financial/accounts', headers: { authorization: `Bearer ${app.jwt.sign(payload)}` } })
      assert.equal(response.statusCode, 401)
    }
  })

  await t.test('duplicate confirmation credits an account exactly once', async () => {
    const a = await account()
    const tx = await prisma.financialTransaction.create({ data: { type: 'INCOME', amount: 100, description: 'Test credit', accountId: a.id } })
    const results = await Promise.all([request('POST', `/financial/transactions/${tx.id}/confirm`, { confirm: true }), request('POST', `/financial/transactions/${tx.id}/confirm`, { confirm: true })])
    assert.equal(results.filter((r) => r.statusCode === 200).length, 1)
    assert.ok(results.every((r) => [200, 409, 422].includes(r.statusCode)))
    assert.equal((await prisma.financialAccount.findUnique({ where: { id: a.id } })).balance.toFixed(2), '100.00')
  })

  await t.test('same operation key replays a payment; a changed payload is rejected', async () => {
    const q = await quote(100)
    const key = randomUUID()
    const results = await Promise.all([request('POST', `/quotes/${q.id}/payments`, { amount: 60, method: 'CASH' }, key), request('POST', `/quotes/${q.id}/payments`, { amount: 60, method: 'CASH' }, key)])
    assert.ok(results.every((r) => r.statusCode === 201))
    assert.equal(results[0].json().id, results[1].json().id)
    assert.equal(await prisma.payment.count({ where: { quoteId: q.id } }), 1)
    assert.equal((await request('POST', `/quotes/${q.id}/payments`, { amount: 10, method: 'CASH' }, key)).statusCode, 409)
    assert.equal((await request('POST', `/quotes/${q.id}/payments`, { amount: 10, method: 'CASH' }, '')).statusCode, 400)
  })

  await t.test('concurrent payments cannot exceed the outstanding balance', async () => {
    const q = await quote(100)
    const results = await Promise.all([request('POST', `/quotes/${q.id}/payments`, { amount: 80, method: 'CASH' }), request('POST', `/quotes/${q.id}/payments`, { amount: 80, method: 'CASH' })])
    assert.equal(results.filter((r) => r.statusCode === 201).length, 1)
    assert.ok(results.every((r) => [201, 409, 422].includes(r.statusCode)))
    const payments = await prisma.payment.aggregate({ where: { quoteId: q.id }, _sum: { amount: true } })
    assert.equal(payments._sum.amount.toFixed(2), '80.00')
  })

  await t.test('concurrent payment voids update the quote and payment once', async () => {
    const q = await quote(100)
    const payment = await request('POST', `/quotes/${q.id}/payments`, { amount: 100, method: 'CASH' })
    assert.equal(payment.statusCode, 201)
    assert.equal(payment.json().fundsVerified, false)
    assert.equal((await prisma.quote.findUnique({ where: { id: q.id } })).status, 'APPROVED')
    const results = await Promise.all([request('POST', `/quotes/${q.id}/payments/${payment.json().id}/void`, { reason: 'Test reversal' }), request('POST', `/quotes/${q.id}/payments/${payment.json().id}/void`, { reason: 'Test reversal' })])
    assert.equal(results.filter((r) => r.statusCode === 200).length, 1)
    const retained = await prisma.quote.findUnique({ where: { id: q.id } })
    assert.equal(retained.status, 'APPROVED')
    assert.equal(retained.approvedBy, q.approvedBy)
    assert.deepEqual(retained.approvedAt, q.approvedAt)
    const retriedKey = randomUUID()
    const next = await request('POST', `/quotes/${q.id}/payments`, { amount: 50, method: 'CASH' })
    assert.equal(next.statusCode, 201)
    const voidEndpoint = `/quotes/${q.id}/payments/${next.json().id}/void`
    const reversal = { reason: 'Reintento de anulación' }
    const repeats = await Promise.all([1, 2].map(() => request('POST', voidEndpoint, reversal, retriedKey)))
    assert.ok(repeats.every(result => result.statusCode === 200), repeats.map(result => result.body).join(' | '))
    assert.deepEqual(repeats[0].json(), repeats[1].json())
    assert.equal(await prisma.idempotencyRecord.count({ where: { userId: user.id, key: retriedKey } }), 1)
  })

  await t.test('new payments require an eligible quote, current validity and an approved method', async () => {
    for (const status of ['DRAFT', 'REJECTED', 'EXPIRED']) {
      const q = await prisma.quote.create({ data: { number: randomUUID(), total: 100, status } })
      const response = await request('POST', `/quotes/${q.id}/payments`, { amount: 10, method: 'CASH' })
      assert.equal(response.statusCode, 422, status)
      assert.equal(await prisma.payment.count({ where: { quoteId: q.id } }), 0)
    }
    for (const status of ['SENT', 'APPROVED']) {
      const q = await prisma.quote.create({ data: { number: randomUUID(), total: 100, status, validUntil: new Date(0) } })
      const response = await request('POST', `/quotes/${q.id}/payments`, {
        amount: 10, method: 'CASH', paidAt: new Date(0).toISOString(),
      })
      assert.equal(response.statusCode, 422)
    }
    const q = await quote(100)
    assert.equal((await request('POST', `/quotes/${q.id}/payments`, { amount: 10, method: 'OTHER' })).statusCode, 400)
    assert.equal((await request('POST', `/quotes/${q.id}/payments`, { amount: 10, method: 'CASH', fundsVerified: true })).statusCode, 400)
    const sent = await prisma.quote.create({ data: { number: randomUUID(), total: 100, status: 'SENT' } })
    for (const [amount, method] of [[30, 'CASH'], [30, 'SINPE'], [40, 'BANK_TRANSFER']]) {
      assert.equal((await request('POST', `/quotes/${sent.id}/payments`, { amount, method })).statusCode, 201)
    }
    const response = await request('GET', `/quotes/${sent.id}/payments`)
    assert.equal(response.json().summary.paid, '100.00')
    assert.equal(response.json().summary.verified, '0.00')
    assert.equal(response.json().summary.verifiedBalance, '100.00')
    assert.equal(response.json().summary.isVerifiedInFull, false)
    assert.equal((await prisma.quote.findUnique({ where: { id: sent.id } })).status, 'SENT')
  })

  await t.test('equal obligations of two clients cannot claim a generic income entry even with the same amount and reference', async () => {
    const a = await account()
    const orders = [await createOrder(), await createOrder()]
    const targets = await Promise.all(orders.map(order => prisma.quote.create({
      data: {
        number: randomUUID(), total: 100, status: 'APPROVED', approvedBy: 'Test customer',
        approvedAt: new Date(), workOrderId: order.id, customerId: order.customerId,
      },
    })))
    assert.notEqual(targets[0].customerId, targets[1].customerId)
    const pending = await request('POST', '/financial/transactions', {
      type: 'INCOME', amount: 100, description: 'Generic confirmed income', accountId: a.id, reference: 'TEST-RECEIPT',
    })
    assert.equal(pending.statusCode, 201, pending.body)
    const tx = pending.json()
    const payment = { amount: 100, method: 'SINPE', transactionId: tx.id, reference: 'TEST-RECEIPT' }
    const route = `/quotes/${targets[0].id}/payments`
    assert.equal((await request('POST', route, payment)).statusCode, 422)
    assert.equal((await request('POST', `/financial/transactions/${tx.id}/confirm`, { confirm: true })).statusCode, 200)
    const keys = targets.map(() => randomUUID())
    const results = await Promise.all(targets.map((target, index) =>
      request('POST', `/quotes/${target.id}/payments`, payment, keys[index]),
    ))
    assert.ok(results.every(result => result.statusCode === 422))
    assert.equal((await request('POST', route, payment, keys[0])).statusCode, 422)
    assert.equal(await prisma.idempotencyRecord.count({ where: { userId: user.id, key: { in: keys } } }), 0)
    assert.equal(await prisma.payment.count({ where: { quoteId: { in: targets.map(target => target.id) } } }), 0)
    assert.equal(await prisma.financialTransaction.count({ where: { accountId: a.id } }), 1)
    assert.equal((await prisma.financialAccount.findUnique({ where: { id: a.id } })).balance.toFixed(2), '100.00')
    assert.equal(await prisma.quote.count({ where: { id: { in: targets.map(target => target.id) }, status: 'APPROVED' } }), 2)
  })

  await t.test('legacy receipt remains linked to its own quote and partial pending amounts cannot be accredited', async () => {
    const a = await account(40)
    const original = await quote(100)
    const foreignOrder = await createOrder()
    const other = await prisma.quote.create({
      data: {
        number: randomUUID(), total: 100, status: 'APPROVED', approvedBy: 'Another customer',
        approvedAt: new Date(), customerId: foreignOrder.customerId, workOrderId: foreignOrder.id,
      },
    })
    const tx = await prisma.financialTransaction.create({
      data: { type: 'INCOME', accountId: a.id, amount: 40, isConfirmed: true, description: 'Legacy receipt', reference: 'OLDER-RECEIPT' },
    })
    const merged = { amount: 40, method: 'SINPE', reference: tx.reference, transactionId: tx.id }
    const linked = await prisma.payment.create({ data: { ...merged, quoteId: original.id } })
    const key = randomUUID()
    const path = `/quotes/${original.id}/payments`
    const identity = operationIdentity({ user: { sub: user.id }, headers: { 'idempotency-key': key }, method: 'POST', url: `/api${path}`, body: merged })
    await prisma.idempotencyRecord.create({ data: { ...identity, response: { id: linked.id, fundsVerified: true } } })

    assert.equal((await request('POST', path, merged, key)).statusCode, 422)
    assert.equal((await request('POST', `/quotes/${other.id}/payments`, merged)).statusCode, 422)
    assert.equal((await request('POST', path, { amount: 25, method: 'CASH' })).statusCode, 201)
    for (const endpoint of ['payments', 'pdf-data']) {
      const body = (await request('GET', `/quotes/${original.id}/${endpoint}`)).json()
      const { summary } = body
      assert.equal(summary.registered, '65.00')
      assert.equal(summary.withConfirmedEntry, '40.00')
      assert.equal(summary.confirmedForQuote, '0.00')
      assert.equal(summary.pendingReconciliation, '65.00')
      assert.equal(summary.accountingBalance, '100.00')
      assert.equal(summary.balanceIfReconciled, '35.00')
      assert.equal(summary.isPaidInFull, false)
      const legacy = (body.data ?? body.payments).find(payment => payment.id === linked.id)
      assert.equal(legacy.ledgerConfirmed, true)
      assert.equal(legacy.fundsVerified, false)
      assert.equal(legacy.transactionId, tx.id)
    }
    for (const endpoint of [`/financial/transactions/${tx.id}/void`, `${path}/${linked.id}/void`]) {
      assert.equal((await request('POST', endpoint, { reason: 'Requires reconciliation' })).statusCode, 422)
    }
    assert.equal(await prisma.payment.count({ where: { transactionId: tx.id } }), 1)
    assert.equal(await prisma.payment.count({ where: { quoteId: other.id } }), 0)
    assert.equal((await prisma.financialAccount.findUnique({ where: { id: a.id } })).balance.toFixed(2), '40.00')
    assert.equal((await prisma.quote.findUnique({ where: { id: original.id } })).status, 'APPROVED')
  })

  await t.test('a historical conversion only restores an approval that is documented', async () => {
    for (const approved of [true, false]) {
      const q = await quote(100)
      await prisma.quote.update({
        where: { id: q.id },
        data: { status: 'CONVERTED', approvedAt: approved ? q.approvedAt : null, approvedBy: approved ? q.approvedBy : null },
      })
      const original = await prisma.payment.create({ data: { quoteId: q.id, amount: 100, method: 'OTHER' } })
      const response = await request('POST', `/quotes/${q.id}/payments/${original.id}/void`, { reason: 'Test historical reconciliation' })
      assert.equal(response.statusCode, approved ? 200 : 422)
      const retained = await prisma.quote.findUnique({ where: { id: q.id } })
      assert.equal(retained.status, approved ? 'APPROVED' : 'CONVERTED')
      assert.equal(retained.approvedBy, approved ? q.approvedBy : null)
      assert.equal((await prisma.payment.findUnique({ where: { id: original.id } })).isVoided, approved)
    }
  })

  await t.test('a blocked payment link does not interfere with the allowed reversal of an unrelated entry', async () => {
    const a = await account(100)
    const q = await quote(100)
    const tx = await prisma.financialTransaction.create({
      data: { type: 'INCOME', accountId: a.id, amount: 100, isConfirmed: true, description: 'Test receipt', reference: 'VOID-RACE' },
    })
    const [link, reversal] = await Promise.all([
      request('POST', `/quotes/${q.id}/payments`, { amount: 100, method: 'CASH', reference: 'VOID-RACE', transactionId: tx.id }),
      request('POST', `/financial/transactions/${tx.id}/void`, { reason: 'Concurrent test' }),
    ])
    assert.equal(link.statusCode, 422)
    assert.equal(reversal.statusCode, 204)
    assert.equal(await prisma.payment.count({ where: { transactionId: tx.id } }), 0)
    assert.equal((await prisma.financialTransaction.findUnique({ where: { id: tx.id } })).isVoided, true)
    assert.equal((await prisma.financialAccount.findUnique({ where: { id: a.id } })).balance.toFixed(2), '0.00')
  })

  await t.test('quote creation and editing store commercial-local day ends and leave explicit timestamps intact', async () => {
    const items = [{ description: 'Validity test', itemType: 'service', unitPrice: 100 }]
    const created = await request('POST', '/quotes', { items, validUntil: '2099-12-31' })
    assert.equal(created.statusCode, 201, created.body)
    const { id, validUntil } = created.json()
    assert.equal(validUntil, '2100-01-01T05:59:59.999Z')
    const updated = await request('PATCH', `/quotes/${id}`, { validUntil: '2100-01-31' })
    assert.equal(updated.statusCode, 200, updated.body)
    assert.equal(updated.json().data.validUntil, '2100-02-01T05:59:59.999Z')
    assert.equal((await request('PATCH', `/quotes/${id}`, { validUntil: '2100-02-29' })).statusCode, 400)
    const explicit = '2099-12-31T00:00:00.000Z'
    const alternate = await request('POST', '/quotes', { items, validUntil: explicit })
    assert.equal(alternate.statusCode, 201, alternate.body)
    assert.equal(alternate.json().validUntil, explicit)
    assert.equal((await request('POST', `/quotes/${id}/send`)).statusCode, 200)
    assert.equal((await request('POST', `/quotes/${id}/payments`, { amount: 10, method: 'CASH' })).statusCode, 201)
  })

  await t.test('quote editing preserves payments and rounds line totals consistently', async () => {
    const q = await prisma.quote.create({ data: { number: randomUUID(), total: 100, status: 'DRAFT' } })
    await prisma.payment.create({ data: { quoteId: q.id, amount: 60, method: 'CASH' } })
    const reduced = await request('PATCH', `/quotes/${q.id}`, { items: [{ description: 'Reduced', itemType: 'service', unitPrice: 50 }] })
    assert.equal(reduced.statusCode, 422)
    assert.equal((await prisma.quote.findUnique({ where: { id: q.id } })).total.toFixed(2), '100.00')
    assert.equal((await request('POST', `/quotes/${q.id}/reject`, { reason: 'Invalid rejection' })).statusCode, 422)
    const key = randomUUID()
    const payload = { items: [1, 2].map((index) => ({ description: `Fraction ${index}`, itemType: 'service', quantity: 0.5, unitPrice: 0.01 })) }
    const created = await request('POST', '/quotes', payload, key)
    assert.equal(created.statusCode, 201)
    assert.equal(created.json().total, '0.02')
    assert.equal((await request('POST', '/quotes', payload, key)).json().id, created.json().id)
  })

  await t.test('stock cannot be oversold, assigned directly or adjusted below zero', async () => {
    const stock = await item(1)
    const results = await Promise.all([request('POST', `/inventory/${stock.id}/movements`, { type: 'SALE', quantity: 1 }), request('POST', `/inventory/${stock.id}/movements`, { type: 'SALE', quantity: 1 })])
    assert.equal(results.filter((r) => r.statusCode === 201).length, 1)
    assert.equal((await prisma.inventoryItem.findUnique({ where: { id: stock.id } })).quantity, 0)
    assert.equal(await prisma.inventoryMovement.count({ where: { inventoryItemId: stock.id } }), 1)
    assert.equal((await request('POST', `/inventory/${stock.id}/adjust`, { newQuantity: -1, reason: 'invalid' })).statusCode, 400)
    assert.equal((await request('PATCH', `/inventory/${stock.id}`, { quantity: 50 })).statusCode, 400)
    assert.equal((await request('POST', `/inventory/${stock.id}/movements`, { type: 'ADJUSTMENT', quantity: 5 })).statusCode, 400)
    assert.equal((await request('POST', '/inventory', { name: 'Invalid', category: 'SPARE_PART', quantity: -1 })).statusCode, 400)
    const entry = await request('POST', `/inventory/${stock.id}/movements`, { type: 'ENTRY', quantity: 1, unitCost: 0 })
    assert.equal(entry.statusCode, 201)
    assert.equal((await prisma.inventoryItem.findUnique({ where: { id: stock.id } })).costPrice.toFixed(2), '0.00')
  })

  await t.test('transfers are paired, do not become income, and reverse both balances once', async () => {
    const from = await account(100)
    const to = await account(0)
    const key = randomUUID()
    const payload = { fromAccountId: from.id, toAccountId: to.id, amount: 30, description: 'Test transfer' }
    const response = await request('POST', '/financial/transfer', payload, key)
    assert.equal(response.statusCode, 201)
    const { egress, income } = response.json()
    assert.equal(egress.type, 'TRANSFER')
    assert.equal(income.type, 'TRANSFER')
    assert.equal(egress.transferId, income.transferId)
    assert.equal((await request('POST', '/financial/transfer', payload, key)).json().income.id, income.id)
    assert.equal((await prisma.financialAccount.findUnique({ where: { id: from.id } })).balance.toFixed(2), '70.00')
    const ledger = await request('GET', '/financial/ledger')
    assert.ok(ledger.json().data.some((row) => row.tipo === 'TRANSFER' && row.debe === '30.00'))
    assert.ok(ledger.json().data.some((row) => row.tipo === 'TRANSFER' && row.haber === '30.00'))
    const voidKey = randomUUID()
    const reversed = await request('POST', `/financial/transactions/${egress.id}/void`, { reason: 'Test reversal' }, voidKey)
    assert.equal(reversed.statusCode, 204)
    assert.equal((await request('POST', `/financial/transactions/${egress.id}/void`, { reason: 'Test reversal' }, voidKey)).statusCode, 204)
    assert.equal((await prisma.financialAccount.findUnique({ where: { id: from.id } })).balance.toFixed(2), '100.00')
    assert.equal((await prisma.financialAccount.findUnique({ where: { id: to.id } })).balance.toFixed(2), '0.00')
    assert.equal(await prisma.financialTransaction.count({ where: { transferId: egress.transferId, isVoided: true } }), 2)
  })

  await t.test('a movement and its fund are reversed once under competing requests', async () => {
    const a = await account(100)
    const fund = await prisma.fund.create({ data: { name: 'Test fund', balance: 100 } })
    const tx = await prisma.financialTransaction.create({ data: { type: 'EXPENSE', amount: 40, description: 'Test debit', accountId: a.id, fundId: fund.id } })
    assert.equal((await request('POST', `/financial/transactions/${tx.id}/confirm`, { confirm: true })).statusCode, 200)
    const results = await Promise.all([request('POST', `/financial/transactions/${tx.id}/void`, { reason: 'Reverse' }), request('POST', `/financial/transactions/${tx.id}/void`, { reason: 'Reverse' })])
    assert.equal(results.filter((r) => r.statusCode === 204).length, 1)
    assert.equal((await prisma.financialAccount.findUnique({ where: { id: a.id } })).balance.toFixed(2), '100.00')
    assert.equal((await prisma.fund.findUnique({ where: { id: fund.id } })).balance.toFixed(2), '100.00')
  })

  await t.test('purchase retries do not duplicate purchased stock', async () => {
    const stock = await item(0)
    const payload = { purchasedAt: new Date().toISOString(), items: [{ description: 'Test purchase', quantity: 2, unitCostCRC: 10, inventoryItemId: stock.id }] }
    const key = randomUUID()
    const results = await Promise.all([request('POST', '/suppliers/purchases', payload, key), request('POST', '/suppliers/purchases', payload, key)])
    assert.ok(results.every((r) => r.statusCode === 201))
    assert.equal(results[0].json().id, results[1].json().id)
    assert.equal((await prisma.inventoryItem.findUnique({ where: { id: stock.id } })).quantity, 2)
    assert.equal(await prisma.inventoryMovement.count({ where: { inventoryItemId: stock.id } }), 1)
  })

  await t.test('inactive accounts and incomplete transfers cannot change balances', async () => {
    const a = await prisma.financialAccount.create({ data: { name: 'Inactive account', isActive: false, balance: 0 } })
    const tx = await prisma.financialTransaction.create({ data: { type: 'INCOME', amount: 10, description: 'Invalid destination', accountId: a.id } })
    assert.equal((await request('POST', `/financial/transactions/${tx.id}/confirm`, { confirm: true })).statusCode, 422)
    const loansBefore = await prisma.ownerLoan.count()
    assert.equal((await request('POST', '/financial/owner-loans', { amount: 10, loanedAt: new Date().toISOString(), accountId: a.id })).statusCode, 422)
    assert.equal(await prisma.ownerLoan.count(), loansBefore)
    assert.equal((await prisma.financialAccount.findUnique({ where: { id: a.id } })).balance.toFixed(2), '0.00')
    const active = await account(100)
    const response = await request('POST', '/financial/transfer', { fromAccountId: active.id, toAccountId: 'missing', amount: 10, description: 'Invalid transfer' })
    assert.equal(response.statusCode, 422)
    assert.equal((await prisma.financialAccount.findUnique({ where: { id: active.id } })).balance.toFixed(2), '100.00')
  })

  await t.test('loan repayments cannot exceed the debt and ledger void cannot bypass the loan', async () => {
    const a = await account()
    const response = await request('POST', '/financial/owner-loans', { amount: 100, loanedAt: new Date().toISOString(), accountId: a.id })
    assert.equal(response.statusCode, 201)
    const loanId = response.json().id
    const repayment = { amount: 80, paidAt: new Date().toISOString(), accountId: a.id }
    const results = await Promise.all([request('POST', `/financial/owner-loans/${loanId}/repayments`, repayment), request('POST', `/financial/owner-loans/${loanId}/repayments`, repayment)])
    assert.equal(results.filter((r) => r.statusCode === 201).length, 1)
    assert.equal((await prisma.financialAccount.findUnique({ where: { id: a.id } })).balance.toFixed(2), '20.00')
    const tx = await prisma.financialTransaction.findFirst({ where: { type: 'OWNER_LOAN', accountId: a.id } })
    assert.equal((await request('POST', `/financial/transactions/${tx.id}/void`, { reason: 'Invalid origin' })).statusCode, 422)
  })

  await t.test('concurrent reservations and sales preserve a single reservation and warranty', async () => {
    const p = await product()
    const reserve = { name: 'Test customer', phone: '00000000' }
    const reservations = await Promise.all([request('POST', `/products/${p.id}/reserve`, reserve), request('POST', `/products/${p.id}/reserve`, reserve)])
    assert.equal(reservations.filter((r) => r.statusCode === 201).length, 1)
    assert.equal(await prisma.productReservation.count({ where: { productId: p.id, isActive: true } }), 1)
    assert.equal((await request('POST', `/products/${p.id}/sell`, { warrantyMonths: 3 })).statusCode, 400)
    const sales = await Promise.all([request('POST', `/products/${p.id}/sell`, {}), request('POST', `/products/${p.id}/sell`, {})])
    assert.equal(sales.filter((r) => r.statusCode === 200).length, 1)
    assert.equal(await prisma.warranty.count({ where: { productId: p.id } }), 1)
    const coverage = await prisma.warranty.findUniqueOrThrow({ where: { productId: p.id } })
    const sale = await prisma.product.findUniqueOrThrow({ where: { id: p.id } })
    const { addWarrantyMonths } = require('../dist/modules/warranties/certificate.service.js')
    assert.deepEqual(coverage.startsAt, sale.soldAt)
    assert.deepEqual(coverage.expiresAt, addWarrantyMonths(sale.soldAt, 6))
    assert.equal(await prisma.productReservation.count({ where: { productId: p.id, isActive: true } }), 0)
    assert.equal((await prisma.device.findUnique({ where: { id: p.deviceId } })).ownStatus, 'SOLD')
    assert.equal((await request('PATCH', `/products/${p.id}`, { status: 'AVAILABLE' })).statusCode, 400)
    assert.equal((await request('PATCH', `/products/${p.id}`, { askingPriceCRC: 200 })).statusCode, 422)
  })

  await t.test('order intake retries converge and concurrent intakes keep distinct folios', async () => {
    const payload = await workOrderPayload()
    const key = randomUUID()
    const requests = [key, key, randomUUID()].map(operation => request('POST', '/workorders', payload, operation))
    const results = await Promise.all(requests)
    assert.ok(results.every(r => r.statusCode === 201), results.map(r => r.body).join(' | '))
    const [first, replay, second] = results.map(r => r.json())
    assert.equal(first.id, replay.id)
    assert.notEqual(first.number, second.number)
    assert.match(first.number, /^OT-\d{4}-\d{4,}$/)
    assert.equal(await prisma.workOrder.count({ where: { customerId: payload.customerId } }), 2)
    assert.equal(await prisma.device.count({ where: { customerId: payload.customerId } }), 2)
    assert.equal((await request('POST', '/workorders', { ...payload, notes: 'Changed' }, key)).statusCode, 409)

    const attach = { deviceType: 'desktop', problem: 'Another test issue' }
    const attachKey = randomUUID()
    const attached = await Promise.all([1, 2].map(() => request('POST', `/workorders/${first.id}/devices`, attach, attachKey)))
    assert.ok(attached.every(r => r.statusCode === 201), attached.map(r => r.body).join(' | '))
    assert.equal(attached[0].json().id, attached[1].json().id)
    assert.equal(await prisma.device.count({ where: { customerId: payload.customerId } }), 3)
    assert.equal(await prisma.workOrderStatusHistory.count({ where: { workOrderDeviceId: attached[0].json().id } }), 1)
  })

  await t.test('competing order and part transitions keep coherent history and retry receipts', async () => {
    const order = await createOrder()
    const unit = order.devices[0]
    const route = `/workorders/${order.id}/devices/${unit.id}`
    const key = randomUUID()
    const diagnosing = await Promise.all([1, 2].map(() => request('POST', `${route}/transition`, { toStatus: 'DIAGNOSING' }, key)))
    assert.ok(diagnosing.every(r => r.statusCode === 200), diagnosing.map(r => r.body).join(' | '))
    for (const toStatus of ['QUOTED', 'AWAITING_APPROVAL']) {
      assert.equal((await request('POST', `${route}/transition`, { toStatus })).statusCode, 200)
    }
    const choices = await Promise.all(['APPROVED', 'REJECTED_BY_CUSTOMER'].map(toStatus =>
      request('POST', `${route}/transition`, { toStatus }),
    ))
    assert.equal(choices.filter(r => r.statusCode === 200).length, 1, choices.map(r => r.body).join(' | '))
    const history = await prisma.workOrderStatusHistory.findMany({ where: { workOrderDeviceId: unit.id } })
    assert.equal(history.filter(entry => entry.fromStatus === 'AWAITING_APPROVAL').length, 1)
    assert.equal(history.filter(entry => entry.toStatus === 'DIAGNOSING').length, 1)
    const finalUnit = await prisma.workOrderDevice.findUnique({ where: { id: unit.id } })
    assert.equal(history.find(entry => entry.fromStatus === 'AWAITING_APPROVAL').toStatus, finalUnit.status)

    const part = await request('POST', `${route}/parts`, { description: 'Test part' })
    assert.equal(part.statusCode, 201, part.body)
    const change = `${route}/parts/${part.json().id}/transition`
    const partKey = randomUUID()
    const results = await Promise.all([1, 2].map(() => request('POST', change, { toStatus: 'PURCHASED' }, partKey)))
    assert.ok(results.every(r => r.statusCode === 200), results.map(r => r.body).join(' | '))
    assert.equal((await request('POST', change, { toStatus: 'PURCHASED' })).statusCode, 422)
    assert.equal(await prisma.partRequestStatusHistory.count({ where: { partRequestId: part.json().id } }), 2)
  })

  await t.test('repair, readiness and delivery do not accept notes or flags as evidence', async () => {
    const order = await createOrder()
    const unit = order.devices[0]
    const detail = `/workorders/${order.id}`
    const route = `${detail}/devices/${unit.id}/transition`
    assert.equal((await app.inject({ method: 'POST', url: `/api${route}`, payload: { toStatus: 'DELIVERED' } })).statusCode, 401)
    for (const [status, toStatus] of [
      ['APPROVED', 'REPAIRING'], ['QUALITY_CHECK', 'READY_FOR_DELIVERY'], ['READY_FOR_DELIVERY', 'DELIVERED'],
    ]) {
      await prisma.workOrderDevice.update({ where: { id: unit.id }, data: { status } })
      const restrictions = (await request('GET', detail)).json().devices[0].transitions
      assert.ok(restrictions.find(transition => transition.status === toStatus)?.restriction)
      const result = await request('POST', route, { toStatus, notes: 'Test claim of proof', approved: true, qualityPassed: true })
      assert.equal(result.statusCode, 422)
      assert.equal((await prisma.workOrderDevice.findUnique({ where: { id: unit.id } })).status, status)
      assert.equal(await prisma.workOrderStatusHistory.count({ where: { workOrderDeviceId: unit.id } }), 1)
    }
  })

  await t.test('database failure rolls back balances, state, receipts and audit writes', async () => {
    const a = await account()
    const tx = await prisma.financialTransaction.create({ data: { type: 'INCOME', amount: 50, description: 'Rollback test', accountId: a.id } })
    const q = await quote(100)
    const stock = await item(1)
    const p = await product()
    const transferFrom = await account(100)
    const transferTo = await account(0)
    const order = await createOrder()
    const newOrder = await workOrderPayload()
    const partRoute = `/workorders/${order.id}/devices/${order.devices[0].id}/parts`
    const part = await request('POST', partRoute, { description: 'Rollback test part' })
    assert.equal(part.statusCode, 201)
    await prisma.$executeRawUnsafe(`CREATE FUNCTION fail_test_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic audit failure'; END $$`)
    await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_test_audit BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION fail_test_audit()`)
    try {
      const attempts = [
        ['POST', `/financial/transactions/${tx.id}/confirm`, { confirm: true }],
        ['POST', `/quotes/${q.id}/payments`, { amount: 100, method: 'CASH' }],
        ['POST', '/workorders', newOrder],
        ['POST', `/workorders/${order.id}/devices`, { deviceType: 'desktop', problem: 'Synthetic issue' }],
        ['POST', `/workorders/${order.id}/devices/${order.devices[0].id}/transition`, { toStatus: 'DIAGNOSING' }],
        ['POST', `${partRoute}/${part.json().id}/transition`, { toStatus: 'PURCHASED' }],
        ['POST', `/inventory/${stock.id}/movements`, { type: 'SALE', quantity: 1 }],
        ['POST', `/products/${p.id}/sell`, {}],
        ['POST', '/financial/transfer', { fromAccountId: transferFrom.id, toAccountId: transferTo.id, amount: 10, description: 'Rollback transfer' }],
        ['POST', '/financial/owner-loans', { amount: 10, accountId: a.id, loanedAt: new Date().toISOString() }],
      ]
      for (const [method, endpoint, payload] of attempts) {
        const key = randomUUID()
        const response = await request(method, endpoint, payload, key)
        assert.equal(response.statusCode, 500)
        assert.deepEqual(response.json(), { error: 'No se pudo completar la operación' })
        assert.equal(await prisma.idempotencyRecord.count({ where: { userId: user.id, key } }), 0)
      }
      assert.equal((await prisma.financialAccount.findUnique({ where: { id: a.id } })).balance.toFixed(2), '0.00')
      assert.equal((await prisma.financialTransaction.findUnique({ where: { id: tx.id } })).isConfirmed, false)
      assert.equal(await prisma.payment.count({ where: { quoteId: q.id } }), 0)
      assert.equal((await prisma.quote.findUnique({ where: { id: q.id } })).status, 'APPROVED')
      assert.equal(await prisma.workOrder.count({ where: { customerId: newOrder.customerId } }), 0)
      assert.equal(await prisma.device.count({ where: { customerId: newOrder.customerId } }), 0)
      assert.equal(await prisma.device.count({ where: { customerId: order.customerId } }), 1)
      assert.equal(await prisma.workOrderStatusHistory.count({ where: { workOrderDeviceId: order.devices[0].id } }), 1)
      assert.equal((await prisma.workOrderDevice.findUnique({ where: { id: order.devices[0].id } })).status, 'RECEIVED')
      assert.equal(await prisma.partRequestStatusHistory.count({ where: { partRequestId: part.json().id } }), 1)
      assert.equal((await prisma.partRequest.findUnique({ where: { id: part.json().id } })).status, 'TO_BUY')
      assert.equal((await prisma.inventoryItem.findUnique({ where: { id: stock.id } })).quantity, 1)
      assert.equal(await prisma.warranty.count({ where: { productId: p.id } }), 0)
      assert.equal((await prisma.product.findUnique({ where: { id: p.id } })).status, 'AVAILABLE')
      assert.equal((await prisma.financialAccount.findUnique({ where: { id: transferFrom.id } })).balance.toFixed(2), '100.00')
      assert.equal((await prisma.financialAccount.findUnique({ where: { id: transferTo.id } })).balance.toFixed(2), '0.00')
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER fail_test_audit ON "AuditLog"')
      await prisma.$executeRawUnsafe('DROP FUNCTION fail_test_audit()')
    }
  })

  await t.test('public responses omit internal costs, identifiers and personal data', async () => {
    const p = await product()
    await prisma.product.update({ where: { id: p.id }, data: {
      displaySpecs: { Procesador: 'Test CPU', 'Número de serie': 'private serial', RAM: { internal: 'private note' } },
    } })
    const response = await app.inject({ method: 'GET', url: `/api/public/products/${p.id}` })
    assert.equal(response.statusCode, 200)
    assert.ok(!('costCRC' in response.json()))
    assert.ok(!('serialNumber' in response.json().device))
    assert.ok(!('notes' in response.json().device))
    assert.ok(!('reservations' in response.json()))
    assert.deepEqual(response.json().displaySpecs, { Procesador: 'Test CPU' })
    await prisma.product.update({ where: { id: p.id }, data: { status: 'RESERVED' } })
    assert.equal((await app.inject({ method: 'GET', url: `/api/public/products/${p.id}` })).statusCode, 404)
  })

  await t.test('the existing authenticated publish action exposes the catalog draft explicitly', async () => {
    const device = await prisma.device.create({ data: { ownerType: 'OWN', deviceType: 'laptop' } })
    const created = await request('POST', '/products', { deviceId: device.id, title: 'Test publication', askingPriceCRC: 100 })
    assert.equal(created.statusCode, 201)
    const { id } = created.json()
    const detail = () => app.inject({ method: 'GET', url: `/api/public/products/${id}` })
    assert.equal((await detail()).statusCode, 404)
    assert.equal((await app.inject({ method: 'POST', url: `/api/products/${id}/publish` })).statusCode, 401)
    assert.equal((await request('POST', `/products/${id}/publish`)).statusCode, 200)
    const published = await detail()
    assert.equal(published.statusCode, 200)
    assert.equal(published.json().status, 'AVAILABLE')
  })

  await t.test('public catalog filters before pagination and excludes nonpublic states', async () => {
    const upcoming = []
    for (const month of ['03', '02', '01']) {
      const p = await product()
      await prisma.product.update({ where: { id: p.id }, data: { status: 'COMING_SOON', publishedAt: new Date(`2020-${month}-01T00:00:00Z`) } })
      upcoming.push(p.id)
    }
    const hidden = []
    for (const visibility of [
      { status: 'SOLD' }, { status: 'COMING_SOON', publishedAt: null },
      { status: 'AVAILABLE', publishedAt: null }, { status: 'AVAILABLE', publishedAt: new Date('2099-01-01') },
    ]) {
      const p = await product()
      await prisma.product.update({ where: { id: p.id }, data: visibility })
      hidden.push(p.id)
    }

    const total = upcoming.length
    const seen = []
    for (const page of [1, 2, 3]) {
      const response = await app.inject({ method: 'GET', url: `/api/public/products?status=COMING_SOON&page=${page}&limit=1` })
      assert.equal(response.statusCode, 200)
      const body = response.json()
      assert.deepEqual(body.meta, { total, page, limit: 1, pages: total })
      assert.equal(body.data.length, 1)
      assert.equal(body.data[0].status, 'COMING_SOON')
      assert.equal(body.data[0].id, upcoming[page - 1])
      assert.ok(!('costCRC' in body.data[0]))
      assert.ok(!('deviceId' in body.data[0]))
      seen.push(body.data[0].id)
    }
    assert.equal(new Set(seen).size, 3)

    const beyond = await app.inject({ method: 'GET', url: `/api/public/products?status=COMING_SOON&page=${total + 1}&limit=1` })
    assert.deepEqual(beyond.json().data, [])
    assert.equal(beyond.json().meta.total, total)

    const available = await app.inject({ method: 'GET', url: '/api/public/products?status=AVAILABLE&limit=100' })
    assert.equal(available.statusCode, 200)
    assert.ok(available.json().data.every((p) => p.status === 'AVAILABLE'))
    assert.equal(available.json().meta.total, await prisma.product.count({ where: { status: 'AVAILABLE', publishedAt: { lte: new Date() } } }))

    const all = await app.inject({ method: 'GET', url: '/api/public/products?limit=100' })
    assert.equal(all.statusCode, 200)
    assert.ok(all.json().data.every((p) => ['AVAILABLE', 'COMING_SOON'].includes(p.status)))
    assert.ok(!all.json().data.some((p) => hidden.includes(p.id)))
    const inquiriesBefore = await prisma.publicInquiry.count()
    const inquiry = (productId) => app.inject({
      method: 'POST', url: '/api/public/inquiries', remoteAddress: '127.0.0.2',
      payload: { productId, name: 'Test visitor', phone: '00000000' },
    })
    for (const id of hidden) {
      assert.equal((await app.inject({ method: 'GET', url: `/api/public/products/${id}` })).statusCode, 404)
      assert.equal((await inquiry(id)).statusCode, 404)
    }
    assert.equal(await prisma.publicInquiry.count(), inquiriesBefore)
    assert.equal((await inquiry(upcoming[0])).statusCode, 201)
    for (const status of ['SOLD', 'RESERVED', 'INVALID', 'AVAILABLE&status=SOLD']) {
      assert.equal((await app.inject({ method: 'GET', url: `/api/public/products?status=${status}` })).statusCode, 400)
    }
  })

  await t.test('product photographs stay isolated and preserve originals during retries and failures', async (photosTest) => {
    const cloudinary = require('cloudinary').v2
    const originalUpload = cloudinary.uploader.upload_stream
    const originalDestroy = cloudinary.uploader.destroy
    const assets = new Map()
    const uploads = []
    let upstreamFailure = false
    let address = 10
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF9sAAAAASUVORK5CYII=', 'base64')
    cloudinary.uploader.destroy = () => { throw new Error('Original assets must never be deleted') }
    cloudinary.uploader.upload_stream = (options, callback) => new Writable({
      write(_chunk, _encoding, done) { done() },
      final(done) {
        uploads.push(options)
        if (upstreamFailure) callback({ http_code: upstreamFailure === 400 ? 400 : 503, message: 'synthetic upstream details must remain private' })
        else {
          if (!assets.has(options.public_id)) assets.set(options.public_id, {
            public_id: options.public_id, resource_type: 'image',
            secure_url: `https://res.cloudinary.com/test/image/upload/v1/${options.public_id}.webp`,
          })
          callback(null, assets.get(options.public_id))
        }
        done()
      },
    })
    photosTest.after(() => {
      cloudinary.uploader.upload_stream = originalUpload
      cloudinary.uploader.destroy = originalDestroy
    })
    const multipartPayload = (files) => {
      const boundary = 'photo-' + randomUUID()
      const parts = []
      for (const file of files) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${file.name || 'file'}"; filename="test.png"\r\nContent-Type: ${file.mime || 'image/png'}\r\n\r\n`), file.buffer || png, Buffer.from('\r\n'))
      parts.push(Buffer.from(`--${boundary}--\r\n`))
      return { payload: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` }
    }
    const sendPhoto = (productId, { key = randomUUID(), files = [{}], authorized = true } = {}) => {
      const body = multipartPayload(files)
      return app.inject({ method: 'POST', url: `/api/products/${productId}/photos`, payload: body.payload,
        remoteAddress: '127.0.0.' + address++, headers: {
          'content-type': body.contentType, ...(authorized ? { authorization } : {}), ...(key ? { 'idempotency-key': key } : {}),
        },
      })
    }

    await photosTest.test('upload is namespaced, never overwrites, and duplicate delivery returns the same photo', async () => {
      const p = await product()
      const key = randomUUID()
      const before = uploads.length
      const first = await sendPhoto(p.id, { key })
      assert.equal(first.statusCode, 201)
      const options = uploads.at(-1)
      assert.equal(options.asset_folder, `CRM-TechLab/products/${p.id}`)
      assert.ok(options.public_id.startsWith(`CRM-TechLab/products/${p.id}/`))
      assert.equal(options.overwrite, false)
      assert.equal(options.use_filename, false)
      assert.equal(options.format, 'webp')
      assert.ok(options.transformation[0].flags.includes('strip_profile'))
      const second = await sendPhoto(p.id, { key })
      assert.equal(second.statusCode, 201)
      assert.deepEqual(second.json(), first.json())
      assert.equal(uploads.length, before + 1)
      assert.equal(await prisma.productPhoto.count({ where: { productId: p.id } }), 1)
      const changed = await sendPhoto(p.id, { key, files: [{ buffer: Buffer.concat([png, Buffer.from('changed')]) }] })
      assert.equal(changed.statusCode, 409)
      assert.equal(uploads.length, before + 1)
      const simultaneousKey = randomUUID()
      const responses = await Promise.all([sendPhoto(p.id, { key: simultaneousKey }), sendPhoto(p.id, { key: simultaneousKey })])
      assert.ok(responses.every(r => r.statusCode === 201))
      assert.equal(responses[0].json().id, responses[1].json().id)
      assert.equal(await prisma.productPhoto.count({ where: { productId: p.id } }), 2)
    })

    await photosTest.test('bad files, excess data and unauthenticated uploads fail before cloud access', async () => {
      const p = await product()
      const before = uploads.length
      assert.equal((await sendPhoto(p.id, { authorized: false })).statusCode, 401)
      assert.equal((await sendPhoto(p.id, { key: '' })).statusCode, 400)
      assert.equal((await sendPhoto('missing-product')).statusCode, 404)
      assert.equal((await sendPhoto(p.id, { files: [] })).statusCode, 400)
      assert.equal((await sendPhoto(p.id, { files: [{ mime: 'image/jpeg' }] })).statusCode, 400)
      assert.equal((await sendPhoto(p.id, { files: [{ buffer: Buffer.from('<svg/>') }] })).statusCode, 400)
      assert.equal((await sendPhoto(p.id, { files: [{ name: 'folder' }] })).statusCode, 400)
      assert.equal((await sendPhoto(p.id, { files: [{}, {}] })).statusCode, 413)
      const oversized = Buffer.alloc(5 * 1024 * 1024 + 1)
      png.copy(oversized)
      assert.equal((await sendPhoto(p.id, { files: [{ buffer: oversized }] })).statusCode, 413)
      assert.equal(uploads.length, before)
      assert.equal(await prisma.productPhoto.count({ where: { productId: p.id } }), 0)
    })

    await photosTest.test('cover and ordering enforce product membership; unlink preserves cloud originals', async () => {
      const p = await product()
      const first = (await sendPhoto(p.id)).json()
      const second = (await sendPhoto(p.id)).json()
      const another = await product()
      const foreign = await prisma.productPhoto.create({ data: {
        productId: another.id, url: 'https://res.cloudinary.com/test/image/upload/product-catalog/preserved.webp',
        publicId: 'product-catalog/preserved', position: 0,
      } })
      const reordered = await request('PATCH', `/products/${p.id}/photos/order`, { photoIds: [second.id, first.id] })
      assert.equal(reordered.statusCode, 200)
      assert.deepEqual(reordered.json().map(photo => [photo.id, photo.position]), [[second.id, 0], [first.id, 1]])
      const publicDetail = await app.inject({ method: 'GET', url: `/api/public/products/${p.id}` })
      assert.equal(publicDetail.json().photos[0].url, second.url)
      assert.ok(publicDetail.json().photos.every(photo => !('publicId' in photo) && !('productId' in photo)))
      assert.equal((await request('PATCH', `/products/${p.id}/photos/order`, { photoIds: [first.id, first.id] })).statusCode, 400)
      assert.equal((await request('PATCH', `/products/${p.id}/photos/order`, { photoIds: [foreign.id, first.id] })).statusCode, 409)
      assert.equal((await request('DELETE', `/products/${p.id}/photos/${foreign.id}`)).statusCode, 404)
      const assetCount = assets.size
      const key = randomUUID()
      assert.equal((await request('DELETE', `/products/${p.id}/photos/${second.id}`, undefined, key)).statusCode, 204)
      assert.equal((await request('DELETE', `/products/${p.id}/photos/${second.id}`, undefined, key)).statusCode, 204)
      assert.equal(assets.size, assetCount)
      assert.ok(await prisma.productPhoto.findUnique({ where: { id: foreign.id } }))
      const remaining = await prisma.productPhoto.findMany({ where: { productId: p.id } })
      assert.deepEqual(remaining.map(photo => [photo.id, photo.position]), [[first.id, 0]])
    })

    await photosTest.test('cloud errors are safe and a DB failure retains a recoverable original without a false receipt', async () => {
      const p = await product()
      const key = randomUUID()
      upstreamFailure = true
      const failed = await sendPhoto(p.id, { key })
      upstreamFailure = false
      assert.equal(failed.statusCode, 502)
      assert.ok(!failed.body.includes('synthetic upstream details'))
      assert.equal(await prisma.productPhoto.count({ where: { productId: p.id } }), 0)
      upstreamFailure = 400
      assert.equal((await sendPhoto(p.id, { key })).statusCode, 422)
      upstreamFailure = false
      await prisma.$executeRawUnsafe(`CREATE FUNCTION fail_photo_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic photo failure'; END $$`)
      await prisma.$executeRawUnsafe('CREATE TRIGGER fail_photo_audit BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION fail_photo_audit()')
      try {
        const rolledBack = await sendPhoto(p.id, { key })
        assert.equal(rolledBack.statusCode, 500)
        assert.equal(await prisma.productPhoto.count({ where: { productId: p.id } }), 0)
        assert.equal(await prisma.idempotencyRecord.count({ where: { userId: user.id, key } }), 0)
      } finally {
        await prisma.$executeRawUnsafe('DROP TRIGGER fail_photo_audit ON "AuditLog"')
        await prisma.$executeRawUnsafe('DROP FUNCTION fail_photo_audit()')
      }
      const originalAssetCount = assets.size
      const retried = await sendPhoto(p.id, { key })
      assert.equal(retried.statusCode, 201)
      assert.equal(assets.size, originalAssetCount)
      assert.equal(await prisma.productPhoto.count({ where: { productId: p.id } }), 1)
    })

    await photosTest.test('two uploads competing for the last slot cannot exceed ten photographs', async () => {
      const p = await product()
      await prisma.productPhoto.createMany({ data: Array.from({ length: 9 }, (_, position) => ({
        productId: p.id, position, publicId: `CRM-TechLab/products/${p.id}/test-${position}`,
        url: `https://res.cloudinary.com/test/image/upload/test-${position}.webp`,
      })) })
      const responses = await Promise.all([sendPhoto(p.id), sendPhoto(p.id)])
      assert.equal(responses.filter(response => response.statusCode === 201).length, 1)
      assert.ok(responses.every(response => [201, 409, 422].includes(response.statusCode)))
      assert.equal(await prisma.productPhoto.count({ where: { productId: p.id } }), 10)
      const before = uploads.length
      assert.equal((await sendPhoto(p.id)).statusCode, 422)
      assert.equal(uploads.length, before)
    })
  })

  await t.test('Zod migration preserves optional PATCH fields without applying create defaults', async () => {
    const a = await prisma.financialAccount.create({ data: { name: 'Inactive', isActive: false } })
    assert.equal((await request('PATCH', `/financial/accounts/${a.id}`, { description: 'Updated' })).statusCode, 200)
    assert.equal((await prisma.financialAccount.findUnique({ where: { id: a.id } })).isActive, false)
    const supplier = await prisma.supplier.create({ data: { name: 'Foreign', isLocal: false } })
    assert.equal((await request('PATCH', `/suppliers/${supplier.id}`, { notes: 'Updated' })).statusCode, 200)
    assert.equal((await prisma.supplier.findUnique({ where: { id: supplier.id } })).isLocal, false)
  })

  await t.test('invalid pagination, dates, precision and large payloads fail before writes', async () => {
    for (const path of ['/public/products?limit=100000', '/inventory?page=-1', '/financial/ledger?from=invalid']) {
      assert.equal((await request('GET', path)).statusCode, 400)
    }
    assert.equal((await request('POST', '/financial/transactions', { type: 'INCOME', amount: 0.001, description: 'Invalid precision' })).statusCode, 400)
    assert.equal((await request('POST', '/financial/transactions', { type: 'INCOME', amount: 100, description: 'x'.repeat(300000) })).statusCode, 413)
  })

  await t.test('login and inquiry throttling cannot be bypassed by forged proxy headers', async () => {
    for (let index = 0; index < 6; index++) {
      const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: {}, headers: { 'x-forwarded-for': `192.0.2.${index}` } })
      assert.equal(response.statusCode, index < 5 ? 400 : 429)
    }
    for (let index = 0; index < 11; index++) {
      const response = await app.inject({ method: 'POST', url: '/api/public/inquiries', payload: {}, headers: { 'x-forwarded-for': `192.0.2.${index}` } })
      assert.equal(response.statusCode, index < 10 ? 400 : 429)
    }
  })

  await t.test('sensitive writes leave audit records without copying request payloads', async () => {
    const logs = await prisma.auditLog.findMany({ where: { userId: user.id } })
    assert.ok(logs.length > 5)
    for (const log of logs) assert.deepEqual(Object.keys(log.data), ['requestHash'])
  })

  await t.test('database constraints also reject future invalid writes outside the API', async () => {
    const stock = await item(1)
    await assert.rejects(prisma.inventoryItem.update({ where: { id: stock.id }, data: { quantity: -1 } }))
    assert.equal((await prisma.inventoryItem.findUnique({ where: { id: stock.id } })).quantity, 1)
    await assert.rejects(prisma.financialTransaction.create({ data: { type: 'INCOME', amount: -1, description: 'Invalid write' } }))
  })
})
