// 검색창 자동완성의 판단 (window.api를 읽지 않는 순수 모듈).
import type { Suggestion } from '@shared/types'

/** 받은 자동완성: 어떤 입력(앞뒤 공백을 뗀 글)으로 받은 것인지 함께 둔다 */
export interface SuggestState {
  query: string
  items: Suggestion[]
  sel: number
}

export const EMPTY_SUGGEST: SuggestState = { query: '', items: [], sel: -1 }

/** 이 자동완성이 지금 입력에 맞는 응답인가 (입력을 바꾼 뒤 새 응답이 오기 전이면 아니다) */
export function suggestFresh(state: SuggestState, text: string): boolean {
  const t = text.trim()
  return t !== '' && state.query === t
}

/**
 * Enter로 고를 제안의 번호. 지금 입력과 맞는 응답에서 고른 제안만 고르고,
 * 응답이 오기 전(이전 입력의 제안이 남아 있음)이면 null: 입력한 글 그대로 검색한다.
 */
export function enterPick(state: SuggestState, text: string, listShown: boolean): number | null {
  if (!listShown || !suggestFresh(state, text)) return null
  return state.sel >= 0 && state.sel < state.items.length ? state.sel : null
}

/**
 * 제안 옆 작품 수의 설명. 수는 작품 데이터에 그 이름으로 오른 전체 수(가져올 때 센 값)라 검색 결과 수와 다를 수 있다.
 * 입력마다 무거운 검색을 더 하지 않으려고 같은 조건으로 다시 세지 않는다.
 */
export const SUGGEST_COUNT_TITLE = '작품 데이터의 전체 수입니다. 다른 판 묶기·가리기·발매 연도 등 검색 조건을 적용하기 전이라 검색 결과 수와 다를 수 있습니다'
