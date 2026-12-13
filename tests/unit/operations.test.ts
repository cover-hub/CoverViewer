import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { cleanOperations, OPERATION_LIMIT, type OperationEntry } from '../../src/shared/operations'
import { LOG_MAX } from '../../src/main/appLog'
import { DATA, BACKUP_FILES } from '../../src/main/dataFiles'
import { JsonStore } from '../../src/main/jsonStore'
import { OperationLog } from '../../src/main/operations'
import { fileResultMessage, loggedOperation } from '../../src/main/ipc/operations'
import { canReadOperations, filterOperations, operationRoute, unseenOperations } from '../../src/renderer/src/operationView'
import { cleanTabState } from '../../src/shared/tabState'
import { hashToRoute, routeToHash } from '../../src/renderer/src/router'
import { cleanTmp, tmpDir } from './tmp'

const opened: OperationLog[] = []
function makeLog() {
  const dir = tmpDir('operations-')
  const store = new JsonStore<OperationEntry[]>(path.join(dir, DATA.operations), [], cleanOperations)
  const journal = path.join(dir, DATA.operationJournal)
  const log = new OperationLog(store, journal)
  opened.push(log)
  return { dir, store, journal, log }
}
afterEach(() => {
  vi.restoreAllMocks()
  for (const log of opened.splice(0)) log.close()
  vi.useRealTimers()
})
afterAll(() => cleanTmp())

describe('중요한 작업 결과', () => {
  it('화면은 최근 1000건, 원문은 긴 이유까지 모두 남기며 다시 열어도 이어진다', () => {
    const { store, log, journal } = makeLog()
    for (let i = 0; i < OPERATION_LIMIT + 5; i++) log.add({ level: 'success', source: '시험', message: String(i) })
    const long = '가'.repeat(13000)
    log.add({ level: 'error', source: '저장', message: long, target: 'settings' })
    log.flush()
    expect(log.snapshot().entries).toHaveLength(OPERATION_LIMIT)
    expect(log.snapshot().entries[0].message).toHaveLength(12000)
    const lines = fs
      .readFileSync(journal, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as OperationEntry)
    expect(lines).toHaveLength(OPERATION_LIMIT + 6)
    expect(lines.at(-1)?.message).toBe(long)
    const reopened = new JsonStore<OperationEntry[]>(store.path, [], cleanOperations)
    expect(reopened.get()).toEqual(log.snapshot().entries)
    expect(BACKUP_FILES).toContain(DATA.operations)
  })

  it('명시적인 같은 실패·재시도 결과도 모두 남기고 원문은 100MB 상한에서 돈다', () => {
    const { log, journal } = makeLog()
    log.add({ level: 'error', source: '평점', message: '같은 오류' })
    log.add({ level: 'error', source: '평점', message: '같은 오류' })
    expect(log.snapshot().entries).toHaveLength(2)
    const real = fs.statSync
    vi.spyOn(fs, 'statSync').mockImplementation(((file: fs.PathLike, options?: never) => {
      const st = real(file, options) as fs.Stats
      if (file === journal) st.size = LOG_MAX + 1
      return st
    }) as typeof fs.statSync)
    log.add({ level: 'success', source: '평점', message: '재시도 성공' })
    expect(fs.readFileSync(`${journal}.1`, 'utf8').trim().split('\n')).toHaveLength(2)
    expect(JSON.parse(fs.readFileSync(journal, 'utf8')).message).toBe('재시도 성공')
  })

  it('저장 실패·자동 회복은 현재 문제와 각각 한 번의 결과로 알린다', () => {
    const { dir, log } = makeLog()
    log.watchStores(dir)
    const file = path.join(dir, 'record.json')
    const record = new JsonStore(file, { n: 0 })
    record.set({ n: 1 })
    const real = fs.renameSync
    const blocked = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === file) throw new Error('시험 저장 실패')
      return real(from, to)
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(record.flush()).toBe(false)
    expect(record.flush()).toBe(false)
    expect(log.snapshot().issues).toHaveLength(1)
    expect(log.snapshot().entries).toHaveLength(1)
    expect(log.snapshot().entries[0]).toMatchObject({ source: '기록 저장', level: 'error' })
    blocked.mockRestore()
    expect(record.flush()).toBe(true)
    expect(log.snapshot().issues).toHaveLength(0)
    expect(log.snapshot().entries[0]).toMatchObject({ level: 'success' })
    expect(log.snapshot().entries).toHaveLength(2)
  })

  it('이미 못 읽은 기록과 나중에 깨진 기록을 표시하고 그 원본을 덮어쓰지 않는다', () => {
    const { dir, log } = makeLog()
    const file = path.join(dir, 'unreadable.json')
    fs.writeFileSync(file, '{"original":true}')
    const real = fs.readFileSync
    const blocked = vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, options?: never) => {
      if (p === file) throw Object.assign(new Error('시험 읽기 실패'), { code: 'EIO' })
      return real(p, options)
    }) as typeof fs.readFileSync)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const record = new JsonStore(file, {})
    blocked.mockRestore()
    log.watchStores(dir)
    expect(log.snapshot().issues[0].message).toContain('unreadable.json')
    record.set({ changed: true })
    expect(record.flush()).toBe(false)
    expect(fs.readFileSync(file, 'utf8')).toBe('{"original":true}')
    const broken = path.join(dir, 'broken.json')
    fs.writeFileSync(broken, '{broken')
    new JsonStore(broken, {})
    expect(log.snapshot().issues.some((issue) => issue.message.includes('내용을 해석하지 못해'))).toBe(true)
  })

  it('로그 자체의 JSON·원문 실패는 재귀하지 않고 회복·종료 때 구독도 정리한다', () => {
    const { dir, store, journal, log } = makeLog()
    log.watchStores(dir)
    log.add({ level: 'success', source: '시험', message: '첫 결과' })
    const realRename = fs.renameSync
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === store.path) throw new Error('로그 JSON 실패')
      return realRename(from, to)
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(store.flush()).toBe(false)
    expect(log.snapshot().entries).toHaveLength(1)
    expect(log.snapshot().issues).toHaveLength(1)
    rename.mockRestore()
    store.flush()
    expect(log.snapshot().issues).toHaveLength(0)
    const realAppend = fs.appendFileSync
    const append = vi.spyOn(fs, 'appendFileSync').mockImplementation((file, data, options) => {
      if (file === journal) throw new Error('원문 실패')
      return realAppend(file, data, options)
    })
    log.add({ level: 'success', source: '시험', message: '둘째 결과' })
    expect(log.snapshot().issues[0].key).toBe('journal')
    expect(log.snapshot().entries).toHaveLength(2)
    append.mockRestore()
    log.add({ level: 'success', source: '시험', message: '셋째 결과' })
    expect(log.snapshot().issues).toHaveLength(0)
    log.close()
    fs.writeFileSync(path.join(dir, 'after-close.json'), '{bad')
    new JsonStore(path.join(dir, 'after-close.json'), {})
    expect(log.snapshot().issues).toHaveLength(0)
  })

  it('상태 알림은 모아서 보내고 마지막 작업 결과까지 종료 시 저장한다', () => {
    vi.useFakeTimers()
    const { log, store } = makeLog()
    const emit = vi.fn()
    log.setChanged(emit)
    for (let i = 0; i < 3; i++) log.add({ level: 'info', source: '평점 예약', message: String(i) })
    vi.advanceTimersByTime(300)
    expect(emit).toHaveBeenCalledTimes(1)
    log.add({ level: 'warning', source: '평점 예약', message: '앱을 닫을 때까지 바꾸지 못했습니다' })
    log.close()
    expect(JSON.parse(fs.readFileSync(store.path, 'utf8'))[0].message).toContain('앱을 닫을 때까지')
    vi.advanceTimersByTime(1000)
    expect(emit).toHaveBeenCalledTimes(1)
  })
})

describe('결과 기록은 기존 작업과 안전 확인을 바꾸지 않음', () => {
  it('작업 인수·결과·원래 예외·취소를 보존한다', async () => {
    const { log } = makeLog()
    const run = vi.fn((id: string) => ({ id }))
    const wrapped = loggedOperation(log, '검수', 'review', run, (result) => ({ level: 'success', message: result.id }))
    await expect(wrapped('chosen-file')).resolves.toEqual({ id: 'chosen-file' })
    expect(run).toHaveBeenCalledExactlyOnceWith('chosen-file')
    expect(log.snapshot().entries[0]).toMatchObject({ source: '검수', target: 'review' })
    const error = new Error('원래 파일 오류')
    await expect(
      loggedOperation(log, '평점', 'works', () => {
        throw error
      })(),
    ).rejects.toBe(error)
    const count = log.snapshot().entries.length
    await expect(
      loggedOperation(
        log,
        '저장',
        'settings',
        () => null,
        (r) => (r ? { level: 'success', message: '완료' } : null),
      )(),
    ).resolves.toBeNull()
    expect(log.snapshot().entries).toHaveLength(count)
  })

  it('로그나 요약 만들기가 실패해도 성공한 작업을 실패로 바꾸거나 원래 오류를 가리지 않는다', async () => {
    const { log } = makeLog()
    vi.spyOn(log, 'add').mockImplementation(() => {
      throw new Error('로그 실패')
    })
    const result = { trashed: 1 }
    await expect(
      loggedOperation(
        log,
        '휴지통',
        'works',
        async () => result,
        () => ({ level: 'success', message: '완료' }),
      )(),
    ).resolves.toBe(result)
    const error = new Error('파일 실패')
    await expect(
      loggedOperation(log, '휴지통', 'works', () => {
        throw error
      })(),
    ).rejects.toBe(error)
    await expect(
      loggedOperation(
        log,
        '검수',
        'review',
        () => result,
        () => {
          throw new Error('요약 실패')
        },
      )(),
    ).resolves.toBe(result)
  })

  it('일부 파일 실패와 경고를 요약에 함께 남긴다', () => {
    expect(fileResultMessage('영상 1개', { failed: [{ name: '가짜.mp4', reason: '사용 중' }], warnings: ['자막 유지'] })).toEqual({
      level: 'error',
      message: '영상 1개\n가짜.mp4: 사용 중\n자막 유지',
    })
    expect(fileResultMessage('완료', { warnings: ['경고'] }).level).toBe('warning')
    expect(fileResultMessage('완료', {}).level).toBe('success')
  })
})

describe('로그 화면의 순수 계산과 상태 복원', () => {
  const entry: OperationEntry = { id: '1', at: 1, level: 'error', source: '평점', message: 'FILE.mp4 사용 중', target: 'works' }
  it('깨진 목록·날짜·종류를 버리고 항목 수와 글자 수를 제한한다', () => {
    expect(cleanOperations(null)).toEqual([])
    expect(cleanOperations([entry, { ...entry, at: Infinity }, { ...entry, at: 1e20 }, { ...entry, at: -1 }, { ...entry, level: 'oops' }])).toEqual([entry])
    const list = cleanOperations(
      Array.from({ length: OPERATION_LIMIT + 10 }, () => ({ ...entry, id: 'x'.repeat(200), source: 'x'.repeat(200), message: 'x'.repeat(13000), target: 'unknown' })),
    )
    expect(list).toHaveLength(OPERATION_LIMIT)
    expect(list[0]).toMatchObject({ id: 'x'.repeat(100), source: 'x'.repeat(100), message: 'x'.repeat(12000) })
    expect(list[0].target).toBeUndefined()
  })

  it('종류와 여러 낱말로 찾고 읽지 않은 실패·주의만 센다', () => {
    const list = [entry, { ...entry, id: '2', at: 3, level: 'success' as const }]
    expect(filterOperations(list, 'error', 'file 평점')).toEqual([entry])
    expect(filterOperations(list, 'all', '없음')).toEqual([])
    expect(unseenOperations(list, 0)).toBe(1)
    expect(unseenOperations(list, 1)).toBe(0)
  })

  it('PIN 잠금 뒤의 마지막 로그 화면과 숨긴 로그 화면은 읽음 처리하지 않는다', () => {
    expect(canReadOperations(true, true)).toBe(false)
    expect(canReadOperations(false, false)).toBe(false)
    expect(canReadOperations(false, true)).toBe(false)
    expect(canReadOperations(true, false)).toBe(true)
  })

  it('재시도는 기존 작업 화면으로 이동만 하며 로그 탭도 상태·주소를 되살린다', () => {
    expect(operationRoute('works')).toEqual({ name: 'videos', tab: 'works' })
    expect(operationRoute('review')).toEqual({ name: 'videos', tab: 'review' })
    expect(operationRoute('folders')).toEqual({ name: 'videos', tab: 'folders' })
    expect(operationRoute('settings')).toEqual({ name: 'settings' })
    expect(operationRoute('library')).toEqual({ name: 'library', tab: 'all' })
    expect(hashToRoute('#/operations')).toEqual({ name: 'operations' })
    expect(routeToHash({ name: 'operations' })).toBe('#/operations')
    const state = {
      version: 1,
      section: 'operations',
      routes: { operations: '#/operations' },
      views: { operations: { filter: 'error', query: '파일', page: 2, 'scroll:#/operations': { top: 400, left: 0 } } },
    }
    expect(cleanTabState(state)).toEqual(state)
  })
})
