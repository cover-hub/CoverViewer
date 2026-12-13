import { describe, expect, it } from 'vitest'
import type { SavedSearch } from '@shared/savedSearches'
import { homeRoute, type SearchRoute } from '../../src/renderer/src/router'
import { overwriteSavedText, sameAsSaved, savedSearchStatus } from '../../src/renderer/src/savedSearchView'

const saved: SavedSearch = {
  name: '주말',
  text: '温泉',
  terms: [
    { kind: 'actress', id: 1, name: '배우', exclude: false },
    { kind: 'genre', id: 2, name: '장르', exclude: true },
  ],
  filters: { yearFrom: 2020, yearTo: null, hideChecked: true, hideViewed: false, upcoming: false },
  sort: 'scale',
}
const opened = (p: Partial<SearchRoute> = {}): SearchRoute => ({ ...homeRoute(), text: saved.text, terms: saved.terms, filters: saved.filters, sort: saved.sort, ...p })

describe('저장한 검색의 변경 표시', () => {
  it('연 그대로면 같다 (쪽 번호·칩 순서·칩 이름·빠진 필터 값은 보지 않는다)', () => {
    expect(sameAsSaved(saved, opened())).toBe(true)
    expect(sameAsSaved(saved, opened({ page: 4 }))).toBe(true)
    expect(sameAsSaved(saved, opened({ terms: [{ ...saved.terms[1], name: '다른 이름' }, saved.terms[0]] }))).toBe(true)
    expect(sameAsSaved(saved, opened({ filters: { ...saved.filters, owned: undefined, allEditions: false } }))).toBe(true)
    expect(sameAsSaved(saved, opened({ text: ' 温泉 ' }))).toBe(true)
  })

  it('검색어·칩·제외·필터·정렬이 바뀌면 다르다', () => {
    expect(sameAsSaved(saved, opened({ text: '別' }))).toBe(false)
    expect(sameAsSaved(saved, opened({ terms: saved.terms.slice(0, 1) }))).toBe(false)
    expect(sameAsSaved(saved, opened({ terms: [saved.terms[0], { ...saved.terms[1], exclude: false }] }))).toBe(false)
    expect(sameAsSaved(saved, opened({ filters: { ...saved.filters, yearTo: 2024 } }))).toBe(false)
    expect(sameAsSaved(saved, opened({ filters: { ...saved.filters, owned: 'lack' } }))).toBe(false)
    expect(sameAsSaved(saved, opened({ sort: 'date' }))).toBe(false)
  })

  it('보일 글: 이름, 바뀌었으면 "· 조건 바뀜". 지웠거나 연 적 없으면 없음', () => {
    expect(savedSearchStatus('주말', [saved], opened())).toEqual({ name: '주말', changed: false, text: '주말' })
    expect(savedSearchStatus('주말', [saved], opened({ sort: 'date' }))).toEqual({ name: '주말', changed: true, text: '주말 · 조건 바뀜' })
    expect(savedSearchStatus('', [saved], opened())).toBeNull()
    expect(savedSearchStatus('지운 것', [saved], opened())).toBeNull()
    expect(overwriteSavedText('주말')).toBe('“주말” 검색을 현재 조건으로 바꿀까요?')
  })
})
