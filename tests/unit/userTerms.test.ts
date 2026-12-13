// 내 용어집: 저장 때 거르기, 고정 표와 합치기(내 용어 우선·긴 원문 먼저), 편집 글 ↔ 목록.
import { describe, expect, it } from 'vitest'
import { prepareTitle, TERMS } from '@shared/titleKo'
import { cleanUserTerms, mergeTerms, parseTermLines, termsToText, USER_TERMS_MAX, USER_TERM_LEN } from '@shared/userTerms'

describe('cleanUserTerms', () => {
  it('원문과 한국어가 모두 있는 것만, 다듬고 40자로 자르고, 같은 원문은 앞의 것만', () => {
    expect(
      cleanUserTerms([
        { ja: ' 熟女 ', ko: ' 숙녀 ' },
        { ja: '熟女', ko: '뒤' },
        { ja: '', ko: 'a' },
        { ja: 'b', ko: '  ' },
        { ja: 3, ko: 'c' },
        null,
        '문자',
        { ja: 'あ'.repeat(60), ko: '가'.repeat(60) },
      ]),
    ).toEqual([
      { ja: '熟女', ko: '숙녀' },
      { ja: 'あ'.repeat(USER_TERM_LEN), ko: '가'.repeat(USER_TERM_LEN) },
    ])
  })
  it('배열이 아니면 빈 목록, 500개까지', () => {
    expect(cleanUserTerms('x')).toEqual([])
    expect(cleanUserTerms(undefined)).toEqual([])
    expect(cleanUserTerms(Array.from({ length: 700 }, (_, i) => ({ ja: `원${i}`, ko: `한${i}` })))).toHaveLength(USER_TERMS_MAX)
  })
})

describe('mergeTerms', () => {
  it('내 용어가 없으면 고정 표와 같은 결과를 낸다 (바꿔 넣는 글이 같다)', () => {
    for (const t of ['人妻10人中出しナンパ 2', '生中出しSEX', '素人ハメ撮りパイズリ', '顔面騎乗イラマチオ'])
      expect(prepareTitle(t, [], mergeTerms([], TERMS))).toBe(prepareTitle(t))
  })
  it('같은 원문은 내 용어가 이긴다', () => {
    expect(prepareTitle('人妻の秘密', [], mergeTerms([{ ja: '人妻', ko: '아내' }], TERMS))).toBe('아내の秘密')
  })
  it('긴 원문부터 바꾼다: 내 짧은 용어가 긴 용어(生中出し)를 쪼개지 않는다', () => {
    const merged = mergeTerms([{ ja: '中出', ko: 'X' }], TERMS)
    expect(merged.findIndex(([ja]) => ja === '生中出し')).toBeLessThan(merged.findIndex(([ja]) => ja === '中出'))
    expect(prepareTitle('生中出しSEX', [], merged)).toBe('생 질내사정SEX')
  })
  it('내 용어를 더하면 모델에 보낼 원문에 들어간다', () => {
    expect(prepareTitle('熟女の誘惑', [], mergeTerms([{ ja: '熟女', ko: '숙녀' }], TERMS))).toBe('숙녀の誘惑')
  })
})

describe('편집 글', () => {
  it('"원문 = 한국어" 줄을 목록으로 (→·탭도 받고 빈 줄은 건너뛴다)', () => {
    const { terms, bad } = parseTermLines('熟女 = 숙녀\r\n\n人妻→아내\n巨乳\t거유\n')
    expect(terms).toEqual([
      { ja: '熟女', ko: '숙녀' },
      { ja: '人妻', ko: '아내' },
      { ja: '巨乳', ko: '거유' },
    ])
    expect(bad).toEqual([])
  })
  it('모양이 틀린 줄은 줄 번호로 알린다', () => {
    const { terms, bad } = parseTermLines('熟女 = 숙녀\n구분이 없는 줄\n= 한국어만\n원문만 =\n人妻 = 아내')
    expect(terms.map((t) => t.ja)).toEqual(['熟女', '人妻'])
    expect(bad).toEqual([2, 3, 4])
  })
  it('목록 ↔ 글이 되돌려진다', () => {
    const list = [
      { ja: '熟女', ko: '숙녀' },
      { ja: '人妻', ko: '아내' },
    ]
    expect(parseTermLines(termsToText(list)).terms).toEqual(list)
  })
})
