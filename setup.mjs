// Run with Node.js. The default interface is a private, native Mac window.
import { accessSync, constants } from 'node:fs'

async function main() {
  const flags = process.argv.slice(2)
  if (flags.length > 1 || (flags.length && flags[0] !== '--terminal')) {
    throw new Error('Usage: node setup.mjs [--terminal]')
  }
  if (process.platform !== 'darwin') throw new Error('Skylight Everyday requires macOS and a login Keychain.')
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Install Node.js 22 or later from nodejs.org.')
  if (process.geteuid() === 0) throw new Error('Open setup under your own Mac account without administrator privileges.')
  const cli = flags[0] === '--terminal'
  if (cli && (!process.stdin.isTTY || !process.stdout.isTTY)) {
    throw new Error('Open an interactive Terminal for --terminal, or run without it for the Mac setup window.')
  }
  process.umask(0o077)
  let core, popup
  try {
    accessSync('/usr/bin/security', constants.X_OK)
    core = await import('./Connector/setup.mjs')
    if (!cli) {
      accessSync('/usr/bin/osascript', constants.X_OK)
      accessSync(new URL('./Connector/dialog.js', import.meta.url), constants.R_OK)
      popup = await import('./Connector/mac.mjs')
    }
  } catch {
    throw new Error('Setup could not load. Check that the complete Connector folder is beside setup.mjs on your Mac.')
  }

  try {
    if (cli) return await core.runTerminal()
    return await popup.runMacSetup()
  } catch {
    throw new Error('Setup could not finish. Check your Mac’s permissions and the setup guide before trying again.')
  }
}

try {
  if (await main() === 'failed') process.exitCode = 2
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
