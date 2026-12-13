import { describe, expect, it } from 'vitest'
import type { RecentPlay } from '@shared/videoTypes'
import { recentPlayCount, recentPlayNote, recentPlayTime, recentPlayWorks, recentPlaysView } from '../../src/renderer/src/recentPlaysView'
import { emptySummary } from '../../src/renderer/src/videoFormat'

const row = (over: Partial<RecentPlay> = {}): RecentPlay => ({ key: 'A', code: 'A', name: 'First.mp4', root: 'r1', at: 1000, source: 'app', count: 1, ...over })
const summaries = new Map([['A', { ...emptySummary('A'), titleJa: '作品', titleEn: 'First work', titleKo: '첫 작품' }]])

describe('최근 재생 화면 계산', () => {
  it('날짜·시각은 연도·24시간을 쓰고 날짜 모름은 별도로 보인다', () => {
    const at = new Date(2026, 9, 13, 8, 5).getTime()
    expect(recentPlayTime(at)).toBe('2026. 10. 13. 08:05')
    expect(recentPlayTime(new Date(2025, 0, 1, 20, 30).getTime())).toBe('2025. 01. 01. 20:30')
    expect(recentPlayTime(null)).toBe('날짜 모름')
    expect(recentPlayTime(NaN)).toBe('날짜 모름')
  })

  it('원제·영어·한글 제목과 파일 이름을 찾고 띄어 쓴 말은 모두 맞아야 한다', () => {
    const rows = [row(), row({ key: 'B', code: 'B', name: 'Second.mp4', source: 'potplayer' })]
    for (const text of ['作品', 'FIRST work', '첫 작품', '  A first.mp4  ']) expect(recentPlaysView(rows, text, 'all', summaries, new Map())).toEqual([rows[0]])
    expect(recentPlaysView(rows, '고친 제목', 'all', summaries, new Map([['A', '고친 제목']]))).toEqual([rows[0]])
    expect(recentPlaysView(rows, 'first second', 'all', summaries, new Map())).toEqual([])
    expect(recentPlaysView(rows, '', 'potplayer', summaries, new Map())).toEqual([rows[1]])
  })

  it('품번 없는 파일과 날짜 모름도 검색·출처 거르기에서 남기고 순서를 유지한다', () => {
    const rows = [row({ code: null, name: 'Random.mp4' }), row({ at: null, source: 'potplayer', count: 3 }), row({ at: null, name: null })]
    expect(recentPlaysView(rows, 'random', 'app', summaries, new Map())).toEqual([rows[0]])
    expect(recentPlaysView(rows, '', 'all', summaries, new Map())).toEqual(rows)
    expect(recentPlayCount(rows)).toBe(5)
    expect(recentPlayNote(rows[1])).toBe('날짜 모름\nPotPlayer · 3번')
    expect(recentPlayNote(rows[2])).toBe('날짜 모름\n앱 · 1번')
  })

  it('뷰어는 지금 쪽의 작품만 중복 없이 같은 순서로 넘기며 데이터 밖 품번도 남긴다', () => {
    const rows = [row({ code: 'B' }), row({ code: null }), row(), row()]
    expect(recentPlayWorks(rows, summaries)).toEqual([emptySummary('B'), summaries.get('A')])
    expect(recentPlayWorks([], summaries)).toEqual([])
  })
})
