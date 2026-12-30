// Manage only the block we own. Everything outside it stays byte-for-byte intact.
import fs from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { edition } from './edition.mjs'

const begin = '# >>> ' + edition.title + ' v1 '
const end = '# <<< ' + edition.title
const tableName = 'mcp_servers.' + edition.id
const owns = key => key === tableName || key.startsWith(tableName + '.')
const noEdit = 'Codex settings contain an existing ' + edition.title + ' entry or an ambiguous edit. No settings changed.'
const unsafe = 'Use a private, writable Codex settings folder and a regular config.toml file without symlinks.'
const check = (ok, reason = noEdit) => { if (!ok) throw new Error(reason) }
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false, bigint: true })

function pathString(path) {
  check(typeof path === 'string' && isAbsolute(path) && path.isWellFormed() && !/[\x00-\x1f\x7f]/.test(path),
    edition.title + ' needs absolute paths for Node, the server and the Codex settings.')
  return JSON.stringify(path)
}

function block(node, server, eol, separator) {
  const body = [
    '[' + tableName + ']',
    'command = ' + pathString(node),
    'args = [' + pathString(server) + ']',
    'default_tools_approval_mode = "writes"',
    end, ''
  ].join(eol)
  const digest = createHash('sha256').update(separator + body).digest('hex')
  return separator + begin + (separator ? '1 ' : '0 ') + digest + eol + body
}

// Recognize table and assignment keys only. Skip comments, strings and nested
// arrays in values so an example in developer instructions isn't a real server.
function inspect(text, followsBlock = false) {
  let quote = '', heading = '', value = false, table = '', first = true
  const stack = []
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n'
    if (quote) {
      if (c === '\\' && quote[0] === '"') {
        if (!value) heading += c + text[i + 1]
        i++
      } else if (text.startsWith(quote, i)) {
        if (!value) heading += quote
        i += quote.length - 1
        if (quote.length === 3) {
          for (let j = 0; j < 2 && text[i + 1] === c; j++) i++
        }
        quote = ''
      } else {
        check(c !== '\n' || quote.length === 3)
        if (!value) heading += c
      }
    } else if (c === '#') {
      const next = text.indexOf('\n', i)
      i = (next < 0 ? text.length : next) - 1
    } else if (c === '"' || c === "'") {
      quote = text.startsWith(c.repeat(3), i) ? c.repeat(3) : c
      if (!value) heading += quote
      i += quote.length - 1
    } else if (c === '=' && !value) {
      value = true
    } else if (c === '\n' && !stack.length) {
      if (!heading.trim() && !value) { heading = ''; continue }
      check(!followsBlock || !first || !value)
      first = false
      // Decode escaped ASCII in quoted TOML keys and err on the side of
      // refusing an edit when two spellings may point to the same table.
      const name = heading.replace(/\\(?:x([\da-f]{2})|u([\da-f]{4})|U([\da-f]{8}))/gi,
        (_, byte, short, long) => String.fromCharCode(parseInt(byte ?? short ?? long, 16)))
        .replace(/[\s'"]/g, '').toLowerCase()
      if (value) {
        const key = table ? table + '.' + name : name
        check(key !== 'mcp_servers' && !owns(key))
      } else {
        check(name.startsWith('[') && name.endsWith(']') && name !== '[[mcp_servers]]')
        table = name.replace(/^\[+|\]+$/g, '')
        check(!owns(table))
      }
      heading = ''
      value = false
    } else {
      if (c === '[' || c === '{') stack.push(c)
      if (c === ']' || c === '}') check(stack.pop() === (c === ']' ? '[' : '{'))
      if (!value) heading += c
    }
  }
  check(!quote && !stack.length)
}

function edit(src, server, node) {
  const at = src.indexOf(begin)
  if (at < 0) {
    check(!src.includes(end))
    if (!node) return src
    inspect(src)
    const eol = src.includes('\r\n') ? '\r\n' : '\n'
    return src + block(node, server, eol, src && !src.endsWith('\n') ? eol : '')
  }
  check(at === src.lastIndexOf(begin) && src.indexOf(end) > at && src.indexOf(end) === src.lastIndexOf(end))
  const head = src.slice(at + begin.length).match(/^([01]) [a-f0-9]{64}(\r?\n)/)
  check(head && (!at || src[at - 1] === '\n'))
  const eol = head[2], sep = head[1] === '1' ? eol : ''
  const start = at - sep.length
  const command = src.slice(at).split(eol, 3)[2]
  let previous
  try { previous = JSON.parse(command.slice('command = '.length)) } catch { throw new Error(noEdit) }
  const old = block(previous, server, eol, sep)
  check(start >= 0 && src.startsWith(old, start))
  const before = src.slice(0, start), after = src.slice(start + old.length)
  inspect(before)
  inspect(after, true)
  return before + (node ? block(node, server, eol, sep) : after ? sep : '') + after
}

function update(serverPath, nodePath, configPath) {
  pathString(serverPath)
  if (nodePath !== null) pathString(nodePath)
  configPath ??= join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml')
  pathString(configPath)
  const file = resolve(configPath)
  const dir = dirname(file)
  const result = changed => ({ changed, configPath: file })
  // macOS itself maps /var and /tmp to /private, including os.tmpdir().
  const physical = path => process.platform === 'darwin' ? path.replace(/^\/(tmp|var)(?=\/|$)/, '/private/$1') : path
  let existing = dir
  while (!stat(existing)) existing = dirname(existing)
  check(fs.realpathSync.native(existing) === physical(existing), unsafe)
  if (existing !== dir) {
    if (!nodePath) return result(false)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  }
  const uid = BigInt(process.geteuid())
  const folder = stat(dir)
  check(folder.isDirectory() && folder.uid === uid && !(folder.mode & 0o022n), unsafe)
  const old = stat(file)
  if (old) check(old.isFile() && old.uid === uid && old.nlink === 1n && old.size <= 8_388_608n, unsafe)
  else if (!nodePath) return result(false)
  const lock = file + '.skylight-dot.lock'
  let fd, committed = false
  try { fd = fs.openSync(lock, 'wx', 0o600) }
  catch { throw new Error('Cannot lock Codex settings. Check the folder permissions or wait for another setup to finish.') }
  try {
    const src = old ? fs.readFileSync(file, { flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }) : Buffer.alloc(0)
    check(isUtf8(src) && !src.includes(0))
    const text = src.toString()
    const next = edit(text, serverPath, nodePath)
    if (next === text && (!nodePath || (old.mode & 0o777n) === 0o600n)) return result(false)
    fs.writeFileSync(fd, next, 'utf8')
    fs.fsyncSync(fd)
    const now = stat(file)
    check(now?.ino === old?.ino && now?.ctimeNs === old?.ctimeNs && now?.dev === old?.dev,
      'Codex settings changed during setup. Please try again.')
    fs.renameSync(lock, file)
    committed = true
    return result(true)
  } finally {
    fs.closeSync(fd)
    if (!committed && stat(lock)) fs.unlinkSync(lock)
  }
}

export function register({ serverPath, nodePath = process.execPath, configPath }) {
  pathString(nodePath)
  return update(serverPath, nodePath, configPath)
}

export function unregister({ serverPath, configPath }) {
  return update(serverPath, null, configPath)
}
