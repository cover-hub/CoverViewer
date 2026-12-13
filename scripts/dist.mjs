// npm run dist: 먼저 npm run check를 돌리고(실패하면 아무것도 만들지 않고 멈춘다), 빌드해서 dist\win-unpacked\CoverViewer.exe를 만든다 (설치 파일은 만들지 않는다).
// 급할 때만 npm run dist -- --skip-check로 검사를 건너뛴다. 기본은 늘 검사한다.
// 그 exe가 켜져 있으면 파일이 잠겨 덮어쓸 수 없으므로 아무것도 만들지 않고 멈춘다. dist-next는 만들지 않는다 (소유자 결정 2026-10-17).
// 예전 방식이 남긴 dist-next는 빌드 뒤에 지운다 (src/main/update.ts는 남은 ready.json만 처리한다).
// 순서는 distLib.mjs(시험이 있다), 빌드 정보(커밋·빌드 시각)를 읽는 법은 buildInfo.mjs. 여기는 진짜 일꾼만 넣는다.
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readBuildInfo } from './buildInfo.mjs'
import { runDist } from './distLib.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const live = path.join(root, 'dist', 'win-unpacked')
const staging = path.join(root, 'dist-next')
const exe = path.join(live, 'CoverViewer.exe')

/** 명령을 돌려 종료 코드를 돌려준다 (신호로 끝났으면 1) */
function run(cmd, args, env) {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: true, env: { ...process.env, ...env } })
  return r.status ?? 1
}

/**
 * dist\win-unpacked의 CoverViewer.exe가 켜져 있는지. 확인하지 못하면 켜져 있다고 본다 (그러면 만들지 않고 멈춰 안전하다).
 * 출력을 UTF-8로 바꿔야 한글 경로(바탕 화면)가 깨지지 않는다. 깨지면 켜져 있는데도 꺼졌다고 보고 지우려 든다.
 */
function liveRunning() {
  const command = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-Process -Name CoverViewer -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }; exit 0'
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', command], { encoding: 'utf8' })
    return out
      .split(/\r?\n/)
      .map((s) => s.trim().toLowerCase())
      .includes(exe.toLowerCase())
  } catch {
    return true
  }
}

process.exitCode = runDist(process.argv.slice(2), {
  run,
  buildInfo: () => readBuildInfo(root),
  liveRunning,
  removeStaging: () => fs.rmSync(staging, { recursive: true, force: true }),
  log: (line) => console.log(line),
})
