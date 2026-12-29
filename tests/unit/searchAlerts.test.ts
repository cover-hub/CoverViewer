import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { cleanSavedSearch, type SavedSearch } from '@shared/savedSearches'
import { cleanSearchAlerts, SEARCH_ALERT_MATCH_LIMIT, type SearchAlert } from '@shared/searchAlerts'
import { SavedSearchAlerts } from '../../src/main/searchAlerts'
import { JsonStore } from '../../src/main/jsonStore'
import { openFakeCatalog } from './catalogFixture'
import { tmpDir, cleanTmp } from './tmp'

afterEach(() => vi.restoreAllMocks())
afterAll(cleanTmp)
const entry = (): SavedSearch => cleanSavedSearch({ name: '내 검색', text: 'ABC', filters: { upcoming: true } })!
function setup() {
  const file = path.join(tmpDir('search-alerts-'), 'alerts.json')
  const store = new JsonStore<SearchAlert[]>(file, [], cleanSearchAlerts)
  let searches = [entry()]
  let revision = 'old'
  let codes = ['ABC-001']
  /** 품번 → 발매일. 없으면 아주 예전 작품 */
  const dates: Record<string, string> = {}
  const query = vi.fn(async () => codes)
  const released = vi.fn(async (list: string[], since: number) => list.filter((c) => (dates[c] ?? '2000-01-01') > new Date(since).toISOString().slice(0, 10)))
  const deps = { store, searches: () => searches, revision: () => revision, query, released, emit: vi.fn() }
  const alerts = new SavedSearchAlerts(deps)
  return {
    file,
    store,
    alerts,
    deps,
    query,
    dates,
    searches: (v: SavedSearch[]) => {
      searches = v
    },
    revision: (v: string) => {
      revision = v
    },
    codes: (v: string[]) => {
      codes = v
    },
  }
}

describe('저장 검색의 새 결과 알림', () => {
  it('알림을 켤 때 기존 결과를 새 결과로 세지 않고, 갱신 뒤 새 품번만 쌓아 재시작·확인에 보존한다', async () => {
    const t = setup()
    await t.alerts.setEnabled('내 검색', true)
    expect(t.alerts.status()[0].fresh).toEqual([])
    await t.alerts.capture()
    t.codes(['ABC-001', 'ABC-002'])
    t.revision('new')
    await t.alerts.refresh()
    expect(t.alerts.status()[0].fresh).toEqual(['ABC-002'])
    const reopened = new JsonStore<SearchAlert[]>(t.file, [], cleanSearchAlerts)
    const next = new SavedSearchAlerts({ ...t.deps, store: reopened })
    expect(next.status()[0].fresh).toEqual(['ABC-002'])
    await next.refresh()
    expect(t.query).toHaveBeenCalledTimes(3)
    await next.seen('내 검색')
    expect(next.status()[0].fresh).toEqual([])
    reopened.flush()
    t.store.flush()
  })

  it('교체 직전 현재 필터의 결과로 기준을 맞추어 그 전에 보유 상태로 달라진 작품을 새 작품으로 세지 않는다', async () => {
    const t = setup()
    await t.alerts.setEnabled('내 검색', true)
    t.codes(['ABC-001', 'ABC-002'])
    await t.alerts.capture()
    t.codes(['ABC-001', 'ABC-002', 'ABC-003'])
    t.revision('new')
    await t.alerts.refresh()
    expect(t.alerts.status()[0].fresh).toEqual(['ABC-003'])
    t.store.flush()
  })

  it('발매 예정으로 먼저 실린 작품은 지난 기준 뒤에 발매되면 새 결과로 알린다 (그사이 확인 표시를 푼 옛 작품은 아니다)', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T12:00:00Z') })
    try {
      const t = setup()
      await t.alerts.setEnabled('내 검색', true)
      // 12-20 발매작은 이미 데이터에 있었지만 발매 전이라 결과에 없었다. ABC-003은 확인 표시를 풀어 돌아온 옛 작품
      t.dates['ABC-002'] = '2026-12-20'
      t.codes(['ABC-001', 'ABC-002', 'ABC-003'])
      vi.setSystemTime(new Date('2026-12-26T12:00:00Z'))
      await t.alerts.capture()
      expect(t.alerts.status()[0].fresh).toEqual(['ABC-002'])
      // 바꾼 뒤에도 남고 새로 실린 작품과 함께 센다. 확인하면 다시 알리지 않는다
      t.dates['ABC-004'] = '2026-12-25'
      t.codes(['ABC-001', 'ABC-002', 'ABC-003', 'ABC-004'])
      t.revision('new')
      await t.alerts.refresh()
      expect(t.alerts.status()[0].fresh).toEqual(['ABC-002', 'ABC-004'])
      await t.alerts.seen('내 검색')
      await t.alerts.capture()
      expect(t.alerts.status()[0].fresh).toEqual([])
      t.store.flush()
    } finally {
      vi.useRealTimers()
    }
  })

  it('조건 변경은 기준을 다시 만들고 검색 삭제는 그 알림만 지운다', async () => {
    const t = setup()
    await t.alerts.setEnabled('내 검색', true)
    t.searches([{ ...entry(), text: 'XYZ' }])
    t.codes(['XYZ-001'])
    await t.alerts.changed()
    expect(t.alerts.status()[0].fresh).toEqual([])
    expect(t.store.get()[0].codes).toEqual(['XYZ-001'])
    t.searches([])
    await t.alerts.changed()
    expect(t.store.get()).toEqual([])
  })

  it('수집 실패를 빈 기준으로 만들지 않고 다음 정상 결과도 통째로 새 결과라고 알리지 않는다', async () => {
    const t = setup()
    await t.alerts.setEnabled('내 검색', true)
    t.query.mockRejectedValueOnce(new Error('시험 조회 실패'))
    await t.alerts.capture()
    expect(t.store.get()[0].codes).toEqual(['ABC-001'])
    expect(t.alerts.status()[0].error).toContain('시험 조회 실패')
    t.revision('new')
    t.codes(['ABC-001', 'ABC-002'])
    await t.alerts.refresh()
    expect(t.alerts.status()[0].fresh).toEqual([])
    expect(t.alerts.status()[0].error).toBeNull()
    t.store.flush()
  })

  it('너무 넓은 검색은 기준 일부만 남기지 않고 알림 켜기를 거절한다', async () => {
    const t = setup()
    t.codes(Array.from({ length: SEARCH_ALERT_MATCH_LIMIT + 1 }, (_, i) => `ABC-${i}`))
    await expect(t.alerts.setEnabled('내 검색', true)).rejects.toThrow('조건을 좁혀')
    expect(t.store.get()).toEqual([])
  })

  it('저장 실패는 이전 알림 상태를 보존하며, 재시도 타이머도 이전 값을 쓴다', async () => {
    const t = setup()
    await t.alerts.setEnabled('내 검색', true)
    const original = fs.renameSync
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === t.file) throw new Error('시험 저장 실패')
      return original(from, to)
    })
    await expect(t.alerts.setEnabled('내 검색', false)).rejects.toThrow('저장하지 못했습니다')
    expect(t.alerts.status()).toHaveLength(1)
    vi.restoreAllMocks()
    t.store.flush()
    expect(JSON.parse(fs.readFileSync(t.file, 'utf8'))).toHaveLength(1)
  })

  it('느린 기준 조회 중 조건이 바뀌면 낡은 결과로 알림을 켜지 않는다', async () => {
    const t = setup()
    let finish!: (v: string[]) => void
    t.query.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const pending = t.alerts.setEnabled('내 검색', true)
    await Promise.resolve()
    t.searches([{ ...entry(), text: 'XYZ' }])
    finish(['ABC-001'])
    await expect(pending).rejects.toThrow('조건이나 작품 데이터가 바뀌었습니다')
    expect(t.store.get()).toEqual([])
  })
})

it('알림의 품번 집합은 기존 검색과 같은 연도·보유·제외·품번·판 묶기 조건을 쓴다', () => {
  const { q, close } = openFakeCatalog(tmpDir('search-alert-query-'))
  try {
    const editions = q.openEditions()
    if (editions) while (!editions()) {}
    const hide = q.openHide()
    while (!hide()) {}
    q.setOwned(['ABC-001', 'XYZ-003'])
    const all = { ...entry(), page: 1, perPage: 200 }
    const requests = [
      all,
      { ...all, text: '', terms: [{ kind: 'actress' as const, id: 1, name: 'あい' }] },
      { ...all, text: '', filters: { ...all.filters, owned: 'lack' as const } },
      { ...all, text: '', filters: { ...all.filters, yearFrom: 2024, yearTo: 2024 } },
      { ...all, text: 'ABC-001 ABC-002 ABC-999' },
      { ...all, text: '1' },
      { ...all, text: '"同窓会"', terms: [{ kind: 'maker' as const, id: 4, name: '4', exclude: true }] },
    ]
    for (const req of requests) {
      const result = q.search(req, ['ABC-002']).value
      expect(new Set(q.matchingCodes(req, ['ABC-002'], null))).toEqual(new Set(result.items.filter((w) => w.id !== null).map((w) => w.code)))
    }
  } finally {
    close()
  }
})

it('releasedCodes: 받은 품번 가운데 그 날 뒤에 오늘까지 발매된 것만 (그 날 발매·발매 예정·모르는 품번은 뺀다)', () => {
  const { q, close } = openFakeCatalog(tmpDir('search-alert-released-'))
  try {
    const codes = ['ABC-001', 'ABC-004', 'XYZ-005', 'QQQ-006', 'ABC-999']
    expect(q.releasedCodes(codes, '2025-01-01')).toEqual(['XYZ-005', 'QQQ-006'])
    expect(q.releasedCodes(codes, '2026-01-01')).toEqual([])
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2025-02-10T00:00:00Z') })
    expect(q.releasedCodes(codes, '2025-01-01')).toEqual(['XYZ-005'])
  } finally {
    vi.useRealTimers()
    close()
  }
})
