import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { builtinModules } from 'node:module'
import { build } from 'vite'
import electron from 'electron'

// 매 실행을 새 폴더에 둔다. 이전 프로필·소유자 기록을 읽거나 지우지 않는다.
const repo = process.cwd()
const base = path.join(repo, 'tests/.tmp/flows')
fs.mkdirSync(base, { recursive: true })
const run = fs.mkdtempSync(path.join(base, 'run-'))
await build({
  configFile: false,
  resolve: { alias: { '@shared': path.join(repo, 'src/shared') } },
  build: {
    ssr: 'tests/flows/main.ts',
    outDir: path.join(run, 'host'),
    emptyOutDir: false,
    rollupOptions: { external: ['electron', ...builtinModules, ...builtinModules.map((name) => `node:${name}`)], output: { format: 'cjs', entryFileNames: 'main.cjs' } },
  },
})
const env = { ...process.env, COVER_FLOW_RUN: run }
for (const key of ['APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP']) {
  env[key] = path.join(run, key.toLowerCase())
  fs.mkdirSync(env[key], { recursive: true })
}
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(
  electron,
  [path.join(run, 'host/main.cjs'), '--disable-features=CalculateNativeWinOcclusion', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
  {
    cwd: repo,
    env,
    windowsHide: true,
    stdio: 'inherit',
  },
)
// 멈춘 시험은 이 실행에서 띄운 자식만 끝낸다.
const timeout = setTimeout(() => child.kill(), 90000)
child.on('error', (error) => {
  clearTimeout(timeout)
  console.error(error)
  process.exitCode = 1
})
child.on('exit', (code) => {
  clearTimeout(timeout)
  console.log(`화면 시험 자료: ${run}`)
  let passed = false
  try {
    const result = JSON.parse(fs.readFileSync(path.join(run, 'results.json'), 'utf8'))
    passed = result.complete === true && result.checks.length > 0 && result.checks.every((check) => check.passed === true) && !result.unexpected.length && !result.errors.length
  } catch {
    // 결과 없이 끝난 Electron은 성공으로 보지 않는다.
  }
  process.exitCode = code === 0 && passed ? 0 : 1
})
