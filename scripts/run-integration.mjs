import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import legacyIntakeFixture from '../backend/test/fixtures/intake-legacy.cjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const extension = process.platform === 'win32' ? '.exe' : ''
const localEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^(PG|PRISMA_|DATABASE_URL$|DIRECT_URL$|TEST_DATABASE_URL$|NODE_OPTIONS$)/i.test(name),
))
const execute = (command, args, env = localEnv) => execFileSync(command, args, {
  cwd: root, env, windowsHide: true, timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'],
})

let bin = process.env.PG_BIN
if (!bin && process.platform === 'win32') {
  bin = 'C:/Program Files/PostgreSQL/18/bin'
}
if (!bin) {
  try { bin = execute('pg_config', ['--bindir']).toString().trim() } catch { /* Report below. */ }
}
if (!bin || !existsSync(path.join(bin, `initdb${extension}`))) {
  console.error('PostgreSQL local no encontrado. Configura PG_BIN con la carpeta de binarios; no se usará DATABASE_URL.')
  process.exit(1)
}

const parent = realpathSync(tmpdir())
const temporary = mkdtempSync(path.join(parent, 'ctlab-db-'))
const data = path.join(temporary, 'data')
// PostgreSQL children must not inherit captured pipes on Windows: that can keep pg_ctl open.
const pg = (name, args) => execFileSync(path.join(bin, `${name}${extension}`), args, {
  cwd: root, env: localEnv, windowsHide: true, timeout: 20000, stdio: 'ignore',
})
let started = false
let stopped = true
let stage = 'prepare'
try {
  const port = await new Promise((resolve, reject) => {
    const socket = createServer()
    socket.once('error', reject)
    socket.listen(0, '127.0.0.1', () => {
      const selected = socket.address().port
      socket.close((error) => error ? reject(error) : resolve(selected))
    })
  })
  stage = 'initdb'
  pg('initdb', ['-D', data, '-U', 'postgres', '-A', 'trust', '--encoding=UTF8', '--locale=C'])
  stage = 'start'
  started = true
  // Use TCP only. Ubuntu's default Unix socket directory belongs to the system
  // postgres user, not to the unprivileged user running these isolated tests.
  pg('pg_ctl', ['-D', data, '-l', path.join(temporary, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port} -c unix_socket_directories=`, '-w', 'start'])
  function verifyTarget(database) {
    const identity = execute(path.join(bin, `psql${extension}`), [
      '-X', '-A', '-t', '-w', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', database,
      '-v', 'ON_ERROR_STOP=1',
      '-c', "SELECT current_database(), inet_server_addr(), inet_server_port(), current_setting('data_directory')",
    ]).toString().trim()
    const [actualDatabase, actualHost, actualPort, actualData] = identity.split('|')
    if (actualDatabase !== database || actualHost !== '127.0.0.1' || actualPort !== String(port) ||
        !actualData || realpathSync(actualData) !== realpathSync(data)) {
      throw new Error('La identidad de PostgreSQL no corresponde al clúster temporal')
    }
  }
  stage = 'verify cluster'
  verifyTarget('postgres')
  stage = 'createdb'
  const database = `ctlab_test_${randomBytes(8).toString('hex')}`
  pg('createdb', ['-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', database])
  stage = 'verify target'
  verifyTarget(database)
  const url = `postgresql://postgres@127.0.0.1:${port}/${database}?connection_limit=10`
  const env = {
    ...localEnv, DATABASE_URL: url, DIRECT_URL: url, TEST_DATABASE_URL: url,
    ISOLATED_DATABASE_TEST: '1', NODE_ENV: 'test',
    JWT_SECRET: randomBytes(32).toString('hex'),
    CLOUDINARY_CLOUD_NAME: 'test', CLOUDINARY_API_KEY: randomBytes(16).toString('hex'),
    CLOUDINARY_API_SECRET: randomBytes(16).toString('hex'), TRUST_PROXY_HOPS: '0',
    CTLAB_PRIVATE_INTAKE_DIR: path.join(temporary, 'private-intakes'),
    CTLAB_ISOLATED_DB_DIR: realpathSync(data),
    CTLAB_SYNTHETIC_WARRANTY_CALENDAR: JSON.stringify({
      reference: 'Calendario exclusivo de pruebas', weekdays: [1, 2, 3, 4, 5],
      holidays: ['2026-12-25', '2027-01-01'], validFrom: '2020-01-01', validThrough: '2100-12-31',
    }),
    PG_BIN: bin,
  }
  const prismaDirectory = path.join(root, 'backend', 'prisma')
  const legacyDirectory = path.join(temporary, 'legacy-prisma')
  const legacyMigrations = path.join(legacyDirectory, 'migrations')
  const migrations = path.join(prismaDirectory, 'migrations')
  const firstIntakeMigration = '20261215010000_intake_reception'
  mkdirSync(legacyMigrations, { recursive: true })
  copyFileSync(path.join(migrations, 'migration_lock.toml'), path.join(legacyMigrations, 'migration_lock.toml'))
  copyFileSync(path.join(prismaDirectory, 'schema.prisma'), path.join(legacyDirectory, 'schema.prisma'))
  for (const item of readdirSync(migrations, { withFileTypes: true })) {
    if (item.isDirectory() && item.name < firstIntakeMigration) {
      cpSync(path.join(migrations, item.name), path.join(legacyMigrations, item.name), { recursive: true })
    }
  }
  const migrate = schema => execute(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy', '--schema', schema], env)
  function runTests(args) {
    try { process.stdout.write(execute(process.execPath, args, env)) }
    catch (error) {
      if (error.stdout) process.stdout.write(error.stdout)
      if (error.stderr) process.stderr.write(error.stderr)
      throw error
    }
  }
  stage = 'legacy migrations'
  migrate(path.join(legacyDirectory, 'schema.prisma'))
  stage = 'synthetic legacy fixture'
  execute(path.join(bin, `psql${extension}`), [
    '-X', '-w', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', database,
    '-v', 'ON_ERROR_STOP=1', '-c', legacyIntakeFixture,
  ])
  stage = 'legacy quote list'
  runTests(['--test', 'backend/test/quote-list-legacy.integration.cjs'])
  stage = 'intake migrations'
  verifyTarget(database)
  migrate(path.join(prismaDirectory, 'schema.prisma'))
  execute(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'status', '--schema', path.join(prismaDirectory, 'schema.prisma')], env)
  console.log('Destino temporal verificado por base, dirección, puerto y directorio. Historial migrado desde vacío y fases 01.1–01.5 aplicadas sobre datos sintéticos anteriores.')
  try {
    stage = 'tests'
    runTests([
      '--test', '--test-concurrency=1', 'backend/test/operations.integration.cjs',
      'backend/test/certificates.integration.cjs', 'backend/test/intake.integration.cjs',
      'backend/test/quote-authorization.integration.cjs',
      'backend/test/quality-reconciliation.integration.cjs',
    ])
    if (env.CTLAB_BROWSER_BIN) {
      stage = 'browser acceptance'
      runTests(['backend/test/intake.browser.cjs'])
    }
  } catch (error) {
    // Test assertions must not include database URLs or environment values.
    process.exitCode = 1
  }
  if (process.exitCode !== 1) {
    stage = 'synthetic backup and restore'
    const restored = `ctlab_restore_${randomBytes(8).toString('hex')}`
    const dump = path.join(temporary, 'synthetic-validation.dump')
    const connection = ['-h', '127.0.0.1', '-p', String(port), '-U', 'postgres']
    verifyTarget(database)
    execute(path.join(bin, `pg_dump${extension}`), [...connection, '-w', '-Fc', '-d', database, '-f', dump])
    pg('createdb', [...connection, restored])
    verifyTarget(restored)
    execute(path.join(bin, `pg_restore${extension}`), [...connection, '-w', '--exit-on-error', '--no-owner', '-d', restored, dump])
    const tables = ['Customer', 'WorkOrderDevice', 'Quote', 'Payment', 'FinancialTransaction', 'IncomeReconciliation',
      'QualityRun', 'UnitHandover', 'Warranty', 'WarrantyCertificate', 'WarrantyCoverage']
    const fingerprint = db => execute(path.join(bin, `psql${extension}`), [
      ...connection, '-X', '-w', '-A', '-t', '-d', db, '-v', 'ON_ERROR_STOP=1', '-c',
      tables.map(table => `SELECT '${table}:' || count(*) || ':' || md5(COALESCE(string_agg(to_jsonb(t)::text, '\\n' ORDER BY t.id), '')) FROM "${table}" AS t`).join(' UNION ALL '),
    ]).toString().trim().split(/\r?\n/).sort().join('\n')
    const original = fingerprint(database)
    if (!original || original !== fingerprint(restored)) throw new Error('La restauración sintética no coincide con la fuente')
    console.log('Restauración sintética verificada por conteo y huella en órdenes, pagos, QA, cierres y certificados.')
  }
} catch (error) {
  console.error(`No se pudo completar la etapa aislada ${stage} (${error.status ?? error.code ?? 'error'}). No se utilizó la base configurada en .env.`)
  if (stage === 'start' && existsSync(path.join(temporary, 'postgres.log'))) {
    // Only startup failures from this fresh local cluster; never SQL or env values.
    const failures = readFileSync(path.join(temporary, 'postgres.log'), 'utf8').split('\n').filter(line => /\b(?:FATAL|PANIC):/.test(line))
    for (const failure of failures.slice(-5)) console.error(failure)
  }
  process.exitCode = 1
} finally {
  if (started) {
    try { pg('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']) } catch {
      // A failed start can leave no server to stop. Exit code 3 confirms that;
      // other failures must preserve the directory for investigation.
      try { pg('pg_ctl', ['-D', data, 'status']); stopped = false } catch (error) { stopped = error.status === 3 }
      if (!stopped) {
        console.error('No se pudo detener PostgreSQL temporal; se conservó su directorio para revisión.')
        process.exitCode = 1
      }
    }
  }
  // A resolved direct child with this prefix is the only allowed deletion target.
  if (stopped && path.dirname(path.resolve(temporary)) === parent && path.basename(temporary).startsWith('ctlab-db-')) {
    rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}
