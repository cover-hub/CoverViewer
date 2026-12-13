// 데이터 가져오기가 끝났을 때 화면에 보이는 상태 글: 넣은 작품 수와 이전 데이터와의 차이.
import { describe, expect, it } from 'vitest'
import { importDoneText } from '../../src/main/catalog/importSummary'

const text = (works: number, before: number, over: Partial<{ dumpDate: string | null; secs: number }> = {}) =>
  importDoneText({ works, before, dumpDate: '2026-10-05', secs: 12, ...over })

describe('가져오기 완료 글', () => {
  it('이전보다 늘었으면 "+n편"을 천 단위로 끊어 넣는다', () => {
    expect(text(312_345, 311_111)).toBe('작품 312,345편을 넣었습니다 (+1,234편, 2026-10-05 데이터, 12초)')
    expect(text(7, 6)).toBe('작품 7편을 넣었습니다 (+1편, 2026-10-05 데이터, 12초)')
  })

  it('줄었으면 "−n편" (빼기 기호 U+2212)', () => {
    expect(text(310_000, 311_111)).toBe('작품 310,000편을 넣었습니다 (−1,111편, 2026-10-05 데이터, 12초)')
    expect(text(310_000, 311_111)).toContain('−')
  })

  it('같으면 "변화 없음"', () => {
    expect(text(311_111, 311_111)).toBe('작품 311,111편을 넣었습니다 (변화 없음, 2026-10-05 데이터, 12초)')
  })

  it('이전 데이터가 없으면(0편·없음·잘못된 값) 차이를 넣지 않고 지금까지의 글 그대로', () => {
    const plain = '작품 312,345편을 넣었습니다 (2026-10-05 데이터, 12초)'
    expect(text(312_345, 0)).toBe(plain)
    expect(text(312_345, Number.NaN)).toBe(plain)
    expect(text(312_345, -5)).toBe(plain)
  })

  it('데이터 날짜를 모르면 "날짜 모름"', () => {
    expect(text(2, 1, { dumpDate: null })).toBe('작품 2편을 넣었습니다 (+1편, 날짜 모름 데이터, 12초)')
    expect(text(2, 1, { dumpDate: '' })).toBe('작품 2편을 넣었습니다 (+1편, 날짜 모름 데이터, 12초)')
  })
})
