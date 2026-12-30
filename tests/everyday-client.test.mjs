import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { installRuntime } from '../Connector/runtime.mjs'
import { register, unregister } from '../Connector/register.mjs'

// Loaded only in the installed server's disposable process. No real Keychain or HTTP.
async function offline() {
  const { default: child } = await import('node:child_process')
  const { appendFileSync } = await import('node:fs')
  const { pathToFileURL } = await import('node:url')
  let key
  child.spawnSync = (_, args, opts) => {
    if (args[0] === 'login-keychain') return { status: 0, stdout: process.env.HOME + '/mock-login.keychain-db' }
    if (args[0] === '-i') {
      key = opts.input.match(/-w ([a-f0-9]{64})/)[1]
      return { status: 0 }
    }
    if (args[0] === 'find-generic-password') return { status: 0, stdout: key }
    throw new Error('Unexpected native command')
  }
  const items = []
  const task = (id, summary, fields) => ({
    id, attributes: { summary, start: '2027-01-03', routine: false, recurring: false,
      up_for_grabs: false, status: 'pending', ...fields },
    relationships: { category: { data: { id: 'A' } } },
  })
  const chores = ['2027-01-03', '2027-01-04'].map(instance_date =>
    task('C', 'Dishes', { recurring: true, recurrence_set: ['RRULE:FREQ=DAILY'], instance_date }))
  const dentist = task('D', 'Dentist')
  chores.push(dentist)
  globalThis.fetch = async (url, init) => {
    const { origin, pathname, searchParams } = new URL(url)
    if (origin !== 'https://app.ourskylight.com' || !pathname.startsWith('/api/frames/home/') ||
        new Headers(init.headers).get('authorization') !== 'Bearer fake-access') throw new Error('Unexpected endpoint')
    const path = pathname.slice('/api/frames/home/'.length)
    const reply = data => Response.json({ data })
    const body = init.body ? JSON.parse(init.body) : null
    if (init.method !== 'GET') appendFileSync('writes.jsonl', JSON.stringify([init.method, path, body]) + '\n')
    switch (init.method + ' ' + path) {
      case 'GET lists': return reply([{ id: 'L', attributes: { kind: 'shopping', label: 'Grocery List' } }])
      case 'GET lists/L/list_items': return reply(items)
      case 'POST lists/L/list_items':
        items.push({ id: 'I', attributes: { ...body, status: 'pending' } })
        return reply(items[0])
      case 'PATCH lists/L/list_items/I':
        Object.assign(items[0].attributes, body)
        return reply(items[0])
      case 'GET categories': return reply([{ id: 'A', attributes: { name: 'Alex', linked_to_profile: true } }])
      case 'GET chores/search': return reply(chores.filter(row => row.attributes.summary === searchParams.get('search_query')))
      case 'GET chores':
        return reply(chores.filter(({ attributes }) => {
          const day = attributes.instance_date || attributes.start
          return day >= searchParams.get('after') && day <= searchParams.get('before')
        }))
      case 'PUT chores/C/completions':
        chores.find(row => row.attributes.instance_date === body.instance_date).attributes.status = body.status
        return new Response(null, { status: 204 })
      case 'PUT chores/D':
        dentist.attributes.start = body.start
        return reply(dentist)
      default: throw new Error('Unexpected request')
    }
  }
  const dir = process.env.HOME + '/.local/share/skylight-everyday'
  const { saveSession } = await import(pathToFileURL(dir + '/app/vault.mjs'))
  saveSession(dir, { frameId: 'home', tokens: { accessToken: 'fake-access', refreshToken: 'fake-refresh',
    expiresAt: Date.now() + 3600000 } })
}

test('everyday connector registers beside an existing MCP and verifies groceries, one completion and a move', async t => {
  const home = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'Dot everyday ')))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const dir = join(home, '.local/share/skylight-everyday')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const serverPath = installRuntime(dir)
  const configPath = join(home, 'config.toml')
  const original = '[mcp_servers.skylight]\ncommand = "existing"\n'
  fs.writeFileSync(configPath, original)
  register({ configPath, serverPath })
  const config = fs.readFileSync(configPath, 'utf8')
  assert.ok(config.startsWith(original) && config.includes('[mcp_servers.skylight_everyday]'))
  assert.ok(config.includes('args = ' + JSON.stringify([serverPath])))
  assert.match(config, /default_tools_approval_mode = "writes"/)
  assert.doesNotMatch(config, /skylight_dot/)

  const preload = 'data:text/javascript,' + encodeURIComponent('await (' + offline.toString() + ')()')
  const child = spawn(process.execPath, ['--import', preload, serverPath], {
    cwd: home, env: { HOME: home, TMPDIR: home, CFFIXED_USER_HOME: home, PATH: '/usr/bin:/bin' }, timeout: 30000,
  })
  t.after(() => { if (child.exitCode === null) child.kill() })
  const closed = once(child, 'close')
  let errors = ''
  child.stderr.on('data', chunk => { errors += chunk })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let id = 0
  async function rpc(method, params) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n')
    const { done, value } = await lines.next()
    assert.equal(done, false, errors)
    assert.doesNotMatch(value, /fake-access|fake-refresh/)
    const reply = JSON.parse(value)
    assert.equal(reply.id, id)
    assert.ok(reply.result && !reply.result.isError, value)
    return reply.result
  }
  async function call(name, args) {
    const result = await rpc('tools/call', { name: 'skylight_' + name, arguments: args })
    return JSON.parse(result.content[0].text)
  }

  const init = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {},
    clientInfo: { name: 'offline', version: '1' } })
  assert.equal(init.serverInfo.name, 'skylight-everyday')
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
  const { tools } = await rpc('tools/list', {})
  assert.deepEqual(tools.filter(tool => tool.annotations.readOnlyHint).map(tool => tool.name).sort(),
    ['skylight_get_list_items', 'skylight_healthcheck', 'skylight_list_categories',
      'skylight_list_chores', 'skylight_list_lists', 'skylight_search_chores'])
  assert.deepEqual(tools.filter(tool => !tool.annotations.readOnlyHint).map(tool => tool.name).sort(),
    ['skylight_finish_chore', 'skylight_reschedule_chore', 'skylight_set_list_item'])
  const getItems = () => call('get_list_items', { listId: 'L' })
  for (const checked of [false, true]) {
    await call('set_list_item', { listId: 'L', label: 'Milk', checked })
    assert.deepEqual(await getItems(), [{ id: 'I', label: 'Milk', status: checked ? 'completed' : 'pending' }])
  }
  const date = '2027-01-03', new_date = '2027-01-04'
  await call('finish_chore', { id: 'C', summary: 'Dishes', date, assignee: 'A' })
  await call('reschedule_chore', { id: 'D', summary: 'Dentist', date, assignee: 'A', new_date })
  const rows = await call('list_chores', { after: date, before: new_date })
  assert.deepEqual(rows.map(r => [r.id, r.instance_date || r.start, r.status]), [
    ['C', date, 'complete'], ['C', new_date, 'pending'], ['D', new_date, 'pending'],
  ])
  child.stdin.end()
  assert.deepEqual(await closed, [0, null], errors)
  const writes = fs.readFileSync(join(home, 'writes.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(writes, [
    ['POST', 'lists/L/list_items', { label: 'Milk' }],
    ['PATCH', 'lists/L/list_items/I', { status: 'completed' }],
    ['PUT', 'chores/C/completions', { status: 'complete', instance_date: date }],
    ['PUT', 'chores/D', { start: new_date, apply_to: 'this' }],
  ])
  unregister({ configPath, serverPath })
  assert.equal(fs.readFileSync(configPath, 'utf8'), original)
})
