// 빌드 정보(어느 판인지: 커밋·빌드 시각): 보일 글, 빌드할 때 읽는 법(git), ready.json, update.log 줄, npm run dist의 순서(검사 먼저).
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { buildText, commitText, parseBuildInfo, stampText, updateLogText, versionText, type BuildInfo } from '@shared/buildInfo'
import { LOG_MAX } from '../../src/main/appLog'
import { buildInfo } from '../../src/main/buildInfo'
import { DATA } from '../../src/main/dataFiles'
import { logUpdateStart, readyBuild } from '../../src/main/update'
import { readBuildInfo } from '../../scripts/buildInfo.mjs'
import { LIVE_RUNNING_EXIT, parseDistArgs, readyJson, runDist, type DistDeps } from '../../scripts/distLib.mjs'
import { cleanTmp, tmpDir } from './tmp'

afterAll(() => cleanTmp())
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** 이 컴퓨터의 시간대로 2026-10-12 13:05 (시간대와 상관없이 같은 글이 나오는지 보려고 지역 시각으로 만든다) */
const at = (h: number, m: number, s = 0) => new Date(2026, 9, 12, h, m, s)
const info = (over: Partial<BuildInfo> = {}): BuildInfo => ({ commit: 'abc1234', dirty: false, builtAt: at(13, 5, 30).toISOString(), ...over })

describe('빌드 정보 보일 글', () => {
  it('시각은 지역 시간 "2026-10-12 13:05" (한 자리는 0을 채우고, 초는 필요할 때만)', () => {
    expect(stampText(at(13, 5, 30))).toBe('2026-10-12 13:05')
    expect(stampText(new Date(2026, 0, 2, 3, 4, 5))).toBe('2026-01-02 03:04')
    expect(stampText(new Date(2026, 0, 2, 3, 4, 5), true)).toBe('2026-01-02 03:04:05')
  })

  it('커밋: 짧은 해시, 커밋하지 않은 변경이 있으면 -dirty, 모르면 "커밋 모름"', () => {
    expect(commitText(info())).toBe('abc1234')
    expect(commitText(info({ dirty: true }))).toBe('abc1234-dirty')
    expect(commitText(info({ commit: 'unknown' }))).toBe('커밋 모름')
    expect(buildText(info({ dirty: true }))).toBe('abc1234-dirty · 2026-10-12 13:05')
  })

  it('설정 › 정보의 버전 글: "0.1.0 · abc1234 · 2026-10-12 13:05" (빌드 정보가 없으면 버전만)', () => {
    expect(versionText('0.1.0', info())).toBe('0.1.0 · abc1234 · 2026-10-12 13:05')
    expect(versionText('0.1.0', info({ dirty: true }))).toBe('0.1.0 · abc1234-dirty · 2026-10-12 13:05')
    expect(versionText('0.1.0', info({ commit: 'unknown' }))).toBe('0.1.0 · 커밋 모름 · 2026-10-12 13:05')
    expect(versionText('0.1.0', null)).toBe('0.1.0')
  })

  it('update.log 줄: 지금 판 → 새 판 (모르는 쪽은 "알 수 없음")', () => {
    expect(updateLogText(info(), info({ commit: 'def5678', dirty: true, builtAt: at(14, 40).toISOString() }))).toBe(
      '새 판으로 바꿉니다: 지금 abc1234 (2026-10-12 13:05) → 새 def5678-dirty (2026-10-12 14:40)',
    )
    expect(updateLogText(null, info())).toBe('새 판으로 바꿉니다: 지금 알 수 없음 → 새 abc1234 (2026-10-12 13:05)')
    expect(updateLogText(info(), null)).toBe('새 판으로 바꿉니다: 지금 abc1234 (2026-10-12 13:05) → 새 알 수 없음')
  })

  it('읽기: 모양이 맞는 것만 받고, 아니면 null (망가진 ready.json이나 define이 앱을 막지 않는다)', () => {
    expect(parseBuildInfo({ commit: 'abc1234', dirty: true, builtAt: '2026-10-12T04:05:00.000Z', version: '0.1.0', extra: 1 })).toEqual({
      commit: 'abc1234',
      dirty: true,
      builtAt: '2026-10-12T04:05:00.000Z',
    })
    // dirty가 없거나 참이 아니면 깨끗한 것으로
    expect(parseBuildInfo({ commit: 'unknown', builtAt: '2026-10-12T04:05:00.000Z', dirty: 'yes' })).toEqual({
      commit: 'unknown',
      dirty: false,
      builtAt: '2026-10-12T04:05:00.000Z',
    })
    for (const bad of [null, undefined, 'abc1234', 7, [], {}, { commit: 'abc1234' }, { builtAt: '2026-10-12T04:05:00.000Z' }, { commit: 5, builtAt: '2026-10-12T04:05:00.000Z' }])
      expect(parseBuildInfo(bad)).toBeNull()
    // 해시가 아닌 글(줄바꿈·공백·경로 조각)과 시각이 아닌 글
    for (const commit of ['', 'abc 123', 'abc\n', '../x', 'a'.repeat(41)]) expect(parseBuildInfo({ commit, builtAt: '2026-10-12T04:05:00.000Z' })).toBeNull()
    expect(parseBuildInfo({ commit: 'abc1234', builtAt: '어제' })).toBeNull()
  })
})

describe('앱이 읽는 빌드 정보 (빌드할 때 define으로 들어온다)', () => {
  it('정의가 없는 곳(vitest·개발 도구)에서는 터지지 않고 null이다', () => {
    expect(buildInfo()).toBeNull()
  })

  it('정의가 있으면 읽고, 망가진 값이면 null이다', () => {
    vi.stubGlobal('__BUILD_INFO__', { commit: 'abc1234', dirty: true, builtAt: '2026-10-12T04:05:00.000Z' })
    expect(buildInfo()).toEqual({ commit: 'abc1234', dirty: true, builtAt: '2026-10-12T04:05:00.000Z' })
    vi.stubGlobal('__BUILD_INFO__', 'garbage')
    expect(buildInfo()).toBeNull()
    vi.stubGlobal('__BUILD_INFO__', null)
    expect(buildInfo()).toBeNull()
  })
})

describe('빌드할 때 git에서 읽기 (scripts/buildInfo.mjs)', () => {
  const now = new Date('2026-10-12T04:05:00.000Z')

  it('짧은 커밋 해시와 빌드 시각, 커밋하지 않은 변경이 없으면 깨끗하다', () => {
    const git = vi.fn((_cwd: string, args: string[]) => (args[0] === 'rev-parse' ? 'abc1234' : ''))
    expect(readBuildInfo('/repo', now, git)).toEqual({ commit: 'abc1234', dirty: false, builtAt: '2026-10-12T04:05:00.000Z' })
    // 추적하지 않는 파일은 변경으로 보지 않는다 (임시 메모 때문에 늘 -dirty가 되지 않게)
    expect(git).toHaveBeenCalledWith('/repo', ['status', '--porcelain', '--untracked-files=no'])
  })

  it('변경이 있으면 dirty, 변경 여부를 못 알아내면 깨끗하다고 하지 않는다', () => {
    expect(readBuildInfo('/repo', now, (_c, args) => (args[0] === 'rev-parse' ? 'abc1234' : ' M src/main/index.ts'))).toMatchObject({ commit: 'abc1234', dirty: true })
    expect(readBuildInfo('/repo', now, (_c, args) => (args[0] === 'rev-parse' ? 'abc1234' : null))).toMatchObject({ commit: 'abc1234', dirty: true })
  })

  it('git이 없거나 저장소가 아니거나 이상한 답이면 unknown (빌드는 멈추지 않는다)', () => {
    expect(readBuildInfo('/repo', now, () => null)).toEqual({ commit: 'unknown', dirty: false, builtAt: '2026-10-12T04:05:00.000Z' })
    expect(readBuildInfo('/repo', now, () => 'fatal: not a git repository')).toMatchObject({ commit: 'unknown' })
    expect(readBuildInfo('/repo', now, () => '')).toMatchObject({ commit: 'unknown' })
  })

  const hasGit = spawnSync('git', ['--version']).status === 0
  it.skipIf(!hasGit)('진짜 git 저장소에서: 짧은 해시, 추적하는 파일을 고치면 dirty, 새 파일만 만들면 깨끗하다', () => {
    const dir = tmpDir('buildinfo-git-')
    const git = (...args: string[]) => {
      const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' })
      if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
      return r.stdout.trim()
    }
    git('init', '-q')
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one')
    git('add', 'a.txt')
    git('commit', '-q', '-m', 'first')
    const head = git('rev-parse', 'HEAD')
    const clean = readBuildInfo(dir, now)
    expect(head.startsWith(clean.commit)).toBe(true)
    expect(clean.commit).toMatch(/^[0-9a-f]{7,}$/)
    expect(clean.dirty).toBe(false)
    fs.writeFileSync(path.join(dir, 'new.txt'), 'untracked')
    expect(readBuildInfo(dir, now).dirty).toBe(false)
    fs.writeFileSync(path.join(dir, 'a.txt'), 'two')
    expect(readBuildInfo(dir, now).dirty).toBe(true)
  })
})

describe('ready.json (dist-next에 남기는 새 판의 정보)', () => {
  it('커밋·dirty·빌드 시각이 들어간다 (버전과 함께). 앱이 그대로 읽는다', () => {
    const i = info({ commit: 'def5678', dirty: true })
    const ready = readyJson(i, '0.1.0')
    expect(ready).toEqual({ builtAt: i.builtAt, version: '0.1.0', commit: 'def5678', dirty: true })
    expect(parseBuildInfo(JSON.parse(JSON.stringify(ready)))).toEqual(i)
  })

  it('readyBuild: dist-next\\ready.json에서 새 판의 정보를 읽는다 (옛 판이 만든 {}·망가진 파일·없는 파일은 null)', () => {
    const staging = tmpDir('ready-')
    expect(readyBuild(staging)).toBeNull()
    fs.writeFileSync(path.join(staging, 'ready.json'), '{}')
    expect(readyBuild(staging)).toBeNull()
    fs.writeFileSync(path.join(staging, 'ready.json'), '{ 깨짐')
    expect(readyBuild(staging)).toBeNull()
    fs.writeFileSync(path.join(staging, 'ready.json'), JSON.stringify(readyJson(info(), '0.1.0')))
    expect(readyBuild(staging)).toEqual(info())
  })
})

describe('update.log에 남는 바꾸기 시작 줄', () => {
  const layout = (ready: unknown) => {
    const root = tmpDir('updatelog-')
    const staging = path.join(root, 'dist-next')
    fs.mkdirSync(staging)
    if (ready !== undefined) fs.writeFileSync(path.join(staging, 'ready.json'), JSON.stringify(ready))
    const data = path.join(root, 'data')
    return { u: { live: path.join(root, 'dist', 'win-unpacked'), next: path.join(staging, 'win-unpacked'), staging }, data, log: path.join(data, DATA.updateLog) }
  }

  it('시각과 "지금 판 → 새 판"(커밋·빌드 시각)을 한 줄 남긴다. 스크립트가 쓰는 줄과 같은 시각 모양이다', () => {
    const t = layout(readyJson(info({ commit: 'def5678', builtAt: at(14, 40).toISOString() }), '0.1.0'))
    logUpdateStart(t.u, t.data, info({ dirty: true }), at(15, 1, 9))
    expect(fs.readFileSync(t.log, 'utf8')).toBe('2026-10-12 15:01:09 새 판으로 바꿉니다: 지금 abc1234-dirty (2026-10-12 13:05) → 새 def5678 (2026-10-12 14:40)\n')
    // 이어서 덧붙는다
    logUpdateStart(t.u, t.data, null, at(15, 2))
    expect(fs.readFileSync(t.log, 'utf8').split('\n').filter(Boolean)).toHaveLength(2)
    expect(fs.readFileSync(t.log, 'utf8')).toContain('2026-10-12 15:02:00 새 판으로 바꿉니다: 지금 알 수 없음 → 새 def5678')
  })

  it('옛 ready.json({})이어도 줄은 남긴다', () => {
    const t = layout({})
    logUpdateStart(t.u, t.data, info(), at(15, 1, 9))
    expect(fs.readFileSync(t.log, 'utf8')).toBe('2026-10-12 15:01:09 새 판으로 바꿉니다: 지금 abc1234 (2026-10-12 13:05) → 새 알 수 없음\n')
  })

  it('update.log도 app.log와 같은 상한(LOG_MAX, 100MB)을 넘어야 update.log.1로 돌린다 (큰 파일은 크기만 흉내)', () => {
    const t = layout(undefined)
    fs.mkdirSync(path.dirname(t.log), { recursive: true })
    fs.writeFileSync(t.log, 'older line\n')
    const real = fs.statSync
    const fake = (size: number) =>
      vi.spyOn(fs, 'statSync').mockImplementation(((p: fs.PathLike, o?: never) => {
        const st = real(p, o) as fs.Stats
        if (p === t.log) st.size = size
        return st
      }) as typeof fs.statSync)
    expect(LOG_MAX).toBe(100 * 1024 * 1024)
    try {
      // 예전 상한(1MB)을 넘어도, 정확히 상한이어도 이어 쓴다
      for (const size of [1024 * 1024 + 1, LOG_MAX]) {
        const spy = fake(size)
        logUpdateStart(t.u, t.data, info(), at(15, 1, 9))
        spy.mockRestore()
        expect(fs.existsSync(`${t.log}.1`), String(size)).toBe(false)
      }
      expect(fs.readFileSync(t.log, 'utf8').split('\n').filter(Boolean)).toHaveLength(3)
      // 넘으면 돌린다
      fake(LOG_MAX + 1)
      logUpdateStart(t.u, t.data, info(), at(15, 1, 9))
      expect(fs.readFileSync(`${t.log}.1`, 'utf8').split('\n').filter(Boolean)).toHaveLength(3)
      expect(fs.readFileSync(t.log, 'utf8')).toMatch(/^2026-10-12 15:01:09 새 판으로 바꿉니다[^\n]*\n$/)
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('남기지 못해도 예외를 던지지 않는다 (바꾸기 자체는 계속된다)', () => {
    const t = layout(undefined)
    fs.mkdirSync(t.data, { recursive: true })
    fs.writeFileSync(path.join(t.data, 'logs'), '')
    expect(() => logUpdateStart(t.u, t.data, info(), at(15, 1, 9))).not.toThrow()
  })
})

describe('npm run dist의 순서 (scripts/distLib.mjs)', () => {
  /** 가짜 일꾼: 부른 것을 순서대로 적는다. status는 명령 앞부분(npm run check …)에 따라 정한다 */
  function fake(status: (cmd: string) => number = () => 0, running = false) {
    const calls: string[] = []
    const envs: (Record<string, string> | undefined)[] = []
    const deps: DistDeps = {
      run: (cmd, args, env) => {
        const line = [cmd, ...args].join(' ')
        calls.push(line)
        envs.push(env)
        return status(line)
      },
      buildInfo: () => info({ commit: 'def5678', dirty: true }),
      liveRunning: () => {
        calls.push('liveRunning')
        return running
      },
      removeStaging: () => calls.push('removeStaging'),
      log: (line) => calls.push(`log ${line}`),
    }
    return { deps, calls, envs }
  }

  it('인수: --skip-check만 안다 (모르는 인수는 오타로 보고 멈춘다)', () => {
    expect(parseDistArgs([])).toEqual({ skipCheck: false, unknown: [] })
    expect(parseDistArgs(['--skip-check'])).toEqual({ skipCheck: true, unknown: [] })
    expect(parseDistArgs(['--skip-chek', '--skip-check'])).toEqual({ skipCheck: true, unknown: ['--skip-chek'] })
  })

  it('기본은 늘 npm run check를 먼저 돌린다 (빌드·폴더 지우기보다 앞)', () => {
    const t = fake()
    expect(runDist([], t.deps)).toBe(0)
    expect(t.calls.filter((c) => c !== 'liveRunning')[0]).toBe('npm run check')
    expect(t.calls.indexOf('npm run check')).toBeLessThan(t.calls.indexOf('npx electron-vite build'))
    expect(t.calls.indexOf('npm run check')).toBeLessThan(t.calls.indexOf('removeStaging'))
  })

  it('검사가 실패하면 아무것도 만들지 않고 그 종료 코드로 멈춘다 (빌드·폴더 지우기·ready.json 모두 안 한다)', () => {
    for (const code of [1, 2, 137]) {
      const t = fake((line) => (line === 'npm run check' ? code : 0))
      expect(runDist([], t.deps)).toBe(code)
      expect(t.calls.filter((c) => !c.startsWith('log '))).toEqual(['liveRunning', 'npm run check'])
      // 왜 멈췄고 급할 때 어떻게 하는지 알린다
      expect(t.calls.join('\n')).toMatch(/log .*npm run check.*실패.*--skip-check/)
    }
  })

  it('--skip-check를 주면 검사만 건너뛰고 나머지는 똑같이 한다 (건너뛴다고 알린다)', () => {
    const t = fake()
    expect(runDist(['--skip-check'], t.deps)).toBe(0)
    expect(t.calls).not.toContain('npm run check')
    expect(t.calls).toContain('npx electron-vite build')
    expect(t.calls.some((c) => c.startsWith('log ') && c.includes('--skip-check'))).toBe(true)
  })

  it('모르는 인수가 있으면 아무것도 하지 않고 멈춘다', () => {
    const t = fake()
    expect(runDist(['--skip-chek'], t.deps)).toBe(2)
    expect(t.calls.filter((c) => !c.startsWith('log '))).toEqual([])
  })

  it('앱이 꺼져 있으면: 확인 → 검사 → 빌드(빌드 정보를 환경 변수로 넘김) → 예전 새 판 지우기 → 다시 확인 → dist에 바로 만들기', () => {
    const t = fake()
    expect(runDist([], t.deps)).toBe(0)
    expect(t.calls.filter((c) => !c.startsWith('log '))).toEqual([
      'liveRunning',
      'npm run check',
      'npx electron-vite build',
      'removeStaging',
      'liveRunning',
      'npx electron-builder --win dir',
    ])
    expect(JSON.parse(t.envs[1]!.COVER_BUILD_INFO!)).toEqual(info({ commit: 'def5678', dirty: true }))
  })

  it('앱이 켜져 있으면: 검사·빌드도 하지 않고 멈춘다. dist-next를 만들지 않는다 (소유자 결정 2026-10-17)', () => {
    const t = fake(() => 0, true)
    expect(runDist([], t.deps)).toBe(LIVE_RUNNING_EXIT)
    expect(t.calls.filter((c) => !c.startsWith('log '))).toEqual(['liveRunning'])
    expect(t.calls.join('\n')).toMatch(/log .*켜져 있어.*앱을 끄고/)
  })

  it('검사·빌드 동안 앱을 켰으면 패키징하지 않고 멈춘다', () => {
    let n = 0
    const t = fake()
    t.deps.liveRunning = () => {
      t.calls.push('liveRunning')
      return n++ > 0
    }
    expect(runDist([], t.deps)).toBe(LIVE_RUNNING_EXIT)
    expect(t.calls.some((c) => c.startsWith('npx electron-builder'))).toBe(false)
    expect(t.calls.some((c) => !c.startsWith('log ') && c.includes('dist-next'))).toBe(false)
  })

  it('빌드나 패키징이 실패하면 그 종료 코드로 멈춘다', () => {
    const build = fake((line) => (line.startsWith('npx electron-vite') ? 3 : 0))
    expect(runDist([], build.deps)).toBe(3)
    expect(build.calls).not.toContain('removeStaging')
    const pack = fake((line) => (line.startsWith('npx electron-builder') ? 4 : 0))
    expect(runDist([], pack.deps)).toBe(4)
  })
})
