// Native AppKit views are short-lived. The installer never prints a form answer.
// No web listener, shell interpolation, clipboard, URL callback or temporary files.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { runSetup } from './setup.mjs'

const script = fileURLToPath(new URL('./dialog.js', import.meta.url))

export function nativeDialog(model) {
  if (model.step === 'intro') {
    model = { ...model, card: fileURLToPath(new URL('../Merry Christmas, Marcus.png', import.meta.url)) }
  }
  const res = spawnSync('/usr/bin/osascript', ['-l', 'JavaScript', script], {
    shell: false, timeout: 15 * 60 * 1000, maxBuffer: 65536,
    env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME, LANG: 'en_US.UTF-8' },
    input: JSON.stringify(model), stdio: ['pipe', 'pipe', 'ignore'],
  })
  try {
    if (res.error || res.status !== 0) throw new Error()
    return JSON.parse(res.stdout.toString('utf8'))
  } catch {
    throw new Error('Could not open the Mac setup window.')
  } finally { res.stdout?.fill(0) }
}

export async function runMacSetup(dialog = nativeDialog, options = {}) {
  let last, household, broken = false
  function show(model) {
    try { return dialog(model) }
    catch { broken = true; throw new Error('Setup window closed.') }
  }
  const io = {
    signal: new AbortController().signal,
    // Keep text intended for the terminal out of the parent process’s output.
    say(line, details) {
      last = line
      if (details?.household) household = details.household
    },
    credentials() {
      const pair = show({ step: 'credentials' })
      if (pair === null) return null
      if (typeof pair?.email !== 'string' || typeof pair.password !== 'string') throw new Error()
      return pair
    },
    ask(_label, _hidden, model) {
      if (!model) throw new Error()
      const answer = show(model)
      if (answer === null) return ''
      switch (model.step) {
        case 'intro': case 'install': case 'disconnect': return answer === true ? 'y' : ''
        case 'manage': return ['1', '2'].includes(answer) ? answer : ''
        case 'code': return typeof answer === 'string' && /^\d{6}$/.test(answer) ? answer : ''
        case 'household':
          return model.labels.some((_, i) => String(i + 1) === answer) ? answer : ''
        default: throw new Error()
      }
    }
  }

  const result = await runSetup(io, options)
  if (broken) throw new Error('Setup window unavailable.')
  if (result === 'connected') show({ step: result, household })
  if (result === 'disconnected') show({ step: result })
  // runSetup reports only a fixed message on failure, never an upstream exception.
  if (result === 'failed') show({ step: result, message: last })
  return result
}
