// Only encrypted Skylight sessions go on disk. A per-install random key lives
// in the user's login Keychain. There is no environment or plaintext fallback.
import child from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

const magic = Buffer.from('SKYDOT1\0')
const headerSize = magic.length + 16 + 12  // format, random item ID, GCM nonce
const tagSize = 16
const maxBytes = 128 * 1024
const account = 'skylight-dot'
const failure = 'Could not access the private Skylight session. Check your login Keychain and session file permissions.'
const check = valid => { if (!valid) throw new Error(failure) }
const stat = path => fs.lstatSync(path, { throwIfNoEntry: false, bigint: true })

function security(args, input) {
  const result = child.spawnSync('/usr/bin/security', args, {
    input, stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin' },
    encoding: 'utf8', timeout: 30000, maxBuffer: 8192, shell: false,
  })
  check(!result.error && result.status === 0)
  return result.stdout?.trim() ?? ''
}

function loginKeychainPath() {
  // With a domain flag, some macOS versions return status 1 and no path.
  // Ask for this user's login Keychain directly. Never substitute a default store.
  const output = security(['login-keychain'])
  const path = output.startsWith('"') && output.endsWith('"') ? output.slice(1, -1) : output
  // The interactive command's only variable text besides hex is this quoted path.
  check(isAbsolute(path) && !/["\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(path))
  return path
}

// Check availability before sign-in. This looks up a path only, not any keys.
export function checkLoginKeychain() { loginKeychainPath() }

function keychain(id) {
  const name = 'local.skylight-dot.session.v1.' + id.toString('hex')
  const match = ['-a', account, '-s', name]
  const path = loginKeychainPath()
  const read = () => {
    const hex = security(['find-generic-password', ...match, '-w', path])
    check(/^[0-9a-f]{64}$/.test(hex))
    return Buffer.from(hex, 'hex')
  }
  return {
    read,
    add(key) {
      // Do not use -U (overwrite) or -A (unrestricted access). The secret goes
      // over a private pipe, never on the command line. Verify interactive writes.
      security(['-i'], 'add-generic-password ' + match.join(' ') + ' -w ' + key.toString('hex') + ' "' + path + '"\n')
      const stored = read()
      try { check(timingSafeEqual(key, stored)) } finally { stored.fill(0) }
    },
    remove() { security(['delete-generic-password', ...match, path]) },
  }
}

function validate(data) {
  const { frameId, tokens } = data
  const { accessToken, refreshToken, expiresAt } = tokens
  check(typeof frameId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(frameId))
  for (const token of [accessToken, refreshToken]) {
    check(typeof token === 'string' && token.length <= 32768 && /^[\x21-\x7e]+$/.test(token))
  }
  check(Number.isFinite(expiresAt) && expiresAt >= 0)
  return { frameId, tokens: { accessToken, refreshToken, expiresAt } }
}

function seal(data, id, key) {
  const iv = randomBytes(12)
  const header = Buffer.concat([magic, id, iv])
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(header)
  const plain = Buffer.from(JSON.stringify(data))
  try {
    const bytes = Buffer.concat([header, cipher.update(plain), cipher.final(), cipher.getAuthTag()])
    check(bytes.length <= maxBytes)
    return bytes
  } finally { plain.fill(0) }
}

function open(bytes, key) {
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(headerSize - 12, headerSize))
  decipher.setAAD(bytes.subarray(0, headerSize))
  decipher.setAuthTag(bytes.subarray(-tagSize))
  const first = decipher.update(bytes.subarray(headerSize, -tagSize))
  let plain
  try {
    plain = Buffer.concat([first, decipher.final()])
    return validate(JSON.parse(plain.toString()))
  } finally { first.fill(0); plain?.fill(0) }
}

function unchanged(path, old) {
  const now = stat(path)
  check(now?.ino === old?.ino && now?.dev === old?.dev && now?.ctimeNs === old?.ctimeNs)
}

function update(dir, action, value) {
  let key, temp, created
  try {
    const data = action === 'save' ? validate(value) : null
    check(isAbsolute(dir))
    dir = resolve(dir)
    const folder = stat(dir)
    if (!folder && !data) return null
    // On macOS /tmp and /var themselves point into /private.
    const physical = process.platform === 'darwin' ? dir.replace(/^\/(tmp|var)(?=\/|$)/, '/private/$1') : dir
    const uid = BigInt(process.geteuid())
    check(folder?.isDirectory() && folder.uid === uid && (folder.mode & 0o7777n) === 0o700n)
    check(fs.realpathSync.native(dir) === physical)
    const file = join(dir, 'session.enc')
    const old = stat(file)
    let id, item
    if (old) {
      check(old.isFile() && old.nlink === 1n && old.uid === uid && (old.mode & 0o7777n) === 0o600n)
      check(old.size > headerSize + tagSize && old.size <= maxBytes)
      const bytes = fs.readFileSync(file, { flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW })
      check(bytes.subarray(0, magic.length).equals(magic))
      id = bytes.subarray(magic.length, magic.length + 16)
      item = keychain(id)
      key = item.read()
      // Authenticate the file before replacing data or deleting its Keychain item.
      const previous = open(bytes, key)
      unchanged(file, old)
      if (action === 'load') return previous
      if (action === 'remove') {
        item.remove()
        unchanged(file, old)
        fs.unlinkSync(file)
        return true
      }
    } else {
      if (!data) return null
      id = randomBytes(16)
      item = keychain(id)
      key = randomBytes(32)
    }
    const bytes = seal(data, id, key)
    const pending = join(dir, '.session-' + randomBytes(16).toString('hex'))
    const fd = fs.openSync(pending, 'wx', 0o600)
    temp = pending
    try {
      fs.writeFileSync(fd, bytes)
      fs.fsyncSync(fd)
    } finally { fs.closeSync(fd) }
    if (!old) {
      item.add(key)
      created = item
    }
    unchanged(file, old)
    fs.renameSync(temp, file)
    temp = created = null
    return true
  } catch {
    // Child output and parsing errors can include sensitive data.
    if (created) { try { created.remove() } catch {} }
    if (temp) { try { fs.unlinkSync(temp) } catch {} }
    throw new Error(failure)
  } finally { key?.fill(0) }
}

export const loadSession = dir => update(dir, 'load')
export const saveSession = (dir, session) => update(dir, 'save', session)
export const removeSession = dir => Boolean(update(dir, 'remove'))
