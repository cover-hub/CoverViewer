import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { appLogFile, setAppLogDir } from '../../src/main/appLog'
import { JsonStore } from '../../src/main/jsonStore'
import { StartupNotices, unreadableNotice } from '../../src/main/startupNotices'
import { cleanTmp, tmpDir } from './tmp'

/** file을 읽을 때 times번(Infinity면 늘) code 오류를 내고, 다른 파일은 그대로 읽는다 */
function failRead(file: string, times: number, code = 'EBUSY') {
  const real = fs.readFileSync
  let left = times
  return vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, o?: never) => {
    if (p === file && left > 0) {
      left--
      throw Object.assign(new Error(`${code}: 흉내`), { code })
    }
    return real(p, o)
  }) as typeof fs.readFileSync)
}

describe('JsonStore 읽기 실패', () => {
  afterEach(() => vi.restoreAllMocks())
  afterAll(() => cleanTmp())

  it('잠깐 잡혀 있던 파일은 다시 읽어 진짜 내용을 쓴다', () => {
    const file = path.join(tmpDir('json-'), 'a.json')
    fs.writeFileSync(file, JSON.stringify({ n: 7 }))
    const spy = failRead(file, 2)
    const s = new JsonStore(file, { n: 0 })
    expect(spy).toHaveBeenCalledTimes(3)
    expect(s.readFailed).toBe(false)
    expect(s.get()).toEqual({ n: 7 })
    s.set({ n: 8 })
    expect(s.flush()).toBe(true)
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ n: 8 })
  })

  it('끝내 못 읽은 파일은 기본값으로 돌되 절대 쓰지 않는다', () => {
    const file = path.join(tmpDir('json-'), 'b.json')
    const before = JSON.stringify({ roots: ['D:\\영상'] })
    fs.writeFileSync(file, before)
    failRead(file, Infinity)
    const s = new JsonStore<{ roots: string[] }>(file, { roots: [] })
    vi.restoreAllMocks()
    expect(s.readFailed).toBe(true)
    expect(s.get()).toEqual({ roots: [] })
    expect(s.flush()).toBe(false)
    // 바꿔도 메모리에만 두고 파일은 그대로다
    s.set({ roots: ['E:\\새'] })
    expect(s.get()).toEqual({ roots: ['E:\\새'] })
    expect(s.unsaved).toBe(true)
    expect(s.flush()).toBe(false)
    expect(fs.readFileSync(file, 'utf8')).toBe(before)
    expect(fs.existsSync(file + '.tmp')).toBe(false)
  })

  it('잡힌 게 아닌 오류는 다시 읽지 않지만 역시 쓰지 않는다', () => {
    const file = path.join(tmpDir('json-'), 'c.json')
    fs.writeFileSync(file, '{"a":1}')
    const spy = failRead(file, Infinity, 'EIO')
    const s = new JsonStore(file, {})
    expect(spy).toHaveBeenCalledOnce()
    vi.restoreAllMocks()
    expect(s.readFailed).toBe(true)
    s.set({})
    expect(s.flush()).toBe(false)
    expect(fs.readFileSync(file, 'utf8')).toBe('{"a":1}')
  })

  it('깨진 JSON의 보관 실패면 원본을 보호하고 켤 때 알림에 포함한다', () => {
    vi.useFakeTimers()
    const dir = tmpDir('json-broken-'),
      file = path.join(dir, 'owner.json')
    const before = '{"owner":42,'
    fs.writeFileSync(file, before)
    const copy = vi.spyOn(fs, 'copyFileSync').mockImplementation(() => {
      throw Error('합성 보관 실패')
    })
    const store = new JsonStore(file, { owner: 0 })
    copy.mockRestore()
    try {
      expect(store.readFailed).toBe(true)
      const notices = new StartupNotices()
      notices.add(unreadableNotice(store.readFailed ? [path.basename(file)] : []))
      expect(notices.take()[0]).toContain('owner.json')
      store.set({ owner: 1 })
      store.update((v) => ({ owner: v.owner + 1 }))
      store.saveSoon()
      vi.advanceTimersByTime(60000)
      expect(store.flush()).toBe(false)
      expect(fs.readFileSync(file, 'utf8')).toBe(before)
      expect(fs.readdirSync(dir)).toEqual(['owner.json'])
    } finally {
      store.flush()
      vi.useRealTimers()
    }
  })

  it('없는 파일은 기본값으로 시작하고 평소처럼 쓴다', () => {
    const file = path.join(tmpDir('json-'), 'd.json')
    const s = new JsonStore(file, { n: 1 })
    expect(s.readFailed).toBe(false)
    expect(s.get()).toEqual({ n: 1 })
    s.set({ n: 2 })
    expect(s.flush()).toBe(true)
    expect(s.unsaved).toBe(false)
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ n: 2 })
  })
})

describe('JsonStore 저장 모으기', () => {
  afterEach(() => vi.useRealTimers())
  afterAll(() => cleanTmp())

  it('기본은 300ms, 모으는 시간을 정하면 그만큼 모아서 한 번에 쓰고, flush는 기다리지 않는다', () => {
    vi.useFakeTimers()
    const dir = tmpDir('json-delay-')
    const quick = new JsonStore<Record<string, number>>(path.join(dir, 'quick.json'), {})
    const slow = new JsonStore<Record<string, number>>(path.join(dir, 'slow.json'), {}, undefined, 3000)
    for (const s of [quick, slow]) {
      // 값을 제자리에서 고치고 update로 알려도 된다
      s.update((v) => {
        v.a = 1
        return v
      })
      s.update((v) => {
        v.b = 2
        return v
      })
    }
    vi.advanceTimersByTime(299)
    expect(fs.existsSync(path.join(dir, 'quick.json'))).toBe(false)
    vi.advanceTimersByTime(1)
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'quick.json'), 'utf8'))).toEqual({ a: 1, b: 2 })
    vi.advanceTimersByTime(2600)
    expect(fs.existsSync(path.join(dir, 'slow.json'))).toBe(false)
    vi.advanceTimersByTime(100)
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'slow.json'), 'utf8'))).toEqual({ a: 1, b: 2 })
    // 모으는 중에 flush하면 바로 쓰고, 남은 타이머는 다시 쓰지 않는다
    slow.update((v) => {
      v.c = 3
      return v
    })
    expect(slow.flush()).toBe(true)
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'slow.json'), 'utf8'))).toEqual({ a: 1, b: 2, c: 3 })
    const writes = vi.spyOn(fs, 'renameSync')
    vi.advanceTimersByTime(10_000)
    expect(writes).not.toHaveBeenCalled()
    writes.mockRestore()
  })

  /** 그 파일들을 디스크로 쓴 횟수를 세는 함수 (임시 파일 → 이름 바꾸기). 인수 없이 부르면 첫 파일. 한 시험에서 한 번만 건다. */
  function renames(...files: string[]): (file?: string) => number {
    const real = fs.renameSync
    const seen = new Map(files.map((f) => [f, 0]))
    vi.spyOn(fs, 'renameSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (seen.has(String(to))) seen.set(String(to), seen.get(String(to))! + 1)
      return real(from, to)
    }) as typeof fs.renameSync)
    return (file = files[0]) => seen.get(file) ?? 0
  }

  describe('saveSoon: 모으는 시간이 긴 저장소도 바로 쓸 일은 곧 쓴다', () => {
    afterEach(() => vi.restoreAllMocks())

    it('걸려 있는 타이머가 더 늦으면 당겨서 300ms 뒤에 쓰고, 한 번만 쓴다', () => {
      vi.useFakeTimers()
      const file = path.join(tmpDir('json-soon-'), 'slow.json')
      const s = new JsonStore<Record<string, number>>(file, {}, undefined, 3000)
      const written = renames(file)
      s.update((v) => ({ ...v, a: 1 }))
      vi.advanceTimersByTime(1000)
      expect(written()).toBe(0)
      s.saveSoon()
      vi.advanceTimersByTime(299)
      expect(written()).toBe(0)
      expect(fs.existsSync(file)).toBe(false)
      vi.advanceTimersByTime(1)
      expect(written()).toBe(1)
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ a: 1 })
      // 원래 3초 타이머는 지워져 다시 쓰지 않는다
      vi.advanceTimersByTime(10_000)
      expect(written()).toBe(1)
      expect(vi.getTimerCount()).toBe(0)
    })

    it('당긴 뒤에 더 바뀐 내용도 그 저장에 함께 들어간다', () => {
      vi.useFakeTimers()
      const file = path.join(tmpDir('json-soon-more-'), 'slow.json')
      const s = new JsonStore<Record<string, number>>(file, {}, undefined, 3000)
      const written = renames(file)
      s.update((v) => ({ ...v, a: 1 }))
      s.saveSoon()
      s.update((v) => ({ ...v, b: 2 }))
      vi.advanceTimersByTime(300)
      expect(written()).toBe(1)
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ a: 1, b: 2 })
      vi.advanceTimersByTime(10_000)
      expect(written()).toBe(1)
    })

    it('이미 그보다 이르게 걸린 타이머는 그대로 두고, 되풀이해 불러도 뒤로 밀지 않는다', () => {
      vi.useFakeTimers()
      const dir = tmpDir('json-soon-early-')
      const quick = path.join(dir, 'quick.json')
      const slow = path.join(dir, 'slow.json')
      const a = new JsonStore<Record<string, number>>(quick, {})
      const b = new JsonStore<Record<string, number>>(slow, {}, undefined, 3000)
      const written = renames(quick, slow)
      // 기본 300ms 타이머는 100ms 뒤의 saveSoon(300)(= 400ms 시점)보다 이르다: 300ms 시점에 그대로 쓴다
      a.update((v) => ({ ...v, a: 1 }))
      vi.advanceTimersByTime(100)
      a.saveSoon()
      vi.advanceTimersByTime(199)
      expect(written(quick)).toBe(0)
      vi.advanceTimersByTime(1)
      expect(written(quick)).toBe(1)
      // 되풀이해 불러도 처음 정한 시각에 쓴다 (불러 올 때마다 300ms씩 밀리지 않는다)
      b.update((v) => ({ ...v, a: 1 }))
      b.saveSoon()
      vi.advanceTimersByTime(200)
      b.saveSoon()
      vi.advanceTimersByTime(99)
      expect(written(slow)).toBe(0)
      vi.advanceTimersByTime(1)
      expect(written(slow)).toBe(1)
      // 3초 타이머가 곧 울릴 때 불러도 (3000ms 시점 < 2900 + 300) 그 타이머를 그대로 둔다
      b.update((v) => ({ ...v, b: 2 }))
      vi.advanceTimersByTime(2900)
      b.saveSoon()
      vi.advanceTimersByTime(99)
      expect(written(slow)).toBe(1)
      vi.advanceTimersByTime(1)
      expect(written(slow)).toBe(2)
    })

    it('ms를 정하면 그만큼 뒤에 쓴다. 바뀐 것이 없으면 타이머를 걸지 않는다', () => {
      vi.useFakeTimers()
      const file = path.join(tmpDir('json-soon-ms-'), 'slow.json')
      const s = new JsonStore<Record<string, number>>(file, {}, undefined, 3000)
      const written = renames(file)
      s.saveSoon()
      expect(vi.getTimerCount()).toBe(0)
      s.update((v) => ({ ...v, a: 1 }))
      s.saveSoon(50)
      vi.advanceTimersByTime(49)
      expect(written()).toBe(0)
      vi.advanceTimersByTime(1)
      expect(written()).toBe(1)
      // 쓴 뒤에는 바뀐 것이 없으니 불러도 걸지 않는다
      s.saveSoon()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('읽기에 실패한 파일은 아무것도 하지 않는다 (타이머도 걸지 않고 파일도 쓰지 않는다)', () => {
      vi.useFakeTimers()
      const file = path.join(tmpDir('json-soon-fail-'), 'f.json')
      const before = JSON.stringify({ a: 1 })
      fs.writeFileSync(file, before)
      failRead(file, Infinity, 'EIO')
      const s = new JsonStore<Record<string, number>>(file, {}, undefined, 3000)
      vi.restoreAllMocks()
      expect(s.readFailed).toBe(true)
      const written = renames(file)
      s.update((v) => ({ ...v, b: 2 }))
      s.saveSoon()
      expect(vi.getTimerCount()).toBe(0)
      vi.advanceTimersByTime(10_000)
      expect(written()).toBe(0)
      expect(fs.readFileSync(file, 'utf8')).toBe(before)
    })
  })
})

describe('JsonStore 저장 실패: app.log에 남기고 다시 저장한다', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    setAppLogDir(null)
  })
  afterAll(() => cleanTmp())

  /** app.log를 시험 폴더에 두고 콘솔 출력을 막는다 */
  function logTo(prefix: string): void {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    setAppLogDir(tmpDir(prefix))
  }
  const appLog = () => (fs.existsSync(appLogFile()!) ? fs.readFileSync(appLogFile()!, 'utf8') : '')
  /** app.log에 남은 "저장 실패" 줄 수 */
  const failLines = () =>
    appLog()
      .split('\n')
      .filter((l) => l.includes('[store 저장 실패')).length

  /** file로 이름을 바꾸는 저장(임시 파일 → 이름 바꾸기의 마지막)을 st.fail인 동안 EBUSY로 실패시키고 시도 횟수를 센다 */
  function renameBusy(file: string) {
    const real = fs.renameSync
    const st = { fail: true, attempts: 0 }
    vi.spyOn(fs, 'renameSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (String(to) === file) {
        st.attempts++
        if (st.fail) throw Object.assign(new Error('EBUSY: 흉내'), { code: 'EBUSY' })
      }
      return real(from, to)
    }) as typeof fs.renameSync)
    return st
  }

  it('실패하면 파일 이름과 함께 app.log에 남기고, 2초 뒤 다시 저장해 성공하면 평소로 돌아간다', () => {
    vi.useFakeTimers()
    logTo('json-retry-log-')
    const file = path.join(tmpDir('json-retry-'), 'a.json')
    const s = new JsonStore<{ n: number }>(file, { n: 0 })
    const st = renameBusy(file)
    s.set({ n: 1 })
    vi.advanceTimersByTime(300)
    expect(st.attempts).toBe(1)
    expect(s.unsaved).toBe(true)
    expect(fs.existsSync(file)).toBe(false)
    expect(failLines()).toBe(1)
    expect(appLog()).toContain(file)
    expect(appLog()).toContain('EBUSY')
    // 다음 set이나 끌 때를 기다리지 않고 스스로 다시 저장을 걸어 둔다
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(1999)
    expect(st.attempts).toBe(1)
    st.fail = false
    vi.advanceTimersByTime(1)
    expect(st.attempts).toBe(2)
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ n: 1 })
    expect(s.unsaved).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    // 성공했으니 다시 평소처럼 300ms 모았다가 쓰고, 로그는 더 늘지 않았다
    s.set({ n: 2 })
    vi.advanceTimersByTime(299)
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ n: 1 })
    vi.advanceTimersByTime(1)
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ n: 2 })
    expect(failLines()).toBe(1)
  })

  it('다시 저장할 때는 그새 바뀐 값까지 함께 쓴다', () => {
    vi.useFakeTimers()
    logTo('json-retry-more-')
    const file = path.join(tmpDir('json-retry-more-'), 'a.json')
    const s = new JsonStore<{ n: number }>(file, { n: 0 })
    const st = renameBusy(file)
    s.set({ n: 1 })
    vi.advanceTimersByTime(300)
    expect(st.attempts).toBe(1)
    s.set({ n: 2 })
    st.fail = false
    vi.advanceTimersByTime(2000)
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ n: 2 })
    expect(s.unsaved).toBe(false)
  })

  it('실패가 이어지면 2초, 4초, 8초 … 점점 늘려 1분까지만 늘린다', () => {
    vi.useFakeTimers()
    logTo('json-backoff-')
    const file = path.join(tmpDir('json-backoff-'), 'a.json')
    const s = new JsonStore<{ n: number }>(file, { n: 0 })
    const st = renameBusy(file)
    s.set({ n: 1 })
    vi.advanceTimersByTime(300)
    let tries = 1
    expect(st.attempts).toBe(tries)
    for (const wait of [2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000, 60_000]) {
      vi.advanceTimersByTime(wait - 1)
      expect(st.attempts, `${wait}ms 전`).toBe(tries)
      vi.advanceTimersByTime(1)
      expect(st.attempts, `${wait}ms 뒤`).toBe(++tries)
      expect(s.unsaved).toBe(true)
    }
    // 되살아나면 다음 시도에서 저장된다
    st.fail = false
    vi.advanceTimersByTime(60_000)
    expect(s.unsaved).toBe(false)
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ n: 1 })
  })

  it('계속 실패해도 로그는 연속 실패의 첫 번과 10번마다만 남기고, 성공하면 다음 실패는 다시 남긴다', () => {
    vi.useFakeTimers()
    logTo('json-throttle-')
    const file = path.join(tmpDir('json-throttle-'), 'a.json')
    const s = new JsonStore<{ n: number }>(file, { n: 0 })
    const st = renameBusy(file)
    s.set({ n: 1 })
    vi.advanceTimersByTime(300)
    // 걸린 타이머가 하나씩 울릴 때마다 한 번씩 시도한다 (다시 저장이 걸리지 않으면 여기서 멈춘다)
    for (let i = 0; i < 40 && st.attempts < 25; i++) vi.advanceTimersToNextTimer()
    expect(st.attempts).toBe(25)
    // 시도 1·10·20번만 (25번 실패했는데 3줄)
    expect(failLines()).toBe(3)
    expect(appLog()).toContain('연속 10번째')
    expect(appLog()).toContain('연속 20번째')
    expect(appLog()).not.toContain('연속 25번째')
    // 성공하면 횟수를 처음부터 센다
    st.fail = false
    vi.advanceTimersToNextTimer()
    expect(s.unsaved).toBe(false)
    st.fail = true
    s.set({ n: 2 })
    vi.advanceTimersByTime(300)
    expect(failLines()).toBe(4)
    expect(vi.getTimerCount()).toBe(1)
  })

  it('끌 때처럼 flush()를 직접 불러도 예외 없이 false를 돌려주고, 되살아난 뒤의 flush()는 걸어 둔 다시 저장을 거두고 쓴다', () => {
    vi.useFakeTimers()
    logTo('json-flush-')
    const file = path.join(tmpDir('json-flush-'), 'a.json')
    const s = new JsonStore<{ n: number }>(file, { n: 0 })
    const st = renameBusy(file)
    s.set({ n: 1 })
    expect(s.flush()).toBe(false)
    expect(failLines()).toBe(1)
    expect(vi.getTimerCount()).toBe(1)
    st.fail = false
    expect(s.flush()).toBe(true)
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ n: 1 })
    expect(vi.getTimerCount()).toBe(0)
    // 바뀐 것이 없으면 아무것도 하지 않는다
    const attempts = st.attempts
    vi.advanceTimersByTime(120_000)
    expect(st.attempts).toBe(attempts)
  })

  it('읽기에 실패한 파일은 지금처럼 아무것도 하지 않는다 (시도도, 다시 저장 예약도, 로그도 없다)', () => {
    vi.useFakeTimers()
    const file = path.join(tmpDir('json-nowrite-'), 'f.json')
    fs.writeFileSync(file, '{"a":1}')
    logTo('json-nowrite-log-')
    failRead(file, Infinity, 'EIO')
    const s = new JsonStore<Record<string, number>>(file, {})
    vi.restoreAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(s.readFailed).toBe(true)
    const logged = appLog()
    expect(logged).toContain('store 읽기 실패')
    const st = renameBusy(file)
    s.set({ b: 2 })
    expect(s.flush()).toBe(false)
    vi.advanceTimersByTime(10 * 60_000)
    expect(st.attempts).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    expect(appLog()).toBe(logged)
    expect(fs.readFileSync(file, 'utf8')).toBe('{"a":1}')
  })
})
