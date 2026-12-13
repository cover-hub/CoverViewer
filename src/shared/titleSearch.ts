// 한글 제목 검색어와 모델의 일본어 답을 정리한다. 품번 검색·자동완성에는 번역을 쓰지 않는다.
import { cleanText, findCodes } from './codes'
import type { SearchRequest } from './types'

export const HANGUL_WORD = /[가-힣]/
export const SEARCH_TRANSLATE_PROMPT = 'Translate the following text into Japanese. Note that you should only output the translated result without any additional explanation:'

/** 검색에서 한글 제목 조건이 되는 낱말만. 함께 넣은 일본어·영어 조건은 그대로 둔다. */
export function koreanSearchText(req: SearchRequest): string {
  const text = cleanText(req.text).trim()
  const quoted = /^"(.+)"$/.exec(text)
  if (!quoted && !req.terms.some((t) => !t.exclude) && findCodes(text).length) return ''
  const ko = (quoted?.[1] ?? text)
    .split(/\s+/)
    .filter((w) => HANGUL_WORD.test(w))
    .join(' ')
  return ko.length <= 500 ? ko : ''
}

/** 잘린 답·빈 답·한글이 남은 답·여러 줄의 설명은 검색과 캐시에 쓰지 않는다. */
export function cleanJapaneseQuery(text: string, cut = false): string | null {
  const ja = text
    .trim()
    .replace(/^["「『](.*)["」』]$/, '$1')
    .trim()
  if (cut || !ja || ja.length > 500 || [...ja].some((c) => c.charCodeAt(0) < 32) || HANGUL_WORD.test(ja) || !/[ぁ-ヿ㐀-鿿]/.test(ja)) return null
  return ja.replace(/\s+/g, ' ')
}
