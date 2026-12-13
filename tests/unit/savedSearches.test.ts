import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { cleanSavedSearch, cleanSavedSearches, MAX_SAVED_SEARCHES } from '@shared/savedSearches'
import { DATA } from '../../src/main/dataFiles'
import { openStores } from '../../src/main/stores'
import { recordHandlers } from '../../src/main/ipc/records'
import { cleanTmp, tmpDir } from './tmp'

vi.mock('electron', () => ({ dialog: {}, screen: { getAllDisplays: () => [] } }))

const entry = {
  name: '자주 찾는 조건',
  text: '찾을 제목',
  terms: [{ kind: 'genre' as const, id: 1, name: '제외 장르', exclude: true }],
  sort: 'taste' as const,
  filters: { yearFrom: 2020, yearTo: 2025, hideChecked: true, hideViewed: true, upcoming: true, owned: 'lack' as const, allEditions: true, showHidden: true },
}

describe('이름 붙여 저장한 검색', () => {
  afterAll(() => cleanTmp())
  it('조건 전체를 저장하고 재실행에서도 읽으며 최근 검색과 별개로 유지한다', () => {
    const dir = tmpDir('saved-searches-')
    const stores = openStores(dir, path.join(dir, 'save'))
    const h = recordHandlers({ ...stores, win: () => null, send: vi.fn() }).savedSearches
    expect(h.save(entry)).toEqual([entry])
    expect(JSON.parse(fs.readFileSync(path.join(dir, DATA.savedSearches), 'utf8'))).toEqual([entry])
    expect(openStores(dir, path.join(dir, 'save')).savedSearches.get()).toEqual([entry])
    expect(h.save({ ...entry, text: '바꾼 제목' })).toEqual([{ ...entry, text: '바꾼 제목' }])
    expect(stores.searches.get()).toEqual([])
    expect(h.remove(entry.name)).toEqual([])
    stores.flushAll()
  })
  it('저장 실패는 성공으로 알리지 않고 이전 목록을 유지한다', () => {
    const dir = tmpDir('saved-searches-failure-')
    const stores = openStores(dir, path.join(dir, 'save'))
    const h = recordHandlers({ ...stores, win: () => null, send: vi.fn() }).savedSearches
    h.save(entry)
    const flush = vi.spyOn(stores.savedSearches, 'flush').mockReturnValue(false)
    expect(() => h.save({ ...entry, text: '실패' })).toThrow('저장하지 못했습니다')
    expect(() => h.remove(entry.name)).toThrow('지우지 못했습니다')
    expect(h.list()).toEqual([entry])
    flush.mockRestore()
    stores.flushAll()
  })
  it('상한에서는 새 이름만 막고 기존 검색 수정과 삭제는 허용한다', () => {
    const dir = tmpDir('saved-searches-limit-')
    const stores = openStores(dir, path.join(dir, 'save'))
    stores.savedSearches.set(Array.from({ length: MAX_SAVED_SEARCHES }, (_, i) => ({ ...entry, name: String(i) })))
    const h = recordHandlers({ ...stores, win: () => null, send: vi.fn() }).savedSearches
    expect(() => h.save(entry)).toThrow('100개')
    expect(h.save({ ...entry, name: '0' })).toHaveLength(MAX_SAVED_SEARCHES)
    expect(h.remove('0')).toHaveLength(MAX_SAVED_SEARCHES - 1)
    stores.flushAll()
  })
  it('잘못된 값·SQL 종류·긴 목록을 제한하고 중복 이름을 합친다', () => {
    expect(cleanSavedSearch(null)).toBeNull()
    expect(cleanSavedSearch({ name: '  ' })).toBeNull()
    const cleaned = cleanSavedSearch({
      name: ' 이름 ',
      text: 123,
      sort: 'bad',
      terms: [
        { kind: 'sql', id: 1 },
        { kind: 'genre', id: '2', name: 42 },
        { kind: 'genre', id: -1 },
      ],
      filters: { hideChecked: 'false', owned: 'bad', yearFrom: '2020', yearTo: Infinity },
    })!
    expect(cleaned).toMatchObject({
      name: '이름',
      text: '123',
      sort: 'date',
      terms: [{ kind: 'genre', id: 2, name: '42', exclude: false }],
      filters: { yearFrom: 2020, yearTo: null, hideChecked: false },
    })
    expect(cleaned.filters.owned).toBeUndefined()
    expect(cleanSavedSearch({ ...entry, sort: 'scale' })?.sort).toBe('scale')
    expect(cleanSavedSearches([entry, entry, null])).toEqual([entry])
    expect(cleanSavedSearches(Array.from({ length: 110 }, (_, i) => ({ ...entry, name: String(i) })))).toHaveLength(100)
  })
})
