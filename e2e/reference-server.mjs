// Отдельный сервер закреплённого коммита: регрессия не зависит от вручную оставленного worktree/порта.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { execFileSync, spawn } from 'node:child_process'

export async function referenceServer(ref) {
  const root = path.resolve(import.meta.dirname, '..')
  const commit = execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], { cwd: root, encoding: 'utf8' }).trim()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studiox-reference-'))
  let child = null
  const close = async () => {
    if (child && child.exitCode === null) {
      const gone = new Promise(resolve => child.once('exit', resolve))
      child.kill('SIGTERM')
      await Promise.race([gone, new Promise(resolve => setTimeout(resolve, 2000))])
      if (child.exitCode === null) { child.kill('SIGKILL'); await gone }
    }
    fs.rmSync(dir, { recursive: true, force: true })
  }
  try {
    const archive = execFileSync('git', ['archive', commit, 'src', 'scripts', 'public', 'index.html', 'package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'vite.config.ts'], { cwd: root, maxBuffer: 256 * 1024 * 1024 })
    execFileSync('tar', ['-x', '-C', dir], { input: archive })
    // Своя физическая папка node_modules даёт отдельный .vite, зависимости читаются из основного проекта.
    const modules = path.join(dir, 'node_modules')
    fs.mkdirSync(modules)
    for (const name of fs.readdirSync(path.join(root, 'node_modules'))) {
      if (name.startsWith('.vite')) continue
      fs.symlinkSync(path.join(root, 'node_modules', name), path.join(modules, name))
    }
    const socket = net.createServer()
    await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve))
    const port = socket.address().port
    await new Promise(resolve => socket.close(resolve))
    const url = `http://127.0.0.1:${port}/`
    child = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] })
    let log = ''
    const append = data => { log = (log + data).slice(-12000) }
    child.stdout.on('data', append); child.stderr.on('data', append)
    const until = Date.now() + 30000
    while (Date.now() < until) {
      if (child.exitCode !== null) throw new Error(`Сервер эталона ${commit} завершился: ${log}`)
      try { if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return { url, close, commit } } catch {}
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    throw new Error(`Сервер эталона ${commit} не ответил: ${log}`)
  } catch (e) { await close(); throw e }
}
