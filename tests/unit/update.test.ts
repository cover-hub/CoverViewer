// 다시 빌드한 판 바꿔 끼우기: dist-next를 알아보는 조건과, 가짜 dist 폴더에서 PowerShell 스크립트가 실제로 바꾸는지.
// 바꾸지 못해 남은 failed.json을 켤 때 알아보는 조건도 본다.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { applyAfterExit, failedUpdate, stagedUpdate } from '../../src/main/update'
import { readyJson } from '../../scripts/distLib.mjs'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 기록에 그 줄이 쓰일 때까지 읽는다 (스크립트가 dist-next를 지운 뒤에 쓰고, 쓰는 동안은 열 수 없다) */
async function logText(file: string, re: RegExp): Promise<string> {
  let text = ''
  for (let i = 0; i < 75 && !re.test(text); i++) {
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch {
      // 스크립트가 쓰는 중
    }
    if (!re.test(text)) await wait(200)
  }
  return text
}

/** 교체 스크립트(PowerShell)가 끝나 작업 폴더 data\update를 놓을 때까지 기다린다. 테스트를 한꺼번에 돌리면 늦게 끝나 임시 폴더를 못 지운다 (EBUSY). */
async function released(dir: string): Promise<void> {
  for (let i = 0; i < 75; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
      return
    } catch {
      await wait(200)
    }
  }
}

/** CoverViewer 폴더 모양: dist\win-unpacked(지금 판)와 dist-next\win-unpacked(새 판) */
function layout(opts: { ready?: boolean } = {}) {
  const root = tmpDir('update-')
  const live = path.join(root, 'dist', 'win-unpacked')
  const next = path.join(root, 'dist-next', 'win-unpacked')
  for (const [dir, text] of [
    [live, 'old'],
    [next, 'new'],
  ]) {
    fs.mkdirSync(path.join(dir, 'resources'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'CoverViewer.exe'), text)
    fs.writeFileSync(path.join(dir, 'resources', 'app.txt'), text)
  }
  // 새 판의 빌드 정보가 든 ready.json (dist.mjs가 쓰는 모양)
  if (opts.ready !== false)
    fs.writeFileSync(
      path.join(root, 'dist-next', 'ready.json'),
      JSON.stringify(readyJson({ commit: 'def5678', dirty: false, builtAt: new Date(2026, 9, 12, 14, 40).toISOString() }, '0.1.0')),
    )
  return { root, live, next, exe: path.join(live, 'CoverViewer.exe') }
}

describe('새 판 바꿔 끼우기', () => {
  it('배포판에서 돌고 dist-next에 다 만든 새 판이 있을 때만 바꾼다', () => {
    const t = layout()
    expect(stagedUpdate(t.exe, true)).toEqual({ live: t.live, next: t.next, staging: path.join(t.root, 'dist-next') })
    // 개발 모드, 다른 곳으로 옮긴 실행 파일은 하지 않는다
    expect(stagedUpdate(t.exe, false)).toBeNull()
    expect(stagedUpdate(path.join(t.root, 'CoverViewer.exe'), true)).toBeNull()
    // 만드는 중(ready.json 없음)이면 하지 않는다
    const u = layout({ ready: false })
    expect(stagedUpdate(u.exe, true)).toBeNull()
  })

  it.skipIf(process.platform !== 'win32')(
    '앱이 끝나면 새 판으로 바꾸고 dist-next를 지운다 (데이터 폴더는 그대로)',
    async () => {
      const t = layout()
      const data = path.join(t.root, 'data')
      fs.mkdirSync(data)
      fs.writeFileSync(path.join(data, 'library.json'), '[]')
      // 이미 끝난 프로세스 번호를 주면 기다리지 않고 바로 바꾼다
      applyAfterExit(stagedUpdate(t.exe, true)!, { pid: 2 ** 30, exeName: 'CoverViewer.exe', dataDir: data, relaunch: false })
      for (let i = 0; i < 100 && fs.existsSync(path.join(t.root, 'dist-next')); i++) await wait(200)
      expect(fs.readFileSync(t.exe, 'utf8')).toBe('new')
      expect(fs.readFileSync(path.join(t.live, 'resources', 'app.txt'), 'utf8')).toBe('new')
      expect(fs.existsSync(path.join(t.root, 'dist-next'))).toBe(false)
      expect(fs.existsSync(`${t.live}.old`)).toBe(false)
      expect(fs.readFileSync(path.join(data, 'library.json'), 'utf8')).toBe('[]')
      const log = await logText(path.join(data, 'logs', 'update.log'), /새 판으로 바꿨습니다/)
      expect(log).toMatch(/새 판으로 바꿨습니다/)
      // 스크립트를 띄우기 전에 앱이 "지금 판 → 새 판"(커밋·빌드 시각)을 먼저 남긴다 (vitest에는 지금 판의 빌드 정보가 없다)
      expect(log).toMatch(/새 판으로 바꿉니다: 지금 알 수 없음 → 새 def5678 \(2026-10-12 14:40\)/)
      await released(path.join(data, 'update'))
    },
    30_000,
  )

  it.skipIf(process.platform !== 'win32')(
    '그 폴더를 작업 폴더로 잡은 프로세스가 있어도 (바로 가기의 시작 위치) 폴더는 그대로 두고 안의 파일만 바꾼다',
    async () => {
      const t = layout()
      // 새 판에 없는 옛 파일은 지운다
      fs.writeFileSync(path.join(t.live, 'old-only.txt'), 'x')
      const data = path.join(t.root, 'data')
      fs.mkdirSync(data)
      // 2026-10-11 실제 실패: 바로 가기로 켜면 작업 폴더가 dist\win-unpacked라 폴더 이름을 바꿀 수 없었다
      const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], { cwd: t.live, stdio: 'ignore' })
      try {
        await wait(300)
        applyAfterExit(stagedUpdate(t.exe, true)!, { pid: 2 ** 30, exeName: 'CoverViewer.exe', dataDir: data, relaunch: false })
        for (let i = 0; i < 100 && fs.existsSync(path.join(t.root, 'dist-next')); i++) await wait(200)
        expect(holder.exitCode).toBeNull()
        expect(fs.readFileSync(t.exe, 'utf8')).toBe('new')
        expect(fs.readFileSync(path.join(t.live, 'resources', 'app.txt'), 'utf8')).toBe('new')
        expect(fs.existsSync(path.join(t.live, 'old-only.txt'))).toBe(false)
        expect(fs.existsSync(path.join(t.root, 'dist-next'))).toBe(false)
      } finally {
        holder.kill()
      }
      await released(path.join(data, 'update'))
    },
    30_000,
  )
})

describe('바꾸지 못한 새 판 (dist-next\\failed.json)', () => {
  /** 교체 스크립트가 robocopy 실패 뒤 하는 일: ready.json을 failed.json으로 바꾼다 */
  const failed = (root: string) => fs.renameSync(path.join(root, 'dist-next', 'ready.json'), path.join(root, 'dist-next', 'failed.json'))

  it('배포판에서 failed.json이 남아 있을 때만 알린다 (stagedUpdate와 같은 경로 판정). 그래도 다시 바꾸려 들지는 않는다', () => {
    const t = layout()
    // 아직 바꾸기 전(ready.json)이면 실패가 아니다
    expect(failedUpdate(t.exe, true)).toBeNull()
    failed(t.root)
    expect(failedUpdate(t.exe, true)).toEqual({ build: { commit: 'def5678', dirty: false, builtAt: new Date(2026, 9, 12, 14, 40).toISOString() } })
    // 켤 때 다시 시도하지 않는다: failed.json은 stagedUpdate가 보지 않는다 (켤 때마다 바꾸려다 앱이 안 켜지는 일을 막는 것이 failed.json의 뜻)
    expect(stagedUpdate(t.exe, true)).toBeNull()
    // 개발 모드, 다른 곳으로 옮긴 실행 파일은 알리지 않는다
    expect(failedUpdate(t.exe, false)).toBeNull()
    expect(failedUpdate(path.join(t.root, 'CoverViewer.exe'), true)).toBeNull()
    expect(failedUpdate(path.join(t.root, 'dist', 'elsewhere', 'CoverViewer.exe'), true)).toBeNull()
  })

  it('failed.json의 빌드 정보를 읽지 못해도 (옛 {}·망가진 파일) 실패는 알린다. 새 판 폴더가 지워졌어도 같다', () => {
    const t = layout()
    failed(t.root)
    const file = path.join(t.root, 'dist-next', 'failed.json')
    fs.writeFileSync(file, '{}')
    expect(failedUpdate(t.exe, true)).toEqual({ build: null })
    fs.writeFileSync(file, '{ 깨짐')
    expect(failedUpdate(t.exe, true)).toEqual({ build: null })
    fs.rmSync(path.join(t.root, 'dist-next', 'win-unpacked'), { recursive: true })
    expect(failedUpdate(t.exe, true)).toEqual({ build: null })
    // 다음 npm run dist가 dist-next를 지우면 알림도 사라진다
    fs.rmSync(path.join(t.root, 'dist-next'), { recursive: true })
    expect(failedUpdate(t.exe, true)).toBeNull()
  })
})
