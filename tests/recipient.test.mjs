import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

// Substitute a disposable terminal, Keychain and HTTP service before loading the connector.
async function doubles() {
  const { default: child } = await import('node:child_process')
  const { default: fs } = await import('node:fs')
  const { syncBuiltinESMExports } = await import('node:module')
  if (process.env.TEST_ACTION) {
    const { PassThrough } = await import('node:stream')
    const { default: readline } = await import('node:readline/promises')
    const input = new PassThrough()
    input.isTTY = true
    input.setRawMode = active => { input.isRaw = active }
    Object.defineProperty(process, 'stdin', { value: input })
    Object.defineProperty(process.stdout, 'isTTY', { value: true })
    const signIn = ['y', 'guest@example.invalid', 'secret-example', '099832', '2', 'y']
    const answers = { install: signIn, update: ['1', ...signIn], disconnect: ['2', 'y'] }[process.env.TEST_ACTION]
    const create = readline.createInterface
    readline.createInterface = (...args) => {
      const rl = create(...args)
      const ask = rl.question.bind(rl)
      rl.question = (...opts) => {
        if (!answers.length) throw new Error('Unexpected question')
        const reply = ask(...opts)
        queueMicrotask(() => input.write(answers.shift() + '\r'))
        return reply
      }
      return rl
    }
    process.on('exit', () => { if (answers.length) throw new Error('Setup ended early') })
  }
  for (const method of ['spawn', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    child[method] = () => { throw new Error('Unexpected native command') }
  }
  const key = process.env.HOME + '/mock-key'
  child.spawnSync = (command, args, opts) => {
    if (command !== '/usr/bin/security') throw new Error('Unexpected native command')
    switch (args[0]) {
      case 'login-keychain': return { status: 0, stdout: '"' + process.env.HOME + '/login.keychain-db"' }
      case '-i':
        fs.writeFileSync(key, opts.input.match(/-w ([a-f0-9]{64})/)[1], { mode: 0o600, flag: 'wx' })
        return { status: 0 }
      case 'find-generic-password': return { status: 0, stdout: fs.readFileSync(key, 'utf8') }
      case 'delete-generic-password': fs.unlinkSync(key); return { status: 0 }
      default: throw new Error('Unexpected Keychain operation')
    }
  }
  syncBuiltinESMExports()

  const redirect = location => new Response(null, { status: 302, headers: { location } })
  globalThis.fetch = async (url, init) => {
    const { origin, pathname } = new URL(url)
    if (origin !== 'https://app.ourskylight.com') throw new Error('Unexpected destination')
    const body = new URLSearchParams(init.body)
    switch (pathname) {
      case '/auth/session/new':
      case '/auth/mfa_challenge/new': return new Response('<input name="authenticity_token" value="fake" />')
      case '/auth/session':
        if (body.get('email') !== 'guest@example.invalid' || body.get('password') !== 'secret-example') break
        return redirect('/auth/mfa_challenge/new')
      case '/auth/mfa_challenge':
        if (body.get('code') !== '099832') break
        return redirect('/auth/session/success')
      case '/oauth/authorize': return redirect('https://ourskylight.com/welcome?code=fake')
      case '/oauth/token':
        return Response.json({ access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 3600 })
      case '/api/frames':
        if (init.method !== 'GET' || new Headers(init.headers).get('authorization') !== 'Bearer test-access') break
        return Response.json({ data: [
          { id: 'first', attributes: { name: 'Other' } }, { id: 'second', attributes: { name: 'Home' } },
        ] })
    }
    throw new Error('Unexpected request')
  }
}

test('a recipient can install, update, reopen the selected household and disconnect offline', t => {
  const home = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'Dot recipient ')))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const options = { cwd: home, timeout: 30000, encoding: 'utf8',
    env: { HOME: home, CFFIXED_USER_HOME: home, TMPDIR: home, PATH: '/usr/bin:/bin' } }
  const source = join(home, 'Skylight Everyday')
  fs.mkdirSync(source)
  for (const name of ['setup.mjs', 'Start here.txt', 'Connector']) {
    fs.cpSync(new URL('../' + name, import.meta.url), join(source, name), { recursive: true })
  }
  const setup = join(source, 'setup.mjs')
  assert.ok(fs.lstatSync(setup).isFile())

  const node = process.execPath
  fs.writeFileSync(join(home, 'offline.mjs'), 'await (' + doubles.toString() + ')()')
  // The launcher uses ordinary Node. Its --permission mode disables fsync,
  // which the real session and settings writers require.
  const flags = ['--import', './offline.mjs']
  const run = action => execFileSync(node, [...flags, setup, '--terminal'], {
    ...options, env: { ...options.env, TEST_ACTION: action },
  })
  const config = join(home, '.codex/config.toml')
  const original = '[mcp_servers.other]\ncommand = "unrelated"\n'
  fs.mkdirSync(join(home, '.codex'), { mode: 0o700 })
  fs.writeFileSync(config, original, { mode: 0o600 })
  const transcript = run('install')
  const settings = fs.readFileSync(config, 'utf8')
  const state = join(home, '.local/share/skylight-everyday')
  const session = join(state, 'session.enc')
  const server = join(state, 'app/server.mjs')
  assert.match(transcript, /Connected to “Home”/)
  assert.ok(settings.startsWith(original))
  assert.equal(settings.match(/^\[mcp_servers\.skylight_everyday\]$/gm)?.length, 1)
  assert.ok(settings.includes('args = ' + JSON.stringify([server])))
  assert.match(settings, /default_tools_approval_mode = "writes"/)
  assert.equal(fs.statSync(session).mode & 0o777, 0o600)
  const additional = '[features]\nkeep = true\n'
  fs.appendFileSync(config, additional)
  const before = fs.readFileSync(session)
  fs.appendFileSync(server, '\n// old installation\n')
  const update = run('update')
  assert.match(update, /Connected to “Home”/)
  assert.equal(fs.readFileSync(config, 'utf8'), settings + additional)
  assert.deepEqual(fs.readFileSync(server), fs.readFileSync(join(source, 'Connector/server.mjs')))
  assert.notDeepEqual(fs.readFileSync(session), before)
  assert.doesNotMatch(transcript + update + settings + before + fs.readFileSync(session, 'utf8'),
    /guest@example.invalid|secret-example|099832|test-access|test-refresh/)

  // Restart using the registered server with the original download moved aside.
  const moved = join(home, 'Moved download')
  fs.renameSync(source, moved)
  const input = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {},
      clientInfo: { name: 'recipient', version: '1' } } },
    { method: 'notifications/initialized', params: {} },
    { id: 2, method: 'tools/call', params: { name: 'skylight_healthcheck', arguments: {} } },
  ].map(message => JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n').join('')
  const command = JSON.parse(settings.slice(original.length).match(/^command = (.+)$/m)[1])
  assert.equal(command, fs.realpathSync.native(node))
  const lines = execFileSync(command, [...flags, server], { ...options, input }).trim().split('\n')
  const check = lines.map(line => JSON.parse(line)).find(reply => reply.id === 2)
  assert.deepEqual(JSON.parse(check.result.content[0].text), { ok: true, household: 'Home' })
  fs.renameSync(moved, source)
  run('disconnect')
  assert.equal(fs.readFileSync(config, 'utf8'), original + additional)
  for (const file of [session, server, join(home, 'mock-key')]) assert.equal(fs.existsSync(file), false)
})
