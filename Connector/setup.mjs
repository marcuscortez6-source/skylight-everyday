import fs from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { login, VerificationCodeRequiredError, InvalidVerificationCodeError } from 'skylight-mcp/auth'
import { withFileLock } from '@chrischall/mcp-utils/session'
import { listFrames } from './server.mjs'
import * as vault from './vault.mjs'
import * as registry from './register.mjs'
import * as runtime from './runtime.mjs'
import { edition } from './edition.mjs'

const origin = 'https://app.ourskylight.com'
const defaultDir = join(homedir(), '.local', 'share', edition.id.replaceAll('_', '-'))
const stat = path => fs.lstatSync(path, { throwIfNoEntry: false })
const quote = path => "'" + path.replaceAll("'", "'\\''") + "'"
const stop = () => { throw new Error('Setup stopped') }
const yes = answer => /^(?:y|yes)$/i.test(answer.trim())
const clean = name => String(name).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, 120)

// Suppress readline output by default, including during network requests. Only
// the number and yes/no prompts echo. The password never enters shell history.
export function terminal(input = process.stdin, output = process.stdout) {
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== 'function') stop()
  const controller = new AbortController()
  const { signal } = controller
  let echo = false
  const sink = new Writable({ write(data, encoding, done) {
    if (echo) output.write(data)
    done()
  } })
  const rl = createInterface({ input, output: sink, terminal: true, historySize: 0 })
  rl.once('SIGINT', () => controller.abort())
  rl.once('close', () => controller.abort())
  return {
    signal,
    say: text => output.write(text + '\n'),
    async ask(label, hidden = false) {
      signal.throwIfAborted()
      if (!input.isRaw) stop()
      echo = !hidden
      if (hidden) output.write(label)
      try { return await rl.question(hidden ? '' : label, { signal }) }
      finally { echo = false; if (hidden) output.write('\n') }
    },
    close() { rl.close() },
  }
}

async function signIn({ ask, say, signal, credentials }, send) {
  const transport = (url, init = {}) => {
    const target = new URL(url)
    if (target.origin !== origin || target.username || target.password || target.hash) stop()
    return send(target.href, { ...init, redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) })
  }
  let email, password
  if (credentials) {
    const pair = await credentials()
    if (!pair) return null
    email = pair.email.trim()
    password = pair.password
    pair.password = ''
  } else {
    email = (await ask('Skylight email (hidden)  ', true)).trim()
    if (!email) return null
    password = await ask('Skylight password (hidden)  ', true)
  }
  if (!email || !password) return null
  let result
  try {
    result = await login({ authBaseUrl: origin, email, password }, transport)
  } catch (err) {
    password = ''
    if (!(err instanceof VerificationCodeRequiredError)) throw err
    say('Check your email for a six-digit code from Skylight.')
    for (let attempt = 1; attempt <= 3; attempt++) {
      const code = (await ask('Skylight code (hidden)  ', true, { step: 'code', retry: attempt > 1 })).trim()
      if (!code) return null
      try { result = await err.challenge.submit(code); break }
      catch (error) {
        if (!(error instanceof InvalidVerificationCodeError) || attempt === 3) throw error
        say('That code didn’t work. Check the latest email and try again.')
      }
    }
  } finally { password = '' }
  const { accessToken, refreshToken, expiresInMs } = result
  if (!accessToken || !refreshToken || !Number.isFinite(expiresInMs) || expiresInMs <= 0) stop()
  return { accessToken, refreshToken, expiresAt: Date.now() + expiresInMs }
}

function privateDir(dir, create = false) {
  if (!isAbsolute(dir) || resolve(dir) !== dir || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(dir)) stop()
  let root = dir
  while (!stat(root)) root = dirname(root)
  const physical = process.platform === 'darwin' ? root.replace(/^\/(tmp|var)(?=\/|$)/, '/private/$1') : root
  if (fs.realpathSync.native(root) !== physical) stop()
  if (root !== dir) {
    if (!create) return
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  }
  const folder = stat(dir)
  if (!folder.isDirectory() || folder.uid !== process.geteuid() || (folder.mode & 0o7777) !== 0o700) stop()
}

async function locked(dir, signal, operation) {
  privateDir(dir, true)
  const file = join(dir, 'tokens.json.lock')
  const existing = stat(file)
  if (existing && !existing.isFile()) stop()
  return withFileLock(file, () => {
    // The library can fall back to running without a lock on an unwritable
    // filesystem. Require ownership before editing a live installation.
    if (!stat(file)?.isFile() || !fs.readFileSync(file, 'utf8').startsWith(process.pid + ':')) stop()
    signal.throwIfAborted()
    return operation()
  }, { staleMs: 300000, signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) })
}

export async function runSetup(io, {
  dir = defaultDir, configPath, send = globalThis.fetch, frames = listFrames,
  storage = vault, program = runtime, settings = registry,
} = {}) {
  const { ask, say, signal } = io
  let failure = 'Check that your ' + edition.title + ' folder is private and writable, then run setup again.'
  try {
    say(edition.title + '\n')
    privateDir(dir)
    const serverPath = program.serverPath(dir)
    const entry = { serverPath, configPath }
    if (stat(join(dir, 'session.enc')) || stat(serverPath)) {
      say('1. Sign in again or choose another household\n2. Disconnect ' + edition.title + ' on this Mac')
      const action = (await ask('Choose 1 or 2, or press Return to exit  ', false, { step: 'manage' })).trim()
      if (action === '2') {
        say('This removes the local connection, saved session and connector. Your household data stays in Skylight. It won’t revoke the session on Skylight’s servers.')
        if (!yes(await ask('Disconnect this Mac? [y/N]  ', false, { step: 'disconnect' }))) return 'cancelled'
        failure = 'Couldn’t disconnect. Check your Codex settings and unlock your login Keychain, then try again.'
        await locked(dir, signal, () => {
          storage.loadSession(dir)
          const { changed } = settings.unregister(entry)
          try { storage.removeSession(dir) }
          catch (err) {
            if (changed) settings.register(entry)
            throw err
          }
          failure = 'Dot is disconnected. Run setup again to retry removing the local program.'
          program.removeRuntime(dir)
        })
        say('Disconnected. Quit and reopen Dot to finish.')
        return 'disconnected'
      }
      if (action !== '1') return 'cancelled'
    }
    say('This independent connector uses skylight-mcp. Skylight grants full account access.\n' + edition.access)
    say('Data Dot reads can appear in chat. Other household members can see changes.')
    say('\nSign in to Skylight here. Never paste it into chat. This sends it directly to app.ourskylight.com and never saves your password.')
    say('This Mac encrypts the session with a key in your login Keychain. You may need to unlock it. Other software running as you may be able to use the session.')
    if (!yes(await ask('\nSign in and show your households? [y/N]  ', false, { step: 'intro' }))) return 'cancelled'
    failure = 'macOS couldn’t locate your login Keychain. Check that it appears in Keychain Access, then run setup again. No sign-in details were sent.'
    storage.checkLoginKeychain?.()
    failure = 'Couldn’t sign in. Check your connection and Skylight credentials, then run setup again.'
    const tokens = await signIn(io, send)
    if (!tokens) return 'cancelled'
    signal.throwIfAborted()
    failure = 'Couldn’t find a household. Check your Skylight access and accept any outstanding household invitation first.'
    const choices = await frames({ tokens })
    if (!choices.length || choices.some(f => !/^[A-Za-z0-9_-]{1,100}$/.test(f.id))) stop()
    say('\nWhich household should Dot use?')
    const names = choices.map(f => clean(f.name) || 'Skylight')
    const labels = names.map((name, i) => names.indexOf(name) === names.lastIndexOf(name) ? name : name + ' (' + choices[i].id + ')')
    labels.forEach((name, index) => say('  ' + (index + 1) + '. ' + name))
    let pick
    while (true) {
      const input = (await ask('Household number, or Return to exit  ', false, { step: 'household', labels })).trim()
      if (!input) return 'cancelled'
      pick = Number(input) - 1
      if (/^[1-9]\d*$/.test(input) && pick < choices.length) break
      say('Enter one of the numbers above.')
    }
    const frameId = choices[pick].id
    say('\nConnect Dot to “' + labels[pick] + '” on this Mac?')
    say('Setup will install a local MCP server and register this command in Codex settings.')
    say(quote(process.execPath) + ' ' + quote(serverPath))
    say('No lists or chores will be added during setup.')
    if (!yes(await ask('Install and connect? [y/N]  ', false, { step: 'install', household: labels[pick] }))) return 'cancelled'
    failure = 'Couldn’t open the session. Unlock your login Keychain and check the ' + edition.title + ' folder permissions.'
    await locked(dir, signal, () => {
      const previous = storage.loadSession(dir)
      const hadProgram = Boolean(stat(serverPath))
      let installed = false, saved = false
      try {
        if (tokens.expiresAt <= Date.now()) { failure = 'Your sign-in expired. Run setup again.'; stop() }
        failure = 'Couldn’t install the connector. Check the extracted folder and available disk space.'
        const path = program.installRuntime(dir)
        installed = true
        if (path !== serverPath) stop()
        failure = 'Skylight accepted your sign-in, but this Mac couldn’t save the encrypted session. Check login Keychain access and available disk space, then try again.'
        storage.saveSession(dir, { frameId, tokens })
        saved = true
        failure = 'Couldn’t register Skylight. Check for an existing ' + edition.id + ' entry or edited settings in Codex.'
        settings.register(entry)
      } catch (err) {
        try {
          if (saved) {
            if (previous) storage.saveSession(dir, previous)
            else storage.removeSession(dir)
          }
          if (installed && !hadProgram) program.removeRuntime(dir)
        } catch { failure = 'Setup stopped during cleanup. Run setup again and choose Disconnect.' }
        throw err
      }
    })
    say('\nConnected to “' + labels[pick] + '”. Quit and reopen Dot, then start a new chat.', { household: labels[pick] })
    say('Try “Use ' + edition.title + ' to show me our lists.” To switch households or disconnect, run setup again.')
    return 'connected'
  } catch {
    if (signal.aborted) return 'cancelled'
    // Never print auth errors, Keychain output, raw responses or stacks.
    say(failure)
    return 'failed'
  }
}

export async function runTerminal() {
  const io = terminal()
  try {
    const result = await runSetup(io)
    if (result === 'cancelled') io.say('\nSetup cancelled.')
    return result
  } finally { io.close() }
}
