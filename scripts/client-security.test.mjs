import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID, webcrypto } from 'node:crypto'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const require = createRequire(import.meta.url)
function load(file, imports = {}) {
  const source = readFileSync(new URL(`../frontend/src/${file}`, import.meta.url), 'utf8').replaceAll('import.meta.env', '__viteEnv')
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
  const module = { exports: {} }
  runInNewContext(compiled.outputText, { module, exports: module.exports, crypto: webcrypto, FormData, __viteEnv: {}, require: (name) => imports[name] ?? require(name) })
  return module.exports
}

test('client reuses uncertain operation keys and releases them after confirmed responses', async () => {
  const keys = load('lib/operation-key.ts')
  const handlers = {}
  const api = { interceptors: {
    request: { use: (handler) => { handlers.request = handler } },
    response: { use: (success, error) => { handlers.success = success; handlers.error = error } },
  } }
  const state = { token: randomUUID(), user: { id: 'test-user' }, logout: () => {} }
  load('lib/api.ts', {
    axios: { __esModule: true, default: { create: () => api } },
    '../store/auth.store': { useAuthStore: { getState: () => state } },
    './operation-key': keys,
  })
  const request = (amount = 20) => handlers.request({ method: 'post', url: '/quotes/test/payments', data: { amount }, headers: {} })
  const first = request()
  assert.equal(request().headers['Idempotency-Key'], first.headers['Idempotency-Key'])
  await assert.rejects(handlers.error({ response: { status: 500 }, config: first }))
  assert.equal(request().headers['Idempotency-Key'], first.headers['Idempotency-Key'])
  await assert.rejects(handlers.error({ config: first }))
  assert.equal(request().headers['Idempotency-Key'], first.headers['Idempotency-Key'])
  assert.notEqual(request(30).headers['Idempotency-Key'], first.headers['Idempotency-Key'])
  handlers.success({ config: first })
  const next = request()
  assert.notEqual(next.headers['Idempotency-Key'], first.headers['Idempotency-Key'])
  await assert.rejects(handlers.error({ response: { status: 400 }, config: next }))
  assert.notEqual(request().headers['Idempotency-Key'], next.headers['Idempotency-Key'])
})

test('logout and a new login remove cached private data and pending operation keys', () => {
  const keys = load('lib/operation-key.ts')
  const { queryClient } = load('lib/query-client.ts')
  const { useAuthStore } = load('store/auth.store.ts', {
    'zustand/middleware': { persist: (initializer) => initializer },
    '../lib/query-client': { queryClient },
    '../lib/operation-key': keys,
  })
  useAuthStore.getState().setAuth(randomUUID(), { id: 'first', name: 'Test', email: 'test@example.invalid' })
  queryClient.setQueryData(['customers'], [{ id: 'private-customer' }])
  const previous = keys.operationKey('operation')
  useAuthStore.getState().logout()
  assert.equal(useAuthStore.getState().token, null)
  assert.equal(queryClient.getQueryData(['customers']), undefined)
  assert.notEqual(keys.operationKey('operation'), previous)
  queryClient.setQueryData(['financial'], { balance: 100 })
  useAuthStore.getState().setAuth(randomUUID(), { id: 'second', name: 'Test', email: 'test2@example.invalid' })
  assert.equal(queryClient.getQueryData(['financial']), undefined)
  queryClient.clear()
})

test('photo uploads distinguish file contents and retain operation keys after uncertain responses', async () => {
  const keys = load('lib/operation-key.ts')
  const calls = []
  let userId = 'photo-user'
  const api = { post: async (url, body, options) => {
    calls.push({ url, body, key: options.headers['Idempotency-Key'] })
    throw new Error('Synthetic lost response')
  } }
  const { useUploadProductPhoto } = load('api/products.ts', {
    '@tanstack/react-query': { useMutation: (options) => options, useQueryClient: () => ({ invalidateQueries: async () => {} }) },
    '../lib/api': { api },
    '../lib/operation-key': keys,
    '../store/auth.store': { useAuthStore: { getState: () => ({ user: { id: userId } }) } },
  })
  const mutation = useUploadProductPhoto('test-product')
  const first = new File(['first image bytes'], 'same-name.png', { type: 'image/png' })
  const other = new File(['other image bytes'], 'same-name.png', { type: 'image/png' })
  await assert.rejects(mutation.mutationFn(first))
  await assert.rejects(mutation.mutationFn(first))
  assert.equal(calls[0].key, calls[1].key)
  await assert.rejects(mutation.mutationFn(other))
  assert.notEqual(calls[2].key, calls[0].key)
  assert.ok(calls[0].body instanceof FormData)
  assert.equal(await calls[0].body.get('file').text(), 'first image bytes')
  keys.completeOperation(calls[0].key)
  await assert.rejects(mutation.mutationFn(first))
  assert.notEqual(calls[3].key, calls[0].key)
  userId = 'other-user'
  await assert.rejects(mutation.mutationFn(first))
  assert.notEqual(calls[4].key, calls[3].key)
})

test('WhatsApp separates pending reconciliation from debt and formats commercial validity', () => {
  const { buildWhatsAppText, fmtQuoteDeadline, fmtQuoteMoney } = load('components/quotes/quote-presentation.ts')
  const quote = {
    number: 'COT-TEST', total: 100, items: [], validUntil: '2027-01-01T05:59:59.999Z',
  }
  const base = {
    total: '100.00', registered: '0.00', withConfirmedEntry: '0.00', confirmedForQuote: '0.00',
    pendingReconciliation: '0.00', accountingBalance: '100.00', balanceIfReconciled: '100.00', canRegister: true,
  }
  const pending = buildWhatsAppText(quote, {
    ...base, registered: '65.00', withConfirmedEntry: '40.00', pendingReconciliation: '65.00', balanceIfReconciled: '35.00',
  })
  assert.ok(pending.includes(`Abonos pendientes de conciliación: ${fmtQuoteMoney(65)}`))
  assert.ok(pending.includes(`Saldo estimado si se confirman: ${fmtQuoteMoney(35)}`))
  assert.ok(pending.includes('31 dic 2026 (fin del día, hora de Costa Rica)'))
  assert.ok(!/Saldo pendiente|Saldo contable|Pagos acreditados/.test(pending))
  const fullyRegistered = buildWhatsAppText(quote, {
    ...base, registered: '100.00', pendingReconciliation: '100.00', balanceIfReconciled: '0.00',
  })
  assert.ok(fullyRegistered.includes(`Saldo estimado si se confirman: ${fmtQuoteMoney(0)}`))
  assert.ok(!fullyRegistered.includes('Pagos acreditados'))
  const accredited = buildWhatsAppText(quote, {
    ...base, registered: '40.00', confirmedForQuote: '40.00', accountingBalance: '60.00', balanceIfReconciled: '60.00',
  })
  assert.ok(accredited.includes(`Pagos acreditados a la cotización: ${fmtQuoteMoney(40)}`))
  assert.ok(accredited.includes(`Saldo contable: ${fmtQuoteMoney(60)}`))
  assert.ok(!accredited.includes('pendientes de conciliación'))
  assert.ok(buildWhatsAppText(quote).includes('Saldo por consultar.'))
  assert.ok(!buildWhatsAppText(quote, base).includes('Saldo'))
  assert.ok(fmtQuoteDeadline('2026-12-21T00:00:00.000Z').startsWith('20 dic 2026'))
})
