import { describe, expect, it } from 'vitest'
import { EMPTY_SUGGEST, enterPick, SUGGEST_COUNT_TITLE, suggestFresh, type SuggestState } from '../../src/renderer/src/searchBarView'

const actress: SuggestState = {
  query: '波多野結衣',
  items: [{ kind: 'actress', id: 1, label: '波多野結衣', count: 2430 }],
  sel: 0,
}

describe('자동완성 Enter', () => {
  it('지금 입력과 맞는 응답에서 고른 제안을 Enter로 고른다', () => {
    expect(enterPick(actress, '波多野結衣', true)).toBe(0)
    // 앞뒤 공백은 같은 입력으로 본다 (요청도 뗀 글로 보낸다)
    expect(enterPick(actress, ' 波多野結衣 ', true)).toBe(0)
  })

  it('입력을 바꾼 뒤 새 응답이 오기 전 Enter는 이전 제안을 고르지 않는다', () => {
    expect(suggestFresh(actress, '卍GROUP')).toBe(false)
    expect(enterPick(actress, '卍GROUP', true)).toBeNull()
    // 이전 입력 뒤에 글을 더 넣은 경우도 같다
    expect(enterPick(actress, '波多野結衣 2', true)).toBeNull()
  })

  it('새 응답이 오면 그 응답의 고른 제안을 쓴다', () => {
    const label: SuggestState = { query: '卍GROUP', items: [{ kind: 'label', id: 9, label: '卍GROUP', count: 8099 }], sel: 0 }
    expect(enterPick(label, '卍GROUP', true)).toBe(0)
  })

  it('목록이 닫혔거나 고른 것이 없으면 입력한 글 그대로 검색한다', () => {
    expect(enterPick(actress, '波多野結衣', false)).toBeNull()
    expect(enterPick({ ...actress, sel: -1 }, '波多野結衣', true)).toBeNull()
    expect(enterPick({ ...actress, sel: 5 }, '波多野結衣', true)).toBeNull()
    expect(enterPick(EMPTY_SUGGEST, '', true)).toBeNull()
    expect(suggestFresh(EMPTY_SUGGEST, '  ')).toBe(false)
  })
})

describe('자동완성 작품 수 설명', () => {
  it('판 묶기·가리기·검색 조건 적용 전 수라고 알린다', () => {
    for (const word of ['판 묶기', '가리기', '조건', '적용하기 전']) expect(SUGGEST_COUNT_TITLE).toContain(word)
  })
})
