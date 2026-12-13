// 다시 빌드한 판으로 바꿔 끼우기. 앱이 켜져 있는 동안 npm run dist를 하면 exe가 잠겨 덮어쓸 수 없으므로
// scripts/dist.mjs가 CoverViewer\dist-next\win-unpacked에 새 판을 만들고 ready.json을 남긴다.
// 앱이 꺼질 때 작은 PowerShell 스크립트를 띄워 두면, 이 프로세스가 끝난 뒤 dist\win-unpacked 안의 파일을 새 판으로 덮어쓴다.
// 폴더는 그대로 둔다: 바로 가기(시작 위치가 이 폴더)도 그대로 쓰고, 그 폴더를 작업 폴더로 잡은 프로세스가 있어도 바꿀 수 있다.
// 강제 종료 등으로 그때 바꾸지 못했으면 다음에 켤 때 바꾸고 새 판을 다시 켠다. 데이터(CoverViewer\data)는 건드리지 않는다.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseBuildInfo, stampText, updateLogText, type BuildInfo } from '@shared/buildInfo'
import { appendLog } from './appLog'
import { buildInfo } from './buildInfo'
import { DATA } from './dataFiles'

export interface StagedUpdate {
  /** dist\win-unpacked (지금 도는 판) */
  live: string
  /** dist-next\win-unpacked (새 판) */
  next: string
  /** dist-next */
  staging: string
}

/** 배포판(CoverViewer\dist\win-unpacked)에서 돌고 있으면 그 옆의 새 판 경로 (새 판이 있는지는 보지 않는다). stagedUpdate·failedUpdate가 같은 판정을 쓴다 */
function stagingPaths(exePath: string, packaged: boolean): StagedUpdate | null {
  if (!packaged) return null
  const live = path.dirname(exePath)
  const dist = path.dirname(live)
  if (path.basename(live).toLowerCase() !== 'win-unpacked' || path.basename(dist).toLowerCase() !== 'dist') return null
  const staging = path.join(path.dirname(dist), 'dist-next')
  return { live, next: path.join(staging, 'win-unpacked'), staging }
}

/** 배포판(CoverViewer\dist\win-unpacked)에서 돌고 있고 dist-next에 다 만든 새 판이 있으면 그 경로 */
export function stagedUpdate(exePath: string, packaged: boolean): StagedUpdate | null {
  const u = stagingPaths(exePath, packaged)
  if (!u || !fs.existsSync(path.join(u.staging, 'ready.json')) || !fs.existsSync(path.join(u.next, path.basename(exePath)))) return null
  return u
}

/** dist-next 안의 ready.json·failed.json이 적은 새 판의 빌드 정보. 옛 dist.mjs가 만든 것({})이거나 없거나 망가졌으면 null */
function stagedBuild(staging: string, file: 'ready.json' | 'failed.json'): BuildInfo | null {
  try {
    return parseBuildInfo(JSON.parse(fs.readFileSync(path.join(staging, file), 'utf8')))
  } catch {
    return null
  }
}

/** dist-next\ready.json이 적은 새 판의 빌드 정보. 옛 dist.mjs가 만든 것({})이거나 없거나 망가졌으면 null */
export function readyBuild(staging: string): BuildInfo | null {
  return stagedBuild(staging, 'ready.json')
}

/**
 * 지난번 바꾸기가 실패해 교체 스크립트가 ready.json을 failed.json으로 바꿔 둔 새 판이 있으면 그 빌드 정보 (읽지 못해도 실패는 알리므로 build만 null).
 * 켜면서 알리려는 것이다: stagedUpdate는 ready.json만 보므로 failed.json은 다시 바꾸려 들지 않는다 (켤 때마다 바꾸려다 앱이 안 켜지는 일을 막는다).
 * 다시 바꾸려면 npm run dist를 다시 한다 (dist-next를 지우고 새로 만든다). 절대 예외를 던지지 않는다.
 */
export function failedUpdate(exePath: string, packaged: boolean): { build: BuildInfo | null } | null {
  const u = stagingPaths(exePath, packaged)
  if (!u || !fs.existsSync(path.join(u.staging, 'failed.json'))) return null
  return { build: stagedBuild(u.staging, 'failed.json') }
}

/**
 * 바꾸기를 시작한다고 update.log에 한 줄 남긴다: 지금 판 → 새 판의 커밋·빌드 시각. 스크립트가 곧 결과 줄("새 판으로 바꿨습니다" 등)을 잇는다.
 * update.log는 스크립트가 쓰므로 크기를 지킬 곳이 없어서, 이 줄을 쓸 때 app.log와 같은 상한(LOG_MAX, 100MB)으로 돌린다. 절대 예외를 던지지 않는다.
 */
export function logUpdateStart(u: StagedUpdate, dataDir: string, current: BuildInfo | null = buildInfo(), now = new Date()): void {
  try {
    appendLog(path.join(dataDir, DATA.updateLog), `${stampText(now, true)} ${updateLogText(current, readyBuild(u.staging))}`)
  } catch {
    // 이 줄을 못 남겨도 바꾸기는 한다
  }
}

// robocopy /MIR: 새 판과 같게 맞춘다 (바뀐 파일만 복사, 새 판에 없는 파일은 지움). 종료 코드 8 이상이 실패다.
// 실패하면 dist-next를 남기고 ready.json을 failed.json으로 바꾼다: ready.json이 남아 있으면 켤 때마다 바꾸려다 앱이 꺼지고 다시 켜지는 일이 되풀이된다.
// failed.json은 stagedUpdate가 보지 않으므로 다음에 켜도 다시 시도하지 않는다. 대신 켤 때 failedUpdate로 보고 화면 알림으로 알린다 (index.ts).
// 다시 바꾸려면 npm run dist를 다시 한다 (dist-next를 지우고 새로 만든다). 수동 복사로 고칠 수 있게 새 판(dist-next)은 지우지 않는다.
const SCRIPT = String.raw`param([int]$WaitPid, [string]$Live, [string]$Next, [string]$Staging, [string]$ExeName, [string]$Log, [string]$Relaunch)
$ErrorActionPreference = 'Stop'
function Write-Log($m) { Add-Content -LiteralPath $Log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $m) -Encoding utf8 }
function Start-App { if ($Relaunch -eq '1') { Start-Process -FilePath (Join-Path $Live $ExeName) -WorkingDirectory $Live } }
Wait-Process -Id $WaitPid -ErrorAction SilentlyContinue
# 화면·GPU 같은 자식 프로세스도 끝날 때까지 기다린다 (exe가 돌고 있으면 덮어쓸 수 없다)
$exe = Join-Path $Live $ExeName
for ($i = 0; $i -lt 60; $i++) {
  if (-not (Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($ExeName)) -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe })) { break }
  Start-Sleep -Milliseconds 500
}
$code = 16
for ($try = 0; $try -lt 3; $try++) {
  & robocopy.exe $Next $Live /MIR /R:5 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
  $code = $LASTEXITCODE
  if ($code -lt 8) { break }
  Start-Sleep -Seconds 2
}
if ($code -ge 8) {
  Write-Log "바꾸지 못했습니다 (robocopy $code): 파일을 쓰지 못했습니다. 앱이나 OneDrive가 파일을 잡고 있었을 수 있습니다. 자동으로 다시 시도하지 않습니다 (dist-next\failed.json): npm run dist를 다시 하세요"
  Rename-Item -LiteralPath (Join-Path $Staging 'ready.json') -NewName 'failed.json' -ErrorAction SilentlyContinue
  Start-App
  exit 1
}
Remove-Item -LiteralPath $Staging -Recurse -Force -ErrorAction SilentlyContinue
Write-Log "새 판으로 바꿨습니다"
Start-App
exit 0
`

/**
 * pid 프로세스가 끝나면 새 판으로 바꿔 끼우는 스크립트를 띄운다 (창 없이, 앱과 따로 돈다).
 * dataDir: 스크립트(update\)와 기록(logs\update.log)을 둘 CoverViewer\data. relaunch면 바꾼 뒤(못 바꿔도) 앱을 다시 켠다.
 */
export function applyAfterExit(u: StagedUpdate, opts: { pid: number; exeName: string; dataDir: string; relaunch: boolean }): void {
  const dir = path.join(opts.dataDir, DATA.updateDir)
  fs.mkdirSync(dir, { recursive: true })
  fs.mkdirSync(path.join(opts.dataDir, DATA.logsDir), { recursive: true })
  logUpdateStart(u, opts.dataDir)
  const script = path.join(dir, 'apply-update.ps1')
  // Windows PowerShell 5.1은 BOM이 없으면 한글을 ANSI로 읽는다
  fs.writeFileSync(script, String.fromCharCode(0xfeff) + SCRIPT.replace(/\r?\n/g, '\r\n'))
  // 콘솔 없이 따로 띄운(detached) PowerShell은 아무것도 하지 않고 끝나므로, cmd의 start로 새 콘솔(최소화, 곧 숨김)을 주어 띄운다.
  // 작업 폴더는 data\update로: 앱의 작업 폴더(바로 가기의 시작 위치 = dist\win-unpacked)를 물려받지 않게.
  // 경로에는 따옴표가 들어갈 수 없으므로 감싸기만 한다.
  const q = (s: string) => `"${s}"`
  // prettier-ignore
  const line = [
    '/d', '/c', 'start', '""', '/min', 'powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', q(script),
    '-WaitPid', String(opts.pid), '-Live', q(u.live), '-Next', q(u.next), '-Staging', q(u.staging), '-ExeName', q(opts.exeName),
    '-Log', q(path.join(opts.dataDir, DATA.updateLog)), '-Relaunch', opts.relaunch ? '1' : '0',
  ].join(' ')
  spawn('cmd.exe', [line], { cwd: dir, detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref()
}
