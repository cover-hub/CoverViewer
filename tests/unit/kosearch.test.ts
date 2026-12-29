// 실제 모델·외부 요청 없이 검색어 번역의 캐시·로그와 원제/한글 제목의 합집합을 확인한다.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { SearchRequest, SearchResult } from '@shared/types'
import { cleanJapaneseQuery, koreanSearchText } from '@shared/titleSearch'
import { CatalogQueries, openCatalogDb } from '../../src/main/catalog/queries'
import { createCatalogMethods } from '../../src/main/catalog/workerMethods'
import { DATA } from '../../src/main/dataFiles'
import { JsonStore } from '../../src/main/jsonStore'
import { TitleSearch, cleanSearchTranslations, type SearchTranslations } from '../../src/main/translate/search'
import { TitleStore } from '../../src/main/translate/store'
import { koreanSearchHint } from '../../src/renderer/src/searchView'
import { openFakeCatalog } from './catalogFixture'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)

const base: SearchRequest = {
  text: '동창회',
  terms: [],
  sort: 'code',
  page: 1,
  perPage: 20,
  filters: { yearFrom: null, yearTo: null, hideChecked: false, hideViewed: false, upcoming: false },
}
const empty: SearchResult = { mode: 'catalog', items: [], total: 7, page: 1, perPage: 20, missing: 0, header: null, label: '동창회', notice: null, catalogReady: true }

function setup() {
  const dir = tmpDir('kosearch-')
  const file = path.join(dir, DATA.searchTranslations)
  const cache = new JsonStore<SearchTranslations>(file, {}, cleanSearchTranslations)
  const logFile = path.join(dir, DATA.searchLog)
  const search = vi.fn(async (_req: SearchRequest, _exclude: string[], _japanese?: string | null) => ({ ...empty }))
  const translator = { canSearchQuery: vi.fn(() => true), searchQuery: vi.fn(async (_text: string): Promise<string | null> => '同窓会') }
  const deps = { cache, logFile, catalog: { isReady: true, search }, translate: () => translator }
  return { cache, file, logFile, search, translator, deps, svc: new TitleSearch(deps) }
}

describe('한글 검색어 번역과 기록', () => {
  it('취향순 입력은 검색어를 번역하는 동안에도 워커 검색까지 전달한다', async () => {
    const t = setup()
    const taste = { seeds: [{ code: 'ABC-001', weight: 6 }], exclude: [], muted: [], since: null, upcoming: true, counts: { rated: 1, played: 0, favorites: 0 } }
    try {
      const req = { ...base, sort: 'taste' as const }
      await t.svc.search(req, [], taste)
      expect(t.search).toHaveBeenLastCalledWith(req, [], '同窓会', taste)
      await t.svc.search({ ...req, text: '同窓会' }, [], taste)
      expect(t.search).toHaveBeenLastCalledWith({ ...req, text: '同窓会' }, [], null, taste)
    } finally {
      t.cache.flush()
    }
  })
  it('검색어에 줄바꿈이 있어도 로그는 한 줄이며 원래 입력을 그대로 읽을 수 있다', async () => {
    const t = setup()
    try {
      await t.svc.search({ ...base, text: '동창회\n여행' }, [])
      expect(t.translator.searchQuery).toHaveBeenCalledWith('동창회 여행')
      const lines = fs.readFileSync(t.logFile, 'utf8').trim().split('\n')
      expect(lines).toHaveLength(1)
      expect(JSON.parse(lines[0]).query).toBe('동창회\n여행')
    } finally {
      t.cache.flush()
    }
  })
  it('원제도 찾았으면 기존의 한글 제목만 찾는 안내를 숨기고, 기존 검색일 때만 한계를 보인다', () => {
    expect(koreanSearchHint({ ...empty, titleJapanese: '同窓会' }, '동창회', 100)).toBeNull()
    expect(koreanSearchHint(empty, '동창회', 100)).toContain('이미 번역한 한국어 제목(총 100개)')
    expect(koreanSearchHint({ ...empty, mode: 'codes' }, 'ABC-001 동창회', 100)).toBeNull()
    expect(koreanSearchHint({ ...empty, catalogReady: false }, '동창회', 100)).toBeNull()
    expect(koreanSearchHint(empty, '同窓会', 100)).toBeNull()
  })
  it('동시에 같은 검색어를 찾아도 한 번만 번역하고 다음 쪽·재시작에도 캐시를 쓴다', async () => {
    const t = setup()
    try {
      const results = await Promise.all([t.svc.search(base, ['ABC-002']), t.svc.search({ ...base, text: '  동창회  ', page: 2 }, [])])
      expect(t.translator.searchQuery).toHaveBeenCalledExactlyOnceWith('동창회')
      expect(results[0].notice).toContain('일본어 원제도 찾음: 同窓会')
      expect(t.search).toHaveBeenNthCalledWith(1, base, ['ABC-002'], '同窓会')
      t.cache.flush()
      const reopened = new JsonStore<SearchTranslations>(t.file, {}, cleanSearchTranslations)
      try {
        await new TitleSearch({ ...t.deps, cache: reopened }).search({ ...base, page: 3 }, [])
      } finally {
        reopened.flush()
      }
      expect(t.translator.searchQuery).toHaveBeenCalledTimes(1)
      const lines = fs
        .readFileSync(t.logFile, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
      expect(lines).toHaveLength(3)
      expect(lines[0]).toMatchObject({ query: '동창회', japanese: '同窓会', total: 7, source: 'model' })
      expect(lines[2]).toMatchObject({ japanese: '同窓会', source: 'cache' })
    } finally {
      t.cache.flush()
    }
  })

  it('번역을 쓸 수 없으면 캐시가 있어도 기존 검색으로 가고 실패는 캐시하지 않는다', async () => {
    const t = setup()
    try {
      t.cache.set({ 동창회: '同窓会' })
      t.translator.canSearchQuery.mockReturnValue(false)
      await t.svc.search(base, [])
      expect(t.translator.searchQuery).not.toHaveBeenCalled()
      expect(t.search).toHaveBeenLastCalledWith(base, [], null)
      t.translator.canSearchQuery.mockReturnValue(true)
      t.cache.set({})
      t.translator.searchQuery.mockRejectedValueOnce(new Error('모델 실패'))
      await t.svc.search(base, [])
      expect(t.cache.get()).toEqual({})
      expect(t.search).toHaveBeenLastCalledWith(base, [], null)
      await t.svc.search(base, [])
      expect(t.search).toHaveBeenLastCalledWith(base, [], '同窓会')
    } finally {
      t.cache.flush()
    }
  })

  it('번역을 기다리는 동안 꺼지면 일본어 조건을 쓰지 않는다', async () => {
    const t = setup()
    try {
      t.translator.searchQuery.mockImplementationOnce(async () => {
        t.translator.canSearchQuery.mockReturnValue(false)
        return '同窓会'
      })
      await t.svc.search(base, [])
      expect(t.search).toHaveBeenLastCalledWith(base, [], null)
    } finally {
      t.cache.flush()
    }
  })

  it('품번·일본어·조건만 찾기·준비 전에는 모델과 검색 로그를 쓰지 않는다', async () => {
    const t = setup()
    try {
      for (const text of ['ABC-001 동창회', '同窓会', '']) await t.svc.search({ ...base, text }, [])
      t.deps.catalog.isReady = false
      await t.svc.search(base, [])
      expect(t.translator.searchQuery).not.toHaveBeenCalled()
      expect(fs.existsSync(t.logFile)).toBe(false)
    } finally {
      t.cache.flush()
    }
  })

  it('따옴표·혼합 검색은 한글 조건만 번역하며 품번 모양이 있어도 제목만 찾기는 번역한다', () => {
    expect(koreanSearchText({ ...base, text: '"동창회 ABC-001"' })).toBe('동창회')
    expect(koreanSearchText({ ...base, text: '동창회 VR 再会' })).toBe('동창회')
    expect(koreanSearchText({ ...base, text: '동창회 ABC-001', terms: [{ kind: 'actress', id: 1, name: '배우' }] })).toBe('동창회')
    expect(koreanSearchText({ ...base, text: '가'.repeat(501) })).toBe('')
    for (const [answer, cut] of [
      ['同窓会', true],
      ['설명 同窓会', false],
      ['同窓会\n説明', false],
      ['nothing', false],
      ['', false],
    ] as const)
      expect(cleanJapaneseQuery(answer, cut)).toBeNull()
    expect(cleanJapaneseQuery(' 「同窓会」 ')).toBe('同窓会')
    expect(cleanSearchTranslations({ 동창회: '同窓会', 실패: '한글', 숫자: 123 })).toEqual({ 동창회: '同窓会' })
  })
})

describe('일본어 원제와 번역된 한글 제목을 함께 찾기', () => {
  function withCatalog(fn: (q: CatalogQueries, file: string, titles: TitleStore) => void) {
    const dir = tmpDir('kosearch-db-')
    openFakeCatalog(dir).close()
    const file = path.join(dir, 'catalog.db')
    const write = new DatabaseSync(file)
    write.exec('INSERT INTO work_edition(work_id, base_id) VALUES (7, 1), (8, 4)')
    write.exec("UPDATE work SET title_en = '同窓会' WHERE id = 5; INSERT INTO work_fts(work_fts) VALUES('rebuild')")
    write.close()
    const titles = new TitleStore(path.join(dir, 'titles.db'))
    titles.put({ code: 'XYZ-003', h: 1, ko: '동창회 여행 아내', how: 4 })
    titles.put({ code: 'ABC-001', h: 1, ko: '동창회 재회', how: 4 })
    titles.flush()
    const opened = openCatalogDb(file, titles.file)
    const q = new CatalogQueries(opened.db, opened.titles)
    const finish = q.openEditions()
    if (finish) while (!finish());
    try {
      fn(q, file, titles)
    } finally {
      opened.db.close()
      titles.close()
    }
  }
  const codes = (q: CatalogQueries, req: SearchRequest, ja: string | null, exclude: string[] = []) => q.search(req, exclude, ja).value.items.map((w) => w.code)

  it('기존 한글 결과를 남기고 아직 번역하지 않은 원제도 찾으며 겹친 작품은 한 번 센다', () =>
    withCatalog((q) => {
      expect(codes(q, base, null)).toEqual(['ABC-001', 'XYZ-003'])
      expect(codes(q, base, '同窓会')).toEqual(['ABC-001', 'ABC-002', 'ABC-004', 'DEF-009', 'XYZ-003'])
      const r = q.search({ ...base, page: 2, perPage: 2 }, [], '同窓会').value
      expect(r).toMatchObject({ total: 5, page: 2 })
      expect(r.items.map((w) => w.code)).toEqual(['ABC-004', 'DEF-009'])
      expect(codes(q, { ...base, filters: { ...base.filters, allEditions: true } }, '同窓会')).toHaveLength(7)
    }))

  it('짧은 번역·여러 낱말·따옴표·혼합 조건도 제목에서 찾는다', () =>
    withCatalog((q) => {
      expect(codes(q, { ...base, text: '아내' }, '人妻')).toEqual(['ABC-001', 'ABC-010', 'XYZ-003'])
      expect(codes(q, base, '同窓会 再会')).toEqual(['ABC-001', 'DEF-009', 'XYZ-003'])
      expect(codes(q, { ...base, text: '"동창회"' }, '同窓会')).toEqual(codes(q, base, '同窓会'))
      expect(codes(q, { ...base, text: '동창회 再会' }, '同窓会')).toEqual(['ABC-001', 'DEF-009'])
      expect(codes(q, base, 'ABC')).toEqual(['ABC-001', 'XYZ-003']) // 품번은 번역 조건에서 찾지 않음
      // 부호는 떼고 찾는다 (제목의 전각 ％와 어긋나지 않게). %가 LIKE의 "아무 글자나"가 되지는 않는다
      expect(codes(q, base, '同窓会%')).toEqual(codes(q, base, '同窓会'))
      expect(codes(q, base, '同%再会')).toEqual(['ABC-001', 'XYZ-003'])
    }))

  it('대표에 없는 번역 낱말은 그 판을 보이고 필터·확인 숨기기·보유 조건을 그대로 쓴다', () =>
    withCatalog((q) => {
      expect(codes(q, { ...base, text: '특전' }, '特典付き')).toEqual(['TKABC-004'])
      expect(codes(q, { ...base, terms: [{ kind: 'actress', id: 1, name: 'あい' }] }, '同窓会')).toEqual(['ABC-001', 'ABC-002', 'ABC-004'])
      expect(codes(q, { ...base, filters: { ...base.filters, yearFrom: 2025 } }, '同窓会')).toEqual(['ABC-004'])
      expect(codes(q, base, '同窓会', ['ABC-001'])).toEqual(['ABC-002', 'ABC-004', 'DEF-009', 'XYZ-003'])
      q.setOwned(['ABC-001', 'XYZ-003'])
      expect(codes(q, { ...base, filters: { ...base.filters, owned: 'have' } }, '同窓会')).toEqual(['ABC-001', 'XYZ-003'])
    }))

  it('번역 제목 DB가 없어도 원제를 찾으며 워커 계약으로 번역 조건을 전달한다', () =>
    withCatalog((_q, file) => {
      const methods = createCatalogMethods(() => {})
      try {
        methods.open(file)
        expect(methods.search(base, [], '同窓会').value.total).toBe(4)
        expect(methods.search(base, []).value.total).toBe(0)
      } finally {
        methods.close()
      }
    }))
})
