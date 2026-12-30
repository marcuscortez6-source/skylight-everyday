import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { runMacSetup } from '../Connector/mac.mjs'

const email = 'guest@example.invalid', password = 'example-pass', code = '398042'
const hidden = /guest@example|example-pass|398042|123457|fake-access|fake-refresh|raw-error/

// Use the real sign-in client against simulated HTTP responses. Every popup,
// account, Keychain operation, settings change and installation is a test double.
function fixture(t) {
  const home = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'Skylight popup ')))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected external request') })
  const dir = join(home, 'state'), server = join(dir, 'server.mjs')
  const mock = { writes: [], requests: [], session: null }
  const redirect = location => new Response(null, { status: 302, headers: { location } })
  const options = {
    dir, configPath: join(home, 'config.toml'),
    async send(url, init) {
      const { origin, pathname } = new URL(url)
      mock.requests.push(pathname)
      if (origin !== 'https://app.ourskylight.com' || init.redirect !== 'manual') throw new Error('Unexpected destination')
      const body = new URLSearchParams(init.body)
      switch (pathname) {
        case '/auth/session/new':
        case '/auth/mfa_challenge/new': return new Response('<input name="authenticity_token" value="fake" />')
        case '/auth/session':
          if (body.get('email') !== email || body.get('password') !== password) throw new Error('Wrong credentials')
          return redirect('/auth/mfa_challenge/new')
        case '/auth/mfa_challenge':
          return redirect(body.get('code') === code ? '/auth/session/success' : '/auth/mfa_challenge/new')
        case '/oauth/authorize': return redirect('https://ourskylight.com/welcome?code=fake')
        case '/oauth/token':
          if (mock.authError) throw new Error('raw-error ' + password)
          return Response.json({ access_token: 'fake-access', refresh_token: 'fake-refresh', expires_in: 3600 })
        default: throw new Error('Unexpected request')
      }
    },
    async frames() {
      return [{ name: 'First', id: 'one' }, { name: 'Second', id: 'two' }]
    },
    program: {
      serverPath: () => server,
      installRuntime() { mock.writes.push('install'); fs.writeFileSync(server, 'stub'); return server },
      removeRuntime() { mock.writes.push('remove'); fs.unlinkSync(server) },
    },
    storage: {
      checkLoginKeychain() {
        if (mock.lookupError) throw new Error('raw-error')
      },
      loadSession: () => mock.session,
      saveSession(_, value) { mock.writes.push('save'); mock.session = value },
      removeSession() { mock.writes.push('clear'); mock.session = null },
    },
    settings: {
      register() {
        mock.writes.push('register')
        if (mock.registerError) throw new Error('raw-error fake-refresh')
        return { changed: true }
      },
      unregister() { mock.writes.push('unregister'); return { changed: true } },
    },
  }
  mock.run = async (answers = {}) => {
    const seen = []
    const dialog = request => {
      seen.push(structuredClone(request))
      if (seen.length > 15) throw new Error('Unexpected prompt loop')
      if (Object.hasOwn(answers, request.step)) return answers[request.step]
      switch (request.step) {
        case 'credentials': return { email, password }
        case 'code': return request.retry ? code : '123457'
        case 'household': return '2'
        case 'manage': return '2'
        case 'intro': case 'install': case 'disconnect':
        case 'connected': case 'disconnected': case 'failed': return true
        default: throw new Error('Unexpected dialog')
      }
    }
    const result = await runMacSetup(dialog, options)
    assert.doesNotMatch(JSON.stringify(seen), hidden)
    mock.dialogs = seen
    mock.steps = seen.map(request => request.step)
    return result
  }
  return mock
}

test('popup retries only the incorrect code and confirms the selected household before installing', async t => {
  const m = fixture(t)
  assert.equal(await m.run(), 'connected')
  assert.deepEqual(m.steps, ['intro', 'credentials', 'code', 'code', 'household', 'install', 'connected'])
  assert.deepEqual(m.dialogs.filter(r => r.step === 'code').map(r => r.retry), [false, true])
  assert.deepEqual(m.dialogs.find(r => r.step === 'household').labels, ['First', 'Second'])
  assert.deepEqual(m.dialogs.slice(-2).map(r => r.household), ['Second', 'Second'])
  assert.equal(m.requests.filter(path => path === '/auth/session').length, 1)
  assert.equal(m.session.frameId, 'two')
  assert.equal(m.session.tokens.refreshToken, 'fake-refresh')
  assert.deepEqual(m.writes, ['install', 'save', 'register'])

  m.writes.length = 0
  assert.equal(await m.run({ disconnect: null }), 'cancelled')
  assert.deepEqual(m.writes, [])
  assert.equal(m.session.frameId, 'two')
  assert.equal(await m.run(), 'disconnected')
  assert.deepEqual(m.steps, ['manage', 'disconnect', 'disconnected'])
  assert.deepEqual(m.writes, ['unregister', 'clear', 'remove'])
  assert.equal(m.session, null)
})

test('cancelling at any prompt before installation leaves no changes', async t => {
  const m = fixture(t)
  for (const step of ['intro', 'credentials', 'code', 'household', 'install']) {
    assert.equal(await m.run({ [step]: null }), 'cancelled', step)
    assert.equal(m.steps.at(-1), step)
    if (step === 'intro' || step === 'credentials') assert.deepEqual(m.requests, [])
    assert.deepEqual(m.writes, [])
    assert.equal(m.session, null)
  }
})

test('the popup rejects invalid choices and a window error never authorizes a write', async t => {
  const m = fixture(t)
  for (const answers of [{ intro: 'yes' }, { code: 'short' }, { household: '3' }, { install: 'y' }]) {
    assert.equal(await m.run(answers), 'cancelled')
  }
  await assert.rejects(m.run({ get install() { throw new Error('raw-error ' + password) } }),
    { message: 'Setup window unavailable.' })
  assert.deepEqual(m.writes, [])
  assert.equal(m.session, null)
})

test('the popup checks Keychain availability before requesting credentials', async t => {
  const m = fixture(t)
  m.lookupError = true
  assert.equal(await m.run(), 'failed')
  assert.deepEqual(m.steps, ['intro', 'failed'])
  assert.match(m.dialogs.at(-1).message, /locate your login Keychain/)
  assert.deepEqual(m.requests, [])
  assert.deepEqual(m.writes, [])
})

test('popup reports sign-in and registration failures without exposing raw errors or retaining a new session', async t => {
  const m = fixture(t)
  m.authError = true
  assert.equal(await m.run(), 'failed')
  assert.equal(m.steps.at(-1), 'failed')
  assert.match(m.dialogs.at(-1).message, /sign in|credentials/i)
  assert.deepEqual(m.writes, [])
  m.authError = false
  m.registerError = true
  assert.equal(await m.run(), 'failed')
  assert.equal(m.steps.at(-1), 'failed')
  assert.match(m.dialogs.at(-1).message, /register|settings/i)
  assert.deepEqual(m.writes, ['install', 'save', 'register', 'clear', 'remove'])
  assert.equal(m.session, null)
})
