// 관심 작품 정보 변경: 사본 견주기(catalog/watch.ts)·요약 글(@shared/watchText)·화면 글(watchView.ts)과,
// 합성한 작은 덤프 두 개로 CatalogService가 업데이트 전후 사본을 떠 견주는 흐름 (가져오기 성공·실패·바꿔 끼우기 실패·켤 때 이어 견주기).
// 네트워크는 쓰지 않는다 (importFile로 tests/.tmp의 가짜 덤프만 가져온다).
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import type { Worker } from 'node:worker_threads'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { CatalogStatus, WatchWork } from '@shared/types'
import { changeLabel, watchSummary, watchSummaryText } from '@shared/watchText'
import { cleanCatalogState, EMPTY_CATALOG_STATE, type CatalogState } from '../../src/main/catalog/checkSchedule'
import type { WatchItem } from '../../src/main/catalog/query/watch'
import { CatalogService, type WatchInterest } from '../../src/main/catalog/service'
import { cleanWatchState, compareWatch, diffItem, EMPTY_WATCH, watchTargets, type WatchState } from '../../src/main/catalog/watch'
import { answer, createCatalogMethods, type WorkerRequest } from '../../src/main/catalog/workerMethods'
import { JsonStore } from '../../src/main/jsonStore'
import { changeValue, filterWatch, watchHeadText } from '../../src/renderer/src/watchView'
import { copy, row, video, VIDEO_COLS, writeDump } from './importFixture'
import { cleanTmp, tmpDir } from './tmp'

vi.mock('../../src/main/appLog', async (original) => ({ ...(await original<typeof import('../../src/main/appLog')>()), logError: vi.fn() }))

afterAll(() => cleanTmp())

const item = (code: string, patch: Partial<WatchItem> = {}): WatchItem => ({
  code,
  date: '2026-10-01',
  title: `${code} 題名`,
  runtime: 120,
  actresses: [],
  series: null,
  label: [1, 'レーベル'],
  directors: [],
  ...patch,
})

describe('사본 견주기 (순수)', () => {
  it('발매일·제목·수록 시간의 변경, 비어 있던 칸이 채워지면 보완, 배우는 예전 배우가 남고 더해지면 보완·바뀌면 변경', () => {
    expect(diffItem(item('A-1'), item('A-1'))).toEqual([])
    expect(diffItem(item('A-1'), item('A-1', { date: '2026-11-01', runtime: 150 }))).toEqual([
      { field: 'date', filled: false, before: '2026-10-01', after: '2026-11-01' },
      { field: 'runtime', filled: false, before: '120분', after: '150분' },
    ])
    expect(diffItem(item('A-1', { date: null, runtime: null }), item('A-1'))).toEqual([
      { field: 'date', filled: true, before: null, after: '2026-10-01' },
      { field: 'runtime', filled: true, before: null, after: '120분' },
    ])
    expect(
      diffItem(
        item('A-1', { actresses: [[1, 'あい']] }),
        item('A-1', {
          actresses: [
            [1, 'あい'],
            [2, 'びい'],
          ],
        }),
      ),
    ).toEqual([{ field: 'actresses', filled: true, before: 'あい', after: 'あい · びい' }])
    expect(diffItem(item('A-1', { actresses: [[1, 'あい']] }), item('A-1', { actresses: [[2, 'びい']] }))[0]).toMatchObject({ field: 'actresses', filled: false })
    // 순서·이름만 바뀐 것은 같은 사람들이다
    expect(
      diffItem(
        item('A-1', {
          actresses: [
            [1, 'あい'],
            [2, 'び'],
          ],
        }),
        item('A-1', {
          actresses: [
            [2, 'びい'],
            [1, 'あい'],
          ],
        }),
      ),
    ).toEqual([])
    expect(diffItem(item('A-1'), item('A-1', { series: [5, 'シリーズ'], label: [2, '別レーベル'] }))).toEqual([
      { field: 'series', filled: true, before: null, after: 'シリーズ' },
      { field: 'label', filled: false, before: 'レーベル', after: '別レーベル' },
    ])
  })

  it('견주기: 바뀐 작품만, 새 데이터에 없으면 "빠짐", 관심인 까닭을 붙인다. 바꾸기 전에 없던 품번(새 작품)은 넣지 않는다', () => {
    const before = {
      importedAt: '1',
      dumpDate: '2026-10-06',
      items: [item('A-1'), item('A-2'), item('A-3')],
      why: { 'A-1': ['library' as const], 'A-3': ['owned' as const, 'follow' as const] },
    }
    const r = compareWatch(before, [item('A-1', { date: '2026-12-01' }), item('A-2'), item('NEW-1')], 1000, '2026-10-13')
    expect(r).toMatchObject({ at: 1000, fromDump: '2026-10-06', toDump: '2026-10-13', watched: 3, seen: false })
    expect(r.works).toEqual([
      { code: 'A-1', title: 'A-1 題名', why: ['library'], changes: [{ field: 'date', filled: false, before: '2026-10-01', after: '2026-12-01' }] },
      { code: 'A-3', title: 'A-3 題名', why: ['owned', 'follow'], changes: [{ field: 'removed', filled: false, before: 'A-3 題名', after: null }] },
    ])
  })

  it('관심 작품 모으기: 같은 품번은 한 번(까닭은 모두), 보관함 → 내 영상 → 팔로우 순으로 상한까지', () => {
    const m = watchTargets({ library: ['A-1', ''], owned: ['A-1', 'B-1'], follow: ['C-1', 'B-1'] })
    expect([...m]).toEqual([
      ['A-1', ['library', 'owned']],
      ['B-1', ['owned', 'follow']],
      ['C-1', ['follow']],
    ])
    expect([...watchTargets({ library: ['A-1'], owned: ['B-1'], follow: ['C-1'] }, 2).keys()]).toEqual(['A-1', 'B-1'])
  })

  it('파일 읽기: 모양이 맞는 것만 남기고 망가진 값은 버린다', () => {
    expect(cleanWatchState(null)).toEqual(EMPTY_WATCH)
    const s = cleanWatchState({
      before: { importedAt: '1', dumpDate: null, items: [item('A-1'), { code: 5 }, null], why: { 'A-1': ['library', 'nope'] } },
      report: {
        at: 5,
        works: [
          { code: 'A-1', title: null, why: ['owned'], changes: [{ field: 'date', before: 'x', after: 'y' }, { field: 'bad' }] },
          { code: 'B-1', changes: [] },
        ],
        seen: true,
      },
    })
    expect(s.before?.items.map((i) => i.code)).toEqual(['A-1'])
    expect(s.before?.why).toEqual({ 'A-1': ['library'] })
    expect(s.report).toEqual({
      at: 5,
      fromDump: null,
      toDump: null,
      watched: 1,
      works: [{ code: 'A-1', title: null, why: ['owned'], changes: [{ field: 'date', filled: false, before: 'x', after: 'y' }] }],
      seen: true,
    })
  })
})

describe('요약·화면 글', () => {
  const works: WatchWork[] = [
    {
      code: 'A-1',
      title: null,
      why: [],
      changes: [
        { field: 'actresses', filled: true, before: null, after: 'あい' },
        { field: 'date', filled: false, before: '1', after: '2' },
      ],
    },
    { code: 'A-2', title: null, why: [], changes: [{ field: 'date', filled: false, before: '1', after: '3' }] },
    { code: 'A-3', title: null, why: [], changes: [{ field: 'removed', filled: false, before: 't', after: null }] },
  ]
  it('"발매일 변경 2 · 배우 정보 보완 1"처럼 종류마다 작품 수 (칸 순서, 변경이 보완보다 먼저)', () => {
    expect(changeLabel({ field: 'series', filled: true })).toBe('시리즈 보완')
    expect(watchSummary(works)).toEqual([
      { label: '발매일 변경', count: 2 },
      { label: '배우 정보 보완', count: 1 },
      { label: '작품 데이터에서 빠짐', count: 1 },
    ])
    expect(watchSummaryText(works)).toBe('발매일 변경 2 · 배우 정보 보완 1 · 작품 데이터에서 빠짐 1')
    expect(watchSummaryText([])).toBe('')
  })
  it('종류로 거르기·값 글·머리 글', () => {
    expect(filterWatch(works, '발매일 변경').map((w) => w.code)).toEqual(['A-1', 'A-2'])
    expect(filterWatch(works, null)).toHaveLength(3)
    expect(changeValue(null)).toBe('(없음)')
    expect(watchHeadText({ fromDump: '2026-10-06', toDump: '2026-10-13', watched: 1820, works })).toBe('2026-10-06 → 2026-10-13 데이터 · 관심 작품 1,820편 중 3편')
    expect(watchHeadText({ fromDump: null, toDump: null, watched: 2, works: [] })).toBe('관심 작품 2편 중 0편')
  })
})

// ---------- CatalogService: 합성 덤프 두 개 ----------

/** 같은 스레드에서 도는 가짜 워커 (WorkerClient와 같은 메시지 형식) */
function inlineWorker(): Worker {
  const em = new EventEmitter() as EventEmitter & { postMessage(m: unknown): void; terminate(): Promise<number> }
  const methods = createCatalogMethods((progress) => em.emit('message', { type: 'progress', progress }))
  em.postMessage = (m: unknown) => void setImmediate(() => void answer(methods, m as WorkerRequest, (reply) => em.emit('message', reply)))
  em.terminate = async () => {
    methods.close()
    return 0
  }
  return em as unknown as Worker
}

const ACTRESS_COLS = ['id', 'name_romaji', 'image_url', 'name_kanji', 'name_kana']
const CAST_COLS = ['content_id', 'actress_id', 'ordinality', 'release_date']

/** 업데이트 전: SSIS-001(배우 없음)·002(あい)·003·004, 팔로우할 배우 びい(2)의 최근 작품 FOLO-001 */
function dumpBefore(): string {
  return (
    copy('derived_actress', ACTRESS_COLS, [row(1, 'Ai', null, 'あい', 'あい'), row(2, 'Bii', null, 'びい', 'びい')]) +
    copy('derived_video', VIDEO_COLS, [
      video('ssis00001', 'SSIS-001', '一本目', '2021-02-19', 2, 'digital'),
      video('ssis00002', 'SSIS-002', '二本目', '2021-02-20', 2, 'digital'),
      video('ssis00003', 'SSIS-003', '三本目', '2021-02-21', 2, 'digital'),
      video('ssis00004', 'SSIS-004', '四本目', '2021-02-22', 2, 'digital'),
      video('folo00001', 'FOLO-001', 'フォロー', '2099-01-10', 2, 'digital'),
      video('folo00002', 'FOLO-002', '昔の作品', '2001-01-10', 2, 'digital'),
    ]) +
    copy('derived_video_actress', CAST_COLS, [row('ssis00002', 1, 1, null), row('folo00001', 2, 1, null), row('folo00002', 2, 1, null)])
  )
}

/** 업데이트 뒤: 001 발매일 변경·배우 보완, 003 빠짐, 004(관심 아님) 바뀜, 005 새로, FOLO-001 발매 연기, FOLO-002(오래됨, 견주지 않음) 바뀜 */
function dumpAfter(): string {
  return (
    copy('derived_actress', ACTRESS_COLS, [row(1, 'Ai', null, 'あい', 'あい'), row(2, 'Bii', null, 'びい', 'びい')]) +
    copy('derived_video', VIDEO_COLS, [
      video('ssis00001', 'SSIS-001', '一本目', '2021-03-01', 2, 'digital'),
      video('ssis00002', 'SSIS-002', '二本目', '2021-02-20', 2, 'digital'),
      video('ssis00004', 'SSIS-004', '四本目', '2022-01-01', 2, 'digital'),
      video('ssis00005', 'SSIS-005', '五本目', '2021-02-23', 2, 'digital'),
      video('folo00001', 'FOLO-001', 'フォロー', '2099-02-10', 2, 'digital'),
      video('folo00002', 'FOLO-002', '昔の作品', '2001-02-10', 2, 'digital'),
    ]) +
    copy('derived_video_actress', CAST_COLS, [row('ssis00001', 1, 1, null), row('ssis00002', 1, 1, null), row('folo00001', 2, 1, null), row('folo00002', 2, 1, null)])
  )
}

const INTEREST: WatchInterest = { library: ['SSIS-001'], owned: ['SSIS-002', 'SSIS-003'], follows: [{ kind: 'actress', id: 2 }] }

async function setup(prefix: string, interest: WatchInterest = INTEREST) {
  const dir = tmpDir(prefix)
  const statuses: CatalogStatus[] = []
  const state = new JsonStore<CatalogState>(path.join(dir, 'catalog-state.json'), EMPTY_CATALOG_STATE, cleanCatalogState)
  const watch = new JsonStore<WatchState>(path.join(dir, 'catalog-watch.json'), EMPTY_WATCH, cleanWatchState)
  const svc = new CatalogService(dir, inlineWorker, state, (s) => statuses.push(s))
  svc.setWatch(watch, () => interest)
  await svc.open()
  await svc.importFile(writeDump(dir, dumpBefore(), 'r18dotdev_dump_2026-10-06.sql.gz'))
  expect(svc.isReady).toBe(true)
  // 처음 가져올 때는 견줄 예전 데이터가 없다
  expect(watch.get()).toEqual(EMPTY_WATCH)
  const done = () => statuses.at(-1)?.job
  const close = async () => {
    await svc.close()
    watch.flush()
    state.flush()
  }
  return { dir, svc, watch, done, close }
}

describe('CatalogService: 업데이트 전후 사본 견주기 (합성 덤프 두 개)', () => {
  afterEach(() => vi.restoreAllMocks())

  it('바꾸기 전 관심 작품(보관함·내 영상·팔로우 배우의 최근 작품)을 떠 두고 바꾼 뒤 견준다. 새 작품·관심 밖·오래된 팔로우 작품은 넣지 않는다', async () => {
    const { dir, svc, watch, done, close } = await setup('watch-ok-')
    await svc.importFile(writeDump(dir, dumpAfter(), 'r18dotdev_dump_2026-10-13.sql.gz'))
    const r = watch.get().report!
    expect(watch.get().before).toBeNull()
    expect(r).toMatchObject({ fromDump: '2026-10-06', toDump: '2026-10-13', watched: 4, seen: false })
    expect(r.works).toEqual([
      {
        code: 'SSIS-001',
        title: '一本目',
        why: ['library'],
        changes: [
          { field: 'date', filled: false, before: '2021-02-19', after: '2021-03-01' },
          { field: 'actresses', filled: true, before: null, after: 'あい' },
        ],
      },
      { code: 'SSIS-003', title: '三本目', why: ['owned'], changes: [{ field: 'removed', filled: false, before: '三本目', after: null }] },
      { code: 'FOLO-001', title: 'フォロー', why: ['follow'], changes: [{ field: 'date', filled: false, before: '2099-01-10', after: '2099-02-10' }] },
    ])
    // 끝난 글에 팔로우 새 작품과 따로 알린다
    expect(done()).toMatchObject({ phase: 'done', message: expect.stringContaining('관심 작품 정보 변경: 발매일 변경 2 · 배우 정보 보완 1 · 작품 데이터에서 빠짐 1') })
    expect(svc.watchReport()).toEqual(r)
    expect(svc.markWatchSeen()?.seen).toBe(true)
    expect(svc.watchReport()?.seen).toBe(true)
    // 전체 데이터를 두 벌 두지 않는다: 기록 파일은 작은 사본·결과 하나뿐
    await close()
    expect(fs.statSync(path.join(dir, 'catalog-watch.json')).size).toBeLessThan(4000)
  })

  it('가져오기가 실패하면 사본을 뜨지 않고 결과도 바꾸지 않는다', async () => {
    const { dir, svc, watch, done, close } = await setup('watch-fail-')
    await svc.importFile(writeDump(dir, dumpAfter(), 'r18dotdev_dump_2026-10-13.sql.gz'))
    const report = watch.get().report
    const bad = path.join(dir, 'r18dotdev_dump_2026-10-20.sql.gz')
    fs.writeFileSync(bad, 'not a gzip dump')
    await svc.importFile(bad)
    expect(done()?.phase).toBe('error')
    expect(watch.get()).toEqual({ before: null, report })
    await close()
  })

  it('바꿔 끼우기(이름 바꾸기)가 실패하면 원래 데이터를 다시 열고, 사본만 버리고 결과는 그대로 둔다', async () => {
    const { dir, svc, watch, done, close } = await setup('watch-swap-')
    const real = fs.renameSync
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(from).endsWith('catalog.next.db')) throw Object.assign(new Error('EBUSY: 잡혀 있음'), { code: 'EBUSY' })
      return real(from, to)
    })
    await svc.importFile(writeDump(dir, dumpAfter(), 'r18dotdev_dump_2026-10-13.sql.gz'))
    expect(done()?.phase).toBe('error')
    expect(svc.isReady).toBe(true)
    expect(watch.get()).toEqual(EMPTY_WATCH)
    await close()
  })

  it('켤 때: 바꾸다 꺼져 사본만 남았으면 지금 데이터와 견주고, 사본을 뜬 데이터 그대로면 사본만 버린다', async () => {
    const { svc, watch, close } = await setup('watch-recover-')
    const current = svc.status().importedAt
    // 지금 데이터에서 뜬 사본 (= 바꾸지 못함): 버린다
    watch.set({ before: { importedAt: String(current), dumpDate: '2026-10-06', items: [item('SSIS-001')], why: {} }, report: null })
    await svc.recoverWatch()
    expect(watch.get()).toEqual(EMPTY_WATCH)
    // 다른(예전) 데이터에서 뜬 사본: 지금 데이터와 견준다
    watch.set({
      before: {
        importedAt: 'old',
        dumpDate: '2026-09-29',
        items: [item('SSIS-002', { title: '二本目', date: '2021-02-20', runtime: 120, label: null })],
        why: { 'SSIS-002': ['owned'] },
      },
      report: null,
    })
    await svc.recoverWatch()
    expect(watch.get().before).toBeNull()
    expect(watch.get().report?.works.map((w) => [w.code, w.changes.map((c) => c.field)])).toEqual([['SSIS-002', ['actresses']]])
    await close()
  })
})
