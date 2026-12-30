const test = require('node:test')
const assert = require('node:assert/strict')
const { quoteDeadline, isQuoteValidAt } = require('../dist/modules/quotes/quote-validity.js')

test('a commercial date remains valid through the last millisecond in Costa Rica', () => {
  const deadline = quoteDeadline('2026-12-21')
  assert.equal(deadline.toISOString(), '2026-12-22T05:59:59.999Z')
  for (const value of ['2026-12-21T05:59:59.999Z', '2026-12-21T06:00:00.000Z',
    '2026-12-21T18:00:00.000Z', '2026-12-22T05:59:59.999Z']) {
    assert.equal(isQuoteValidAt(deadline, new Date(value)), true, value)
  }
  for (const value of ['2026-12-22T06:00:00.000Z', '2026-12-22T06:00:00.001Z']) {
    assert.equal(isQuoteValidAt(deadline, new Date(value)), false, value)
  }
})

test('commercial validity crosses month, leap day and year boundaries', () => {
  for (const [date, nextDay] of [['2028-02-29', '2028-03-01'], ['2026-04-30', '2026-05-01'], ['2026-12-31', '2027-01-01']]) {
    const deadline = quoteDeadline(date)
    assert.equal(deadline.toISOString(), `${nextDay}T05:59:59.999Z`)
    assert.equal(isQuoteValidAt(deadline, new Date(`${nextDay}T06:00:00.000Z`)), false)
  }
})

test('an explicit or historical timestamp keeps its instant', () => {
  const legacy = quoteDeadline('2026-12-21T00:00:00.000Z')
  assert.equal(legacy.toISOString(), '2026-12-21T00:00:00.000Z')
  assert.equal(isQuoteValidAt(legacy, new Date('2026-12-21T06:00:00.000Z')), false)
  assert.equal(quoteDeadline('2026-12-21T16:00:00-06:00').toISOString(), '2026-12-21T22:00:00.000Z')
  assert.equal(isQuoteValidAt(null, new Date('2026-12-21T06:00:00.000Z')), true)
})
