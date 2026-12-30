const test = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')

Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: 'postgresql://test@127.0.0.1:1/unused',
  JWT_SECRET: randomBytes(32).toString('hex'), CLOUDINARY_CLOUD_NAME: 'test',
  CLOUDINARY_API_KEY: randomBytes(16).toString('hex'), CLOUDINARY_API_SECRET: randomBytes(16).toString('hex'),
})
const { intakeFields, intakeNewOrder, syntheticIntakeDirectory } = require('../dist/modules/workorders/intake.js')

const fields = () => ({
  problemReported: 'Incidencia sintética',
  observations: {
    physicalCondition: 'Rayón superficial',
    functions: [{ name: 'Carga', state: 'DEFECTIVE' }, { name: 'Cámara', state: 'NOT_CHECKED' }],
  },
  accessories: [{ name: 'Cargador', quantity: 1, condition: 'Usado' }],
})

test('intake preserves defective and unchecked as distinct states', () => {
  const parsed = intakeFields.parse(fields())
  assert.deepEqual(parsed.observations.functions.map(item => item.state), ['DEFECTIVE', 'NOT_CHECKED'])
  assert.deepEqual(parsed.observations.photoOmissions, [])
})

test('intake requires reasons for inapplicable functions and valid accessory quantities', () => {
  const sample = fields()
  sample.observations.functions[0].state = 'NOT_APPLICABLE'
  assert.equal(intakeFields.safeParse(sample).success, false)
  sample.observations.functions[0].detail = 'El equipo no tiene batería'
  assert.equal(intakeFields.safeParse(sample).success, true)
  sample.accessories[0].quantity = 0
  assert.equal(intakeFields.safeParse(sample).success, false)
})

test('controlled orders accept a single source of device identity and require the version', () => {
  const reception = { stage: 'WORKSHOP', device: { existingDeviceId: 'device-test' }, records: fields() }
  const order = { customerId: 'customer-test', receptions: [reception] }
  assert.equal(intakeNewOrder.safeParse(order).success, false)
  order.workflowVersion = 1
  assert.equal(intakeNewOrder.safeParse(order).success, true)
  reception.device.newDevice = { deviceType: 'PC', brand: 'A', model: '1' }
  assert.equal(intakeNewOrder.safeParse(order).success, false)
})

test('a synthetic storage path alone cannot enable the local workflow', () => {
  process.env.CTLAB_PRIVATE_INTAKE_DIR = require('node:path').resolve('ctlab-db-unit', 'private-intakes')
  process.env.ISOLATED_DATABASE_TEST = '1'
  assert.equal(syntheticIntakeDirectory(), undefined)
})
