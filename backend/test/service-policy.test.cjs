const test = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')

process.env.NODE_ENV = 'test'
process.env.DATABASE_URL = 'postgresql://test@127.0.0.1:1/unused'
process.env.JWT_SECRET = randomBytes(32).toString('hex')
process.env.CLOUDINARY_CLOUD_NAME = 'test'
process.env.CLOUDINARY_API_KEY = randomBytes(16).toString('hex')
process.env.CLOUDINARY_API_SECRET = randomBytes(16).toString('hex')
const { addBusinessDays, serviceCoverage } = require('../dist/modules/warranties/service-policy.js')
const calendar = { reference: 'Calendario sintético unitario', weekdays: [1, 2, 3, 4, 5],
  holidays: ['2026-12-25', '2027-01-01'], validFrom: '2026-01-01', validThrough: '2027-12-31' }

test('business-day warranty uses the configured calendar and keeps local time', () => {
  const date = new Date('2026-12-24T16:30:00.000Z')
  assert.equal(addBusinessDays(date, 30, calendar).toISOString(), '2027-02-08T16:30:00.000Z')
  assert.throws(() => addBusinessDays(date, 30, { ...calendar, validThrough: '2027-01-15' }), /calendario/)
})

test('maintenance uses three calendar months and software requires an isolated calendar', () => {
  const date = new Date('2026-01-31T18:00:00.000Z')
  assert.equal(serviceCoverage('HARDWARE_MAINTENANCE', date).expiresAt.toISOString(), '2026-04-30T18:00:00.000Z')
  assert.throws(() => serviceCoverage('SOFTWARE_AFFINE', date), /calendario/)
})
