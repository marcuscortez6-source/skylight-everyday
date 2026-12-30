// Install only the program and locked runtime modules. This contains no household exports.
import fs from 'node:fs'
import { join, relative, resolve, isAbsolute } from 'node:path'
import { randomUUID } from 'node:crypto'
import { edition } from './edition.mjs'
const base = import.meta.dirname
const marker = '.' + edition.id.replaceAll('_', '-') + '-v1'
const managed = edition.title + ' runtime 1\n'
const stat = p => fs.lstatSync(p,{throwIfNoEntry:false})
const check = valid => { if (!valid) throw new Error('Check the Skylight program folder. Setup stopped to protect existing files.') }
const app = dir => join(dir,'app')
export const serverPath = dir => join(app(dir),'server.mjs')
function checkDir(dir) {
  const info = stat(dir)
  check(isAbsolute(dir) && fs.realpathSync.native(dir) === resolve(dir).replace(/^\/(tmp|var)(?=\/|$)/,process.platform === 'darwin'?'/private/$1':'/$1'))
  check(info?.isDirectory() && info.uid === process.geteuid() && (info.mode & 0o7777) === 0o700)
}
function ours(path) {
  if (!stat(path)) return false
  checkDir(path)
  check(stat(join(path,marker))?.isFile() && fs.readFileSync(join(path,marker),'utf8')===managed)
  return true
}
export function installRuntime(dir) {
  checkDir(dir)
  const existing=ours(app(dir))
  const tmp=fs.mkdtempSync(join(dir,'.install-'))
  const old=join(dir,'.old-'+randomUUID())
  try {
    const copy = (name) => {
      const src=join(base,name)
      check(!relative(base,src).startsWith('..') && stat(src)?.isFile())
      fs.copyFileSync(src,join(tmp,name),fs.constants.COPYFILE_EXCL)
      fs.chmodSync(join(tmp,name),0o600)
    }
    for (const file of ['server.mjs','vault.mjs','edition.mjs', ...edition.files, 'package.json','package-lock.json']) copy(file)
    const lock=JSON.parse(fs.readFileSync(join(tmp,'package-lock.json'),'utf8'))
    for (const [folder,dep] of Object.entries(lock.packages)) {
      if (!folder) continue
      check(/^node_modules\/(?:@[\w.-]+\/)?[\w.-]+$/.test(folder) && !folder.includes('..'))
      const from=join(base,folder)
      check(stat(from)?.isDirectory() && fs.realpathSync.native(from)===from)
      check(JSON.parse(fs.readFileSync(join(from,'package.json'),'utf8')).version === dep.version)
      fs.cpSync(from,join(tmp,folder),{recursive:true,filter:s=>{
        const f=stat(s)
        check(f?.isDirectory() || f?.isFile())
        return !relative(from,s).split('/').some(part=>part.startsWith('.'))
      }})
    }
    fs.writeFileSync(join(tmp,marker),managed,{mode:0o600,flag:'wx'})
    if (existing) fs.renameSync(app(dir),old)
    try { fs.renameSync(tmp,app(dir)) }
    catch(err) { if(existing)fs.renameSync(old,app(dir)); throw err }
    if (existing && ours(old)) fs.rmSync(old,{recursive:true})
    return serverPath(dir)
  } finally {
    if(stat(tmp)) fs.rmSync(tmp,{recursive:true})
  }
}
export function removeRuntime(dir) {
  checkDir(dir)
  if(!ours(app(dir))) return
  fs.rmSync(app(dir),{recursive:true})
  const recent=join(dir,'recent.json')
  if(stat(recent)?.isFile()) fs.unlinkSync(recent)
}
