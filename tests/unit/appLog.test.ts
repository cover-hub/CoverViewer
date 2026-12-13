// 앱 오류 기록(appLog)·기록 파일 돌리기(appendLog)와 깨진 번역 제목 DB 되살리기
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { appendLog, appLogFile, LOG_MAX, logError, setAppLogDir, VIDEOS_LOG_MAX } from '../../src/main/appLog'
import { BACKUP_FILES, DATA } from '../../src/main/dataFiles'
import { TitleStore } from '../../src/main/translate/store'
import { cleanTmp, tmpDir } from './tmp'

afterAll(() => cleanTmp())

/** 그 파일의 크기만 size로 보이게 한다 (100MB가 넘는 큰 파일을 실제로 만들지 않는다). afterEach의 vi.restoreAllMocks가 놓는다 */
function fakeSize(file: string, size: number) {
  const real = fs.statSync
  return vi.spyOn(fs, 'statSync').mockImplementation(((p: fs.PathLike, o?: never) => {
    const st = real(p, o) as fs.Stats
    if (p === file) st.size = size
    return st
  }) as typeof fs.statSync)
}

describe('앱 오류 기록 (data\\logs\\app.log)', () => {
  afterEach(() => {
    setAppLogDir(null)
    vi.restoreAllMocks()
  })
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {})

  it('시각·위치·스택을 한 줄씩 덧붙인다 (스택의 다음 줄은 들여 쓴다)', () => {
    quiet()
    const dir = tmpDir('applog-')
    setAppLogDir(dir)
    expect(appLogFile()).toBe(path.join(dir, 'logs', 'app.log'))
    logError('시작 실패', new Error('file is not a database'))
    logError('unhandledRejection', 'plain text')
    const lines = fs.readFileSync(appLogFile()!, 'utf8').split('\n')
    expect(lines[0]).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z \[시작 실패\] Error: file is not a database$/)
    expect(lines.some((l) => /^ {4,}at /.test(l))).toBe(true)
    expect(lines.filter((l) => l.includes('[unhandledRejection] plain text'))).toHaveLength(1)
  })

  it('100MB를 넘으면 app.log.1로 한 번 돌린다 (예전 .1은 지운다), 1MB를 넘어도 돌리지 않는다', () => {
    quiet()
    const dir = tmpDir('applog-')
    setAppLogDir(dir)
    const file = appLogFile()!
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(`${file}.1`, 'old')
    fs.writeFileSync(file, 'older line\n')
    // 예전 상한(1MB)을 넘어도 이어 쓴다
    fakeSize(file, 1024 * 1024 + 1)
    logError('c', 'kept')
    expect(fs.readFileSync(`${file}.1`, 'utf8')).toBe('old')
    // 정확히 상한이면 돌리지 않고, 넘으면 돌린다
    fakeSize(file, LOG_MAX)
    logError('d', 'edge')
    expect(fs.readFileSync(`${file}.1`, 'utf8')).toBe('old')
    fakeSize(file, LOG_MAX + 1)
    logError('a', 'new line')
    expect(fs.readFileSync(`${file}.1`, 'utf8')).toMatch(/^older line\n.*\[c\] kept\n.*\[d\] edge\n$/s)
    expect(fs.readFileSync(file, 'utf8')).toMatch(/\[a\] new line\n$/)
    // 돌린 새 파일은 작으니 돌리지 않는다
    vi.restoreAllMocks()
    quiet()
    logError('b', 'second')
    expect(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)).toHaveLength(2)
  })

  it('기록하지 못해도 예외를 던지지 않는다', () => {
    quiet()
    const dir = tmpDir('applog-')
    // logs 자리에 파일이 있어 폴더를 만들 수 없다
    fs.writeFileSync(path.join(dir, 'logs'), '')
    setAppLogDir(dir)
    expect(() => logError('x', new Error('boom'))).not.toThrow()
    // 글로 바꿀 수 없는 값도
    const bad = {
      toString: () => {
        throw new Error('no')
      },
    }
    expect(() => logError('x', bad)).not.toThrow()
    setAppLogDir(null)
    expect(() => logError('x', 'no dir')).not.toThrow()
  })

  it('다시 만들 수 있는 기록이라 백업하지 않는다', () => {
    expect(DATA.appLog).toBe('logs/app.log')
    expect(BACKUP_FILES).not.toContain(DATA.appLog)
  })
})

describe('기록 파일 돌리기 (appendLog: app.log·videos.log가 같이 쓴다)', () => {
  afterEach(() => vi.restoreAllMocks())

  it('줄을 덧붙이고 폴더가 없으면 만든다', () => {
    const file = path.join(tmpDir('appendlog-'), 'logs', 'x.log')
    expect(appendLog(file, 'a')).toBe(true)
    expect(appendLog(file, 'b\n    c')).toBe(true)
    expect(fs.readFileSync(file, 'utf8')).toBe('a\nb\n    c\n')
    expect(fs.existsSync(`${file}.1`)).toBe(false)
  })

  it('상한을 넘으면 .1로 한 번 돌리고(예전 .1은 지운다) 새 파일에 이어 쓴다, 넘지 않으면 돌리지 않는다', () => {
    const file = path.join(tmpDir('appendlog-'), 'x.log')
    fs.writeFileSync(`${file}.1`, 'old')
    fs.writeFileSync(file, 'x'.repeat(101))
    appendLog(file, 'new', 100)
    expect(fs.readFileSync(`${file}.1`, 'utf8')).toBe('x'.repeat(101))
    expect(fs.readFileSync(file, 'utf8')).toBe('new\n')
    // 정확히 상한이면 돌리지 않는다 (넘었을 때만)
    fs.writeFileSync(file, 'y'.repeat(100))
    appendLog(file, 'z', 100)
    expect(fs.readFileSync(`${file}.1`, 'utf8')).toBe('x'.repeat(101))
    expect(fs.readFileSync(file, 'utf8')).toBe(`${'y'.repeat(100)}z\n`)
    // 상한을 안 주면 LOG_MAX = 100MB (app.log·update.log. 소유자 결정 2026-10-12). 큰 파일은 크기만 흉내 낸다
    expect(LOG_MAX).toBe(100 * 1024 * 1024)
    fs.writeFileSync(file, 'q\n')
    fakeSize(file, LOG_MAX)
    appendLog(file, 'r')
    expect(fs.readFileSync(`${file}.1`, 'utf8')).toBe('x'.repeat(101))
    fakeSize(file, LOG_MAX + 1)
    appendLog(file, 's')
    expect(fs.readFileSync(`${file}.1`, 'utf8')).toBe('q\nr\n')
    expect(fs.readFileSync(file, 'utf8')).toBe('s\n')
  })

  it('돌리지 못해도(이름 바꾸기 실패) 이어 쓰고, 쓰지 못해도 예외를 던지지 않는다', () => {
    const dir = tmpDir('appendlog-')
    const file = path.join(dir, 'x.log')
    fs.writeFileSync(file, 'x'.repeat(101))
    // 다른 프로그램이 로그를 열어 둬서 이름을 못 바꾸는 경우
    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('busy'), { code: 'EBUSY' })
    })
    expect(() => appendLog(file, 'more', 100)).not.toThrow()
    expect(fs.readFileSync(file, 'utf8')).toBe(`${'x'.repeat(101)}more\n`)
    vi.restoreAllMocks()

    // 로그 폴더 자리에 파일이 있거나, 경로가 이상해도
    fs.writeFileSync(path.join(dir, 'afile'), '')
    for (const bad of [path.join(dir, 'afile', 'x.log'), '', '\0']) {
      let r: boolean | undefined
      expect(() => (r = appendLog(bad, 'x', 10))).not.toThrow()
      expect(r).toBe(false)
    }
    // 상한이 이상한 값이어도
    expect(() => appendLog(file, 'y', Number.NaN)).not.toThrow()
  })

  it('app.log도 같은 도구로 돌린다 (logError가 appendLog를 쓴다)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const dir = tmpDir('appendlog-')
    setAppLogDir(dir)
    try {
      const file = appLogFile()!
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, 'older line\n')
      fakeSize(file, LOG_MAX + 1)
      logError('a', 'new line')
      expect(fs.readFileSync(`${file}.1`, 'utf8')).toBe('older line\n')
    } finally {
      setAppLogDir(null)
    }
  })

  it('videos.log의 상한 VIDEOS_LOG_MAX(500MB, 소유자 결정)를 주면 LOG_MAX(100MB)를 넘어도 이어 쓰고, 넘어야 돌린다 (큰 파일은 크기만 흉내)', () => {
    expect(VIDEOS_LOG_MAX).toBe(500 * 1024 * 1024)
    const file = path.join(tmpDir('appendlog-'), 'videos.log')
    fs.writeFileSync(file, 'a\n')
    // LOG_MAX를 넘어도, 정확히 상한이어도 돌리지 않는다
    for (const size of [LOG_MAX + 1, 4 * LOG_MAX, VIDEOS_LOG_MAX]) {
      const spy = fakeSize(file, size)
      appendLog(file, 'b', VIDEOS_LOG_MAX)
      spy.mockRestore()
      expect(fs.existsSync(`${file}.1`), String(size)).toBe(false)
    }
    expect(fs.readFileSync(file, 'utf8')).toBe('a\nb\nb\nb\n')
    // 상한을 넘으면 그때 돌린다
    fakeSize(file, VIDEOS_LOG_MAX + 1)
    appendLog(file, 'c', VIDEOS_LOG_MAX)
    expect(fs.readFileSync(`${file}.1`, 'utf8')).toBe('a\nb\nb\nb\n')
    expect(fs.readFileSync(file, 'utf8')).toBe('c\n')
  })

  it('로그 파일 이름은 dataFiles.ts의 표에 있고, 다시 만들 수 있는 기록이라 백업하지 않는다', () => {
    expect(DATA.videosLog).toBe('logs/videos.log')
    expect(DATA.updateLog).toBe('logs/update.log')
    for (const f of [DATA.videosLog, DATA.updateLog]) {
      expect(f.startsWith(`${DATA.logsDir}/`)).toBe(true)
      expect(BACKUP_FILES).not.toContain(f)
    }
  })
})

describe('깨진 번역 제목 DB', () => {
  afterEach(() => vi.restoreAllMocks())

  it('SQLite가 아닌 파일은 .broken-시각으로 옆에 남기고 새로 만든다', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const dir = tmpDir('titles-')
    const file = path.join(dir, 'titles.db')
    const garbage = Buffer.alloc(8192, 0x5a)
    fs.writeFileSync(file, garbage)
    const store = new TitleStore(file)
    try {
      store.put({ code: 'ABC-001', h: 1, ko: '제목', how: 1 })
      store.flush()
      expect(store.get('ABC-001')?.ko).toBe('제목')
    } finally {
      store.close()
    }
    const broken = fs.readdirSync(dir).filter((f) => /^titles\.db\.broken-\d+$/.test(f))
    expect(broken).toHaveLength(1)
    // 깨진 파일은 손대지 않고 그대로 남긴다
    expect(fs.readFileSync(path.join(dir, broken[0]))).toEqual(garbage)
  })

  it('정상 파일은 그대로 다시 연다', () => {
    const dir = tmpDir('titles-')
    const file = path.join(dir, 'titles.db')
    const a = new TitleStore(file)
    a.put({ code: 'ABC-002', h: 2, ko: '둘', how: 1 })
    a.close()
    const b = new TitleStore(file)
    try {
      expect(b.get('ABC-002')?.ko).toBe('둘')
    } finally {
      b.close()
    }
    expect(fs.readdirSync(dir).some((f) => f.includes('broken'))).toBe(false)
  })
})
