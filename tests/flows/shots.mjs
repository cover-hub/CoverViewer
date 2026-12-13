// 설명서 스크린샷 실행기 (tests/flows/shots.ts). 화면 시험 실행기(run.mjs)와 같이 새 tests/.tmp/shots/run-*에서만 돈다.
// 공개 배포판 화면을 찍으려면 먼저 COVER_EDITION=public으로 electron-vite build를 해 둔다.
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { builtinModules } from 'node:module'
import { build } from 'vite'
import electron from 'electron'

const repo = process.cwd()
const base = path.join(repo, 'tests/.tmp/shots')
fs.mkdirSync(base, { recursive: true })
const run = fs.mkdtempSync(path.join(base, 'run-'))
await build({
  configFile: false,
  logLevel: 'warn',
  resolve: { alias: { '@shared': path.join(repo, 'src/shared') } },
  build: {
    ssr: 'tests/flows/shots.ts',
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
  { cwd: repo, env, windowsHide: true, stdio: 'inherit' },
)
const timeout = setTimeout(() => child.kill(), 90000)
child.on('exit', (code) => {
  clearTimeout(timeout)
  console.log(`설명서 화면: ${run}`)
  process.exitCode = code ?? 1
})
