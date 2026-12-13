// 저장 실패를 app.log에 남기되 넘치지 않게: FailureLog(연속 실패의 첫 번과 10번마다), 번역 제목 DB 저장(TitleStore.flush),
// 재생 로그(PlayLog)의 덧붙이기·줄이기. 동작은 그대로(쓰지 못한 것은 남겨 다음에 다시 쓴다)이고 로그만 더한다.
import fs from 'node:fs'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { appLogFile, setAppLogDir } from '../../src/main/appLog'
import { FailureLog } from '../../src/main/failureLog'
import { TitleStore } from '../../src/main/translate/store'
import { PlayLog, type PlayLogEntry } from '../../src/main/videos/plays'
import { cleanTmp, tmpDir } from './tmp'

afterAll(() => cleanTmp())
afterEach(() => {
  vi.restoreAllMocks()
  setAppLogDir(null)
})

/** app.log를 시험 폴더에 두고 콘솔 출력을 막는다 */
function logTo(prefix: string): void {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setAppLogDir(tmpDir(prefix))
}
const appLog = () => (fs.existsSync(appLogFile()!) ? fs.readFileSync(appLogFile()!, 'utf8') : '')
/** app.log에서 이 글이 들어간 줄 수 */
const count = (text: string) =>
  appLog()
    .split('\n')
    .filter((l) => l.includes(text)).length

describe('FailureLog: 연속 실패는 첫 번과 every번째마다만 남긴다', () => {
  it('첫 번은 그대로, 두 번째부터는 "(연속 n번째)"를 붙여 10번마다 남기고, 성공하면 처음부터 센다', () => {
    logTo('failurelog-')
    const f = new FailureLog()
    const logged: boolean[] = []
    for (let i = 0; i < 25; i++) logged.push(f.fail('저장 실패: a.json', new Error(`boom ${i + 1}`)))
    expect(f.count).toBe(25)
    expect(logged.flatMap((l, i) => (l ? [i + 1] : []))).toEqual([1, 10, 20])
    expect(count('저장 실패: a.json')).toBe(3)
    expect(appLog()).toContain('[저장 실패: a.json] Error: boom 1')
    expect(appLog()).toContain('[저장 실패: a.json (연속 10번째)] Error: boom 10')
    expect(appLog()).toContain('[저장 실패: a.json (연속 20번째)] Error: boom 20')
    f.ok()
    expect(f.count).toBe(0)
    expect(f.fail('저장 실패: a.json', 'again')).toBe(true)
    expect(count('저장 실패: a.json')).toBe(4)
  })

  it('간격은 정할 수 있고, 성공만 알려도 아무것도 남기지 않는다. app.log가 없어도 예외를 던지지 않는다', () => {
    logTo('failurelog-every-')
    const f = new FailureLog(3)
    f.ok()
    expect(appLog()).toBe('')
    for (let i = 0; i < 7; i++) f.fail('x', 'e')
    expect(count('[x')).toBe(3) // 1, 3, 6
    setAppLogDir(null)
    expect(() => f.fail('x', new Error('no dir'))).not.toThrow()
  })
})

describe('번역 제목 DB 저장 실패 (TitleStore.flush)', () => {
  /** DB 쓰기를 failing인 동안 실패시킨다 (BEGIN이 던진다) */
  function breakDb(store: TitleStore) {
    const db = (store as unknown as { db: DatabaseSync }).db
    return vi.spyOn(db, 'exec').mockImplementation(() => {
      throw new Error('disk I/O error: 흉내')
    })
  }

  it('app.log에 남기고(연속 실패는 첫 번과 10번마다) 쓰려던 행은 남겨 두었다가 되살아나면 쓴다', () => {
    logTo('titles-fail-')
    const store = new TitleStore(path.join(tmpDir('titles-fail-'), 'titles.db'))
    try {
      const spy = breakDb(store)
      store.put({ code: 'ABC-001', h: 1, ko: '제목', how: 1 })
      for (let i = 0; i < 12; i++) store.flush()
      // 12번 실패했는데 1·10번만
      expect(count('[titles 저장 실패')).toBe(2)
      expect(appLog()).toContain('disk I/O error')
      expect(appLog()).toContain('연속 10번째')
      // 동작은 그대로: 행을 잃지 않고, 되살아나면 쓴다
      spy.mockRestore()
      store.flush()
      expect(store.get('ABC-001')?.ko).toBe('제목')
      expect(count('[titles 저장 실패')).toBe(2)
      // 성공했으니 다음 실패는 다시 남는다
      const again = breakDb(store)
      store.put({ code: 'ABC-002', h: 2, ko: '둘', how: 1 })
      store.flush()
      expect(count('[titles 저장 실패')).toBe(3)
      again.mockRestore()
      store.flush()
      expect(store.get('ABC-002')?.ko).toBe('둘')
    } finally {
      store.close()
    }
  })
})

describe('재생 로그 쓰기 실패 (PlayLog)', () => {
  const play = (at: number): PlayLogEntry => ({ kind: 'play', at, key: 'A', code: 'A', name: 'A.mp4', size: 8, root: 'r1' })
  const lines = (file: string) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)

  it('덧붙이지 못하면 app.log에 남기고(연속 실패는 첫 번과 10번마다) 쓰지 못한 줄은 다음에 함께 쓴다', () => {
    logTo('plays-fail-')
    const file = path.join(tmpDir('plays-fail-'), 'plays.jsonl')
    const log = new PlayLog(file)
    const real = fs.appendFileSync
    let fail = true
    vi.spyOn(fs, 'appendFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, data: string | Uint8Array, o?: never) => {
      if (fail && p === file) throw Object.assign(new Error('EBUSY: 흉내'), { code: 'EBUSY' })
      return real(p, data, o)
    }) as typeof fs.appendFileSync)
    for (let i = 1; i <= 12; i++) log.add(play(i))
    expect(fs.existsSync(file)).toBe(false)
    expect(count('[plays 쓰기 실패')).toBe(2)
    expect(appLog()).toContain(file)
    // 동작은 그대로: 되살아나면 쌓인 줄을 모두 쓴다
    fail = false
    log.add(play(13))
    expect(lines(file).map((l) => JSON.parse(l).at)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])
    expect(count('[plays 쓰기 실패')).toBe(2)
    // 성공했으니 다음 실패는 다시 남는다
    fail = true
    log.add(play(14))
    expect(count('[plays 쓰기 실패')).toBe(3)
  })

  it('줄이지 못해도(임시 파일 이름 바꾸기 실패) 덧붙이고, app.log에는 연속 실패의 첫 번과 10번마다만 남긴다', () => {
    logTo('plays-rewrite-')
    const file = path.join(tmpDir('plays-rewrite-'), 'plays.jsonl')
    // 두 번째 줄부터 늘 줄이려 든다
    const log = new PlayLog(file, { max: 1, keep: 1 })
    const real = fs.renameSync
    vi.spyOn(fs, 'renameSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (String(to) === file) throw Object.assign(new Error('EBUSY: 흉내'), { code: 'EBUSY' })
      return real(from, to)
    }) as typeof fs.renameSync)
    for (let i = 1; i <= 12; i++) log.add(play(i))
    // 줄이기는 11번 실패했는데 1·10번만
    expect(count('[plays 줄이기 실패')).toBe(2)
    // 덧붙이기는 그대로 되고 있다
    expect(lines(file).map((l) => JSON.parse(l).at)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(count('[plays 쓰기 실패')).toBe(0)
  })

  it('읽지 못한 로그는 app.log에 남기고(예외 없이) 줄이려고 다시 쓰지 않는다', () => {
    logTo('plays-read-')
    const file = path.join(tmpDir('plays-read-'), 'plays.jsonl')
    fs.writeFileSync(file, JSON.stringify(play(1)) + '\n')
    const real = fs.readFileSync
    vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, o?: never) => {
      if (p === file) throw Object.assign(new Error('EIO: 흉내'), { code: 'EIO' })
      return real(p, o)
    }) as typeof fs.readFileSync)
    const log = new PlayLog(file, { max: 1, keep: 1 })
    expect(log.entries()).toEqual([])
    expect(count('[plays 읽기 실패')).toBe(1)
    log.add(play(2))
    log.add(play(3))
    vi.restoreAllMocks()
    // 진짜 로그는 덮어쓰지 않고 덧붙이기만 했다
    expect(lines(file).map((l) => JSON.parse(l).at)).toEqual([1, 2, 3])
  })
})
