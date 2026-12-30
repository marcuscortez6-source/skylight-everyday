import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import child from 'node:child_process'
import { loadSession, saveSession, removeSession } from '../Connector/vault.mjs'

const sample = {
  frameId: 'home-test-12345',
  tokens: { accessToken: 'sample-access-private', refreshToken: 'sample-refresh-private', expiresAt: 1234567890 },
}
const renewed = { frameId: 'other', tokens: { accessToken: 'next-access', refreshToken: 'next-refresh', expiresAt: 2345678901 } }
const error = /private Skylight session/

function fixture(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'skylight-vault-'))
  const file = join(dir, 'session.enc')
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }))
  // No native command is ever passed through to the operating system.
  const mock = { dir, file, calls: [], keys: new Map(), path: '"/tmp/User One/login.keychain-db"' }
  t.mock.method(child, 'spawnSync', (cmd, args, options) => {
    mock.calls.push({ cmd, args, options })
    if (cmd !== '/usr/bin/security') throw new Error('Unexpected command')
    const reply = stdout => ({ status: 0, stdout })
    if (mock.fail === args[0]) return { status: 1, stderr: sample.tokens.accessToken }
    if (args[0] === 'login-keychain') {
      // security login-keychain rejects an explicit domain on the affected Macs.
      if (args.length !== 1) return { status: 1, stdout: '', stderr: '' }
      return reply('    ' + mock.path + '\n')
    }
    if (args[0] === '-i') {
      const m = options.input.match(/^add-generic-password -a skylight-dot -s (local\.skylight-dot\.session\.v1\.[0-9a-f]{32}) -w ([0-9a-f]{64}) ("[^"]+")\n$/)
      if (!m || m[3] !== mock.path || mock.keys.has(m[1])) throw new Error('Unsafe interactive input')
      mock.keys.set(m[1], mock.mismatch ? 'a'.repeat(64) : m[2])
      return reply('security> ')
    }
    const service = args[args.indexOf('-s') + 1]
    if (args[args.indexOf('-a') + 1] !== 'skylight-dot' || args.at(-1) !== mock.path.slice(1, -1))
      throw new Error('Wrong account or location')
    if (!mock.keys.has(service)) return { status: 44 }
    if (args[0] === 'find-generic-password') return reply(mock.keys.get(service) + '\n')
    if (args[0] === 'delete-generic-password') { mock.keys.delete(service); return reply('') }
    throw new Error('Unexpected subcommand')
  })
  return mock
}

test('encrypted round trip, rotation and idempotent disconnect leave unrelated files and keys alone', t => {
  const { dir, file, calls, keys } = fixture(t)
  keys.set('unrelated', 'different-key')
  fs.writeFileSync(join(dir, 'keep.txt'), 'retain')
  assert.equal(loadSession(dir), null)
  assert.equal(removeSession(dir), false)
  assert.equal(calls.length, 0)
  saveSession(dir, sample)
  const bytes = fs.readFileSync(file)
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.equal(keys.size, 2)
  const key = [...keys.values()][1]
  assert.match(key, /^[0-9a-f]{64}$/)
  for (const plaintext of [key, sample.frameId, sample.tokens.accessToken, sample.tokens.refreshToken]) {
    assert.ok(!bytes.includes(plaintext))
    assert.ok(!JSON.stringify(calls.map(({ args }) => args)).includes(plaintext))
  }
  assert.ok(calls.every(({ options }) => options.shell === false && options.stdio.every(mode => mode === 'pipe')))
  assert.deepEqual(calls.find(({ options }) => options.input)?.args, ['-i'])
  assert.deepEqual(loadSession(dir), sample)
  saveSession(dir, sample)
  assert.notDeepEqual(fs.readFileSync(file), bytes)
  saveSession(dir, renewed)
  assert.deepEqual(loadSession(dir), renewed)
  assert.equal(calls.filter(({ args }) => args[0] === '-i').length, 1)
  assert.equal(removeSession(dir), true)
  assert.equal(removeSession(dir), false)
  assert.equal(loadSession(dir), null)
  assert.deepEqual(fs.readdirSync(dir), ['keep.txt'])
  assert.deepEqual([...keys.entries()], [['unrelated', 'different-key']])
})

test('tampering cannot replace a session or delete its key', t => {
  const { dir, file, keys } = fixture(t)
  saveSession(dir, sample)
  const original = fs.readFileSync(file)
  for (const at of [0, 9, 24, 36, original.length - 1]) {
    const bad = Buffer.from(original)
    bad[at] ^= 1
    fs.writeFileSync(file, bad)
    assert.throws(() => loadSession(dir), error)
    assert.throws(() => saveSession(dir, renewed), error)
    assert.throws(() => removeSession(dir), error)
    assert.deepEqual(fs.readFileSync(file), bad)
    assert.equal(keys.size, 1)
  }
  fs.writeFileSync(file, original)
  assert.deepEqual(loadSession(dir), sample)
})

test('invalid credentials or unsafe access never reaches Keychain', t => {
  const { dir, file, calls } = fixture(t)
  for (const value of [
    null, {}, { ...sample, frameId: '../path' },
    { ...sample, tokens: { ...sample.tokens, expiresAt: NaN } },
    { ...sample, tokens: { ...sample.tokens, refreshToken: '' } },
    { ...sample, tokens: { ...sample.tokens, accessToken: 'bad\nheader' } },
  ]) assert.throws(() => saveSession(dir, value), error)
  fs.chmodSync(dir, 0o755)
  assert.throws(() => saveSession(dir, sample), error)
  fs.chmodSync(dir, 0o700)
  const other = join(dir, 'other')
  fs.writeFileSync(other, 'x'.repeat(100), { mode: 0o600 })
  fs.symlinkSync(other, file)
  assert.throws(() => saveSession(dir, sample), error)
  assert.throws(() => removeSession(dir), error)
  fs.unlinkSync(file)
  fs.linkSync(other, file)
  assert.throws(() => saveSession(dir, sample), error)
  fs.unlinkSync(file)
  fs.symlinkSync(dir, join(dir, 'alias'), 'dir')
  assert.throws(() => saveSession(join(dir, 'alias'), sample), error)
  assert.equal(calls.length, 0)
  saveSession(dir, sample)
  fs.chmodSync(file, 0o644)
  calls.length = 0
  assert.throws(() => loadSession(dir), error)
  assert.throws(() => removeSession(dir), error)
  assert.equal(calls.length, 0)
})

test('interactive failures, mismatched readback and command injection leave no session or temporary file', t => {
  const mock = fixture(t)
  mock.fail = '-i'
  assert.throws(() => saveSession(mock.dir, sample), err => error.test(err.message) && !err.message.includes('sample-'))
  assert.deepEqual(fs.readdirSync(mock.dir), [])
  mock.fail = ''
  mock.mismatch = true
  assert.throws(() => saveSession(mock.dir, sample), error)
  assert.deepEqual(fs.readdirSync(mock.dir), [])
  assert.equal(mock.keys.size, 1) // mismatched key is not ours to delete
  mock.calls.length = 0
  mock.path = '"/path"\ndelete-generic-password -s unrelated\n"rest"'
  assert.throws(() => saveSession(mock.dir, sample), error)
  assert.equal(mock.calls.length, 1)
  assert.equal(mock.calls[0].args[0], 'login-keychain')
})

test('denied access or denied deletion preserves the original ciphertext', t => {
  const mock = fixture(t)
  saveSession(mock.dir, sample)
  const old = fs.readFileSync(mock.file)
  mock.fail = 'find-generic-password'
  assert.throws(() => loadSession(mock.dir), error)
  assert.throws(() => saveSession(mock.dir, renewed), error)
  mock.fail = 'delete-generic-password'
  assert.throws(() => removeSession(mock.dir), error)
  assert.deepEqual(fs.readFileSync(mock.file), old)
  assert.deepEqual(loadSession(mock.dir), sample)
})

test('failed local commit removes only its own new Keychain item and temporary file', t => {
  const mock = fixture(t)
  t.mock.method(fs, 'renameSync', () => { throw new Error('disk failure') })
  assert.throws(() => saveSession(mock.dir, sample), error)
  assert.deepEqual(fs.readdirSync(mock.dir), [])
  assert.equal(mock.keys.size, 0)
})

test('saving, loading and removing use login-keychain with no domain argument', t => {
  const mock = fixture(t)
  saveSession(mock.dir, sample)
  assert.deepEqual(loadSession(mock.dir), sample)
  assert.equal(removeSession(mock.dir), true)
  assert.deepEqual(mock.calls.map(({ args }) => args[0]), [
    'login-keychain', '-i', 'find-generic-password',
    'login-keychain', 'find-generic-password',
    'login-keychain', 'find-generic-password', 'delete-generic-password',
  ])
  for (const { args } of mock.calls) {
    if (args[0] === 'login-keychain') assert.deepEqual(args, ['login-keychain'])
  }
})

test('missing or malformed login paths stop after one lookup and report only the generic error', t => {
  const mock = fixture(t)
  const message = 'Could not access the private Skylight session. Check your login Keychain and session file permissions.'
  const out = t.mock.method(process.stdout, 'write', () => true)
  const err = t.mock.method(process.stderr, 'write', () => true)
  for (const path of [null, '', '""', 'relative/path', '"unfinished', '"/folder/one"\n"/folder/two"']) {
    mock.calls.length = 0
    mock.fail = path === null ? 'login-keychain' : ''
    mock.path = path
    assert.throws(() => saveSession(mock.dir, sample), { message })
    assert.deepEqual(mock.calls.map(({ args }) => args), [['login-keychain']])
    assert.deepEqual(fs.readdirSync(mock.dir), [])
    assert.equal(mock.keys.size, 0)
  }
  out.mock.restore()
  err.mock.restore()
  assert.equal(out.mock.callCount() + err.mock.callCount(), 0)
})
