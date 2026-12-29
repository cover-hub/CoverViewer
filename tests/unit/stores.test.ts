import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { BACKUP_FILES as backupList } from '../../src/main/backup'
import { BACKUP_FILES, DATA } from '../../src/main/dataFiles'
import { cleanNameOverrides, openStores } from '../../src/main/stores'
import { listedCodes, ownedCodes } from '../../src/main/videos/listing'
import { cleanTmp, tmpDir } from './tmp'

// 창 위치 기록(windowState)이 electron의 screen을 가져온다. 이 테스트는 창을 띄우지 않는다.
vi.mock('electron', () => ({ screen: { getAllDisplays: () => [] } }))

describe('데이터 폴더 이름 표', () => {
  afterAll(() => cleanTmp())

  it('백업 목록은 dataFiles.ts의 표 하나다 (탭 상태도 손으로 쌓는 기록)', () => {
    expect(backupList).toBe(BACKUP_FILES)
    expect([...BACKUP_FILES]).toEqual([
      'library.json',
      'history.json',
      'searches.json',
      DATA.savedSearches,
      DATA.searchAlerts,
      'work-lists.json',
      'names-ko.json',
      'ko-terms.json',
      'follows.json',
      'settings.json',
      DATA.tabState,
      'security.json',
      'cover-overrides.json',
      'videos/videos.json',
      'videos/played.json',
      'videos/plays.jsonl',
      'videos/potplayer.json',
      'videos/trashed.json',
      'translate/manual-titles.json',
      DATA.operations,
      DATA.subtitleHistory,
    ])
    // 다시 만들 수 있는 것은 백업하지 않는다
    for (const f of [DATA.coverFound, DATA.catalogState, DATA.picks, DATA.window, DATA.searchTranslations, DATA.searchLog]) expect(BACKUP_FILES).not.toContain(f)
  })

  it('파일 이름이 겹치지 않는다', () => {
    const names = Object.values(DATA)
    expect(new Set(names).size).toBe(names.length)
  })

  it('탭 상태는 data 기록·백업에 들어가고 종료 저장 뒤 다시 읽힌다', () => {
    const data = tmpDir('stores-tabs-')
    const stores = openStores(data, path.join(data, 'save'))
    expect(stores.tabState.get()).toBeNull()
    const state = {
      version: 1 as const,
      section: 'search' as const,
      routes: { search: '#/search?q=sample&page=3', videos: '#/videos?tab=recent' },
      views: { search: { scroll: 789 }, 'videos.recent': { query: '찾던 것', page: 2, scroll: 123 } },
    }
    stores.tabState.set(state)
    expect(stores.flushAll()).toEqual([])
    expect(JSON.parse(fs.readFileSync(path.join(data, DATA.tabState), 'utf8'))).toEqual(state)
    expect(openStores(data, path.join(data, 'save')).tabState.get()).toEqual(state)
    expect(BACKUP_FILES).toContain(DATA.tabState)
  })

  it('탭 상태를 읽지 못하면 알리고 시험 중 상태를 바꿔도 소유자 기록을 덮어쓰지 않는다', () => {
    const data = tmpDir('stores-tabs-read-')
    const file = path.join(data, DATA.tabState)
    const before = JSON.stringify({ version: 1, section: 'settings', routes: { settings: '#/settings' }, views: { settings: { section: 'info' } } })
    fs.writeFileSync(file, before)
    const real = fs.readFileSync
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, o?: never) => {
      if (p === file) throw Object.assign(new Error('읽기 실패 흉내'), { code: 'EIO' })
      return real(p, o)
    }) as typeof fs.readFileSync)
    let stores: ReturnType<typeof openStores>
    try {
      stores = openStores(data, path.join(data, 'save'))
    } finally {
      spy.mockRestore()
    }
    expect(stores.tabState.get()).toBeNull()
    expect(stores.readFailures()).toEqual([DATA.tabState])
    stores.tabState.set({ version: 1, section: 'search', routes: { search: '#/search' }, views: {} })
    expect(stores.flushAll()).toEqual([DATA.tabState])
    expect(fs.readFileSync(file, 'utf8')).toBe(before)
  })

  it('번역 폴더의 검색어 캐시도 읽기 실패를 알리고 원래 파일을 덮어쓰지 않는다', () => {
    const data = tmpDir('stores-search-')
    const cacheFile = path.join(data, DATA.searchTranslations)
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true })
    const before = JSON.stringify({ 동창회: '同窓会' })
    fs.writeFileSync(cacheFile, before)
    const real = fs.readFileSync
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, o?: never) => {
      if (p === cacheFile) throw Object.assign(new Error('읽기 실패 흉내'), { code: 'EIO' })
      return real(p, o)
    }) as typeof fs.readFileSync)
    let s: ReturnType<typeof openStores>
    try {
      s = openStores(data, path.join(data, 'save'))
    } finally {
      spy.mockRestore()
    }
    expect(s.readFailures()).toEqual([path.relative(data, cacheFile)])
    s.searchTranslations.set({ 새검색: '旅行' })
    expect(s.flushAll()).toEqual([path.relative(data, cacheFile)])
    expect(fs.readFileSync(cacheFile, 'utf8')).toBe(before)
  })

  it('openStores: 끌 때 flushAll이 바뀐 기록을 모두 쓴다 (나중에 keep한 것도)', () => {
    const data = tmpDir('stores-')
    const s = openStores(data, path.join(data, 'save'))
    s.searches.set([{ label: 'SSIS', text: 'SSIS', terms: [] } as never])
    s.overrides.set({ 'SSIS-001': 'https://example.com/a.jpg' })
    s.found.set({ 'SSIS-002': { url: 'https://example.com/b.jpg', at: 2 } })
    s.catalogState.set({ lastCheck: 3, latest: null, retryAt: null, lastOk: 3, failed: null })
    s.picks.set({ seen: null })
    s.names.set({ 'actress:1': '이름' })
    s.searchTranslations.set({ 동창회: '同窓会' })
    s.settings.set({ ...s.settings.get(), proxy: '127.0.0.1:9' })
    const later = { flush: vi.fn() }
    expect(s.keep(later)).toBe(later)

    expect(s.readFailures()).toEqual([])
    expect(s.flushAll()).toEqual([])
    for (const f of [DATA.searches, DATA.coverOverrides, DATA.coverFound, DATA.catalogState, DATA.picks, DATA.names, DATA.settings, DATA.searchTranslations])
      expect(fs.existsSync(path.join(data, f)), f).toBe(true)
    expect(JSON.parse(fs.readFileSync(path.join(data, DATA.names), 'utf8'))).toEqual({ 'actress:1': '이름' })
    expect(later.flush).toHaveBeenCalledOnce()
    // 창 위치·PIN은 스스로 쓴다 (끌 때 목록에 없다)
    expect(fs.existsSync(path.join(data, DATA.window))).toBe(false)
    expect(fs.existsSync(path.join(data, DATA.security))).toBe(false)
  })

  it('openStores: 읽지 못한 기록은 알리고, 덮어쓰지 않으며, flushAll이 쓰지 못한 것으로 돌려준다', () => {
    const data = tmpDir('stores-')
    const settingsFile = path.join(data, DATA.settings)
    const before = JSON.stringify({ proxy: '진짜 설정' })
    fs.writeFileSync(settingsFile, before)
    const real = fs.readFileSync
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, o?: never) => {
      if (p === settingsFile) throw Object.assign(new Error('EBUSY: 흉내'), { code: 'EBUSY' })
      return real(p, o)
    }) as typeof fs.readFileSync)
    const s = openStores(data, path.join(data, 'save'))
    spy.mockRestore()
    expect(s.readFailures()).toEqual([DATA.settings])

    // 켤 때 PIN 표시를 맞추는 것처럼 바꿔도 진짜 파일은 그대로다
    s.settings.set({ ...s.settings.get(), pinEnabled: true })
    s.names.set({ 'actress:1': '이름' })
    expect(s.flushAll()).toEqual([DATA.settings])
    expect(fs.readFileSync(settingsFile, 'utf8')).toBe(before)
    expect(fs.existsSync(path.join(data, DATA.names))).toBe(true)
  })

  it('openStores: 다시 묻기 표시(retryAt)가 없던 옛 catalog-state.json도 읽힌다', () => {
    const data = tmpDir('stores-')
    const latest = { url: 'https://r18.dev/dumps/latest', date: '2026-10-06', sizeText: null }
    fs.writeFileSync(path.join(data, DATA.catalogState), JSON.stringify({ lastCheck: 123, latest }))
    const s = openStores(data, path.join(data, 'save'))
    expect(s.readFailures()).toEqual([])
    expect(s.catalogState.get()).toStrictEqual({ lastCheck: 123, latest, retryAt: null, lastOk: null, failed: null })
    // 새 파일은 그대로 읽는다
    s.catalogState.set({ lastCheck: 5, latest: null, retryAt: 9, lastOk: 4, failed: 'error' })
    expect(s.flushAll()).toEqual([])
    expect(openStores(data, path.join(data, 'save')).catalogState.get()).toStrictEqual({ lastCheck: 5, latest: null, retryAt: 9, lastOk: 4, failed: 'error' })
  })

  it('고친 한글 이름: 열쇠 모양과 빈칸을 거르고 100자까지', () => {
    expect(cleanNameOverrides(null)).toEqual({})
    expect(cleanNameOverrides('x')).toEqual({})
    expect(
      cleanNameOverrides({
        'actress:1': '  가나  ',
        'actor:2': 'b'.repeat(120),
        'director:3': '   ',
        'maker:4': '제작사',
        'actress:x': '숫자 아님',
        'actress:5': 5,
      }),
    ).toEqual({ 'actress:1': '가나', 'actor:2': 'b'.repeat(100) })
  })
})

describe('내 영상 목록의 품번 모음', () => {
  const files = [
    { kind: 'catalog', code: 'SSIS-001' },
    { kind: 'outside', code: 'FC2-PPV-1' },
    { kind: 'none', code: 'ABC-123' },
    { kind: 'catalog', code: '' },
  ] as never
  it('ownedCodes는 작품 데이터에 있는 것만, listedCodes는 품번 없음만 뺀다', () => {
    expect(ownedCodes({ files })).toEqual(['SSIS-001'])
    expect(listedCodes({ files })).toEqual(['SSIS-001', 'FC2-PPV-1'])
  })
})
