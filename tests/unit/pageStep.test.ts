import { describe, expect, it } from 'vitest'
import { pageStep } from '../../src/renderer/src/components/Pagination'

describe('목록 머리말의 쪽 이동', () => {
  it('한 쪽뿐이면 보이지 않는다', () => {
    expect(pageStep(1, 1).shown).toBe(false)
    expect(pageStep(1, 0).shown).toBe(false)
  })

  it('현재/전체 쪽과 이전·다음 (처음·끝에서는 끈다)', () => {
    expect(pageStep(1, 20)).toEqual({ shown: true, text: '1 / 20쪽', prev: false, next: true })
    expect(pageStep(7, 20)).toEqual({ shown: true, text: '7 / 20쪽', prev: true, next: true })
    expect(pageStep(20, 20)).toEqual({ shown: true, text: '20 / 20쪽', prev: true, next: false })
    expect(pageStep(1200, 1500).text).toBe('1,200 / 1,500쪽')
  })

  it('끝을 아직 모르는 목록은 마지막 쪽 너머로도 다음을 누를 수 있다 (아래 쪽 이동과 같다)', () => {
    expect(pageStep(1, 1, true)).toEqual({ shown: true, text: '1 / 1+쪽', prev: false, next: true })
    // 저장한 쪽이 전체보다 크면 그 쪽까지 있는 것으로 본다
    expect(pageStep(5, 3).text).toBe('5 / 5쪽')
  })
})
