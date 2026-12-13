import { describe, expect, it } from 'vitest'
import { filterByOwned, interestState, interestText, matchesLibraryText, newVideosText } from '../../src/renderer/src/libraryView'

describe('관심 작품 상태', () => {
  it('구할 것 → 토렌트 기록 → 보유 → 재생의 사실로 분류하며, 보유는 드라이브 연결과 무관하다', () => {
    const owned = new Map([
      ['C-1', { online: false }],
      ['D-1', { online: true }],
    ])
    const received = new Map([
      ['B-1', {}],
      ['C-1', {}],
      ['D-1', {}],
    ])
    const played = new Map([
      ['D-1', { at: 1, count: 1 }],
      ['E-1', { at: 0, count: 1 }],
      ['A-1', { at: 1, count: 0 }],
    ])
    expect(['A-1', 'B-1', 'C-1', 'D-1', 'E-1'].map((c) => interestState(c, owned, received, played))).toEqual(['want', 'torrent', 'owned', 'played', 'played'])
    expect(interestText('played', false, true)).toBe('재생함 · 현재 보유 없음 · 토렌트 기록 있음')
    expect(interestText('played', true, true)).toBe('재생함 · 보유 · 토렌트 기록 있음')
    expect(interestText('torrent', false, true)).toBe('토렌트 기록 있음')
    expect(interestText('want', false, false)).toBe('구할 것')
  })
})

describe('matchesLibraryText', () => {
  const e = {
    code: 'SSIS-001',
    title: '보관함 제목',
    note: '나중에 볼 것',
    summary: { titleJa: '人妻が出張先で', titleEn: 'A Married Woman On A Business Trip', titleKo: null },
    koTitle: '유부녀가 출장지에서',
  }
  it('품번·메모·원제·영어·한글 제목 모두로 찾는다', () => {
    for (const q of ['ssis-001', '나중에', '人妻', 'business trip', '유부녀', '보관함 제목']) expect(matchesLibraryText(q, e), q).toBe(true)
  })
  it('낱말이 여러 개면 모두 들어 있어야 하고 칸은 달라도 된다', () => {
    expect(matchesLibraryText('ssis 유부녀', e)).toBe(true)
    expect(matchesLibraryText('ssis 없는말', e)).toBe(false)
  })
  it('번역이 summary에 있어도 찾는다', () => {
    expect(matchesLibraryText('출장', { code: 'A-1', summary: { titleJa: null, titleEn: null, titleKo: '출장 마사지' } })).toBe(true)
  })
  it('빈 글은 모두 맞고 제목을 아직 못 읽었어도 품번으로는 찾는다', () => {
    expect(matchesLibraryText('  ', e)).toBe(true)
    expect(matchesLibraryText('abc-1', { code: 'ABC-123' })).toBe(true)
  })
  it('전각·대소문자를 구별하지 않는다', () => {
    expect(matchesLibraryText('ＳＳＩＳ', e)).toBe(true)
  })
})

describe('filterByOwned', () => {
  const codes = ['A-1', 'B-2', 'C-3']
  const has = (c: string) => c !== 'B-2'
  it('all은 그대로, lack은 없는 것, have는 있는 것', () => {
    expect(filterByOwned(codes, (c) => c, has, 'all')).toEqual(codes)
    expect(filterByOwned(codes, (c) => c, has, 'lack')).toEqual(['B-2'])
    expect(filterByOwned(codes, (c) => c, has, 'have')).toEqual(['A-1', 'C-3'])
  })
})

describe('newVideosText', () => {
  it('즐겨찾기한 품번은 ★을 붙여 앞에 둔다', () => {
    expect(newVideosText({ count: 3, names: ['A-1', 'B-2', 'file.mp4'] }, (c) => c === 'B-2')).toBe('새 영상 3개: ★B-2, A-1, file.mp4')
  })
  it('즐겨찾기가 없으면 예전 글과 같고, 더 있으면 줄임표', () => {
    expect(newVideosText({ count: 7, names: ['A-1', 'B-2'] }, () => false)).toBe('새 영상 7개: A-1, B-2 …')
  })
})
