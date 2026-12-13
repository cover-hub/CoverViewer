import { describe, expect, it } from 'vitest'
import { cleanTranslation, kanaTitle, koTitleQuery, needsTranslation, prepareTitle, titleHash } from '@shared/titleKo'

describe('제목 번역 앞뒤 처리', () => {
  it('일본어 글자가 없는 제목은 번역하지 않는다', () => {
    expect(needsTranslation('ERO PLAN 2')).toBe(false)
    expect(needsTranslation('MAX GIRLS 2')).toBe(false)
    expect(needsTranslation('人妻 10人')).toBe(true)
    expect(needsTranslation('みく')).toBe(true)
  })

  it('히라가나 이름뿐인 짧은 제목은 소리대로 옮긴다', () => {
    expect(kanaTitle('けいこ')).toBe('케이코')
    expect(kanaTitle('めいめい')).toBe('메이메이')
    expect(kanaTitle('きょうかさん')).toBe('쿄카 씨')
    expect(kanaTitle('ゆいちゃん')).toBe('유이 짱')
    expect(kanaTitle('みおり 3')).toBe('미오리 3')
    expect(kanaTitle('ゆい（20）')).toBe('유이(20)')
    // 긴 것·가타카나·한자는 모델로
    expect(kanaTitle('いけないことしちゃおうよ')).toBeNull()
    expect(kanaTitle('ハーレム')).toBeNull()
    expect(kanaTitle('奈緒')).toBeNull()
  })

  it('출연 배우 이름과 업계 용어를 한국어로 바꿔 넣는다', () => {
    const names = [{ ja: '葵つかさ', ko: '아오이 츠카사' }]
    expect(prepareTitle('禁欲の果てに 葵つかさ', names)).toBe('禁欲の果てに 아오이 츠카사')
    expect(prepareTitle('人妻10人中出しナンパ 2')).toBe('유부녀10人질내사정헌팅 2')
    expect(prepareTitle('生中出しSEX')).toBe('생 질내사정SEX')
    // 가나 세 글자 이하 이름은 띄어져 있을 때만 (温泉めぐり는 "온천 순례"라는 낱말)
    const meguri = [{ ja: 'めぐり', ko: '메구리' }]
    expect(prepareTitle('最高級 誘惑巨乳エステ めぐり', meguri)).toBe('最高級 誘惑巨乳エステ 메구리')
    expect(prepareTitle('温泉めぐり', meguri)).toBe('温泉めぐり')
  })

  it('결과 정리: 한 줄로, 자주 틀리는 말 고치기, 한글 없으면 버림', () => {
    expect(cleanTranslation('最高級ソープ', '최고급 솝')).toEqual({ text: '최고급 소프', retry: false })
    expect(cleanTranslation('人妻', '인아내\n')).toEqual({ text: '유부녀', retry: false })
    expect(cleanTranslation('ERO PLAN 2', 'ERO PLAN 2')).toEqual({ text: null, retry: true })
    expect(cleanTranslation('フライングゲットナンパ', '플라잉 게ット 헌팅')).toEqual({ text: '플라잉 게ット 헌팅', retry: true })
    expect(cleanTranslation('タイトル', '"제목"')).toEqual({ text: '제목', retry: false })
    expect(cleanTranslation('短い', '아'.repeat(80)).text).toBeNull()
  })

  it('원제 해시와 한글 검색어', () => {
    expect(titleHash('禁欲の果てに')).toBe(titleHash('禁欲の果てに'))
    expect(titleHash('禁欲の果てに')).not.toBe(titleHash('禁欲の果てに 2'))
    expect(Number.isSafeInteger(titleHash('x'.repeat(200)))).toBe(true)
    expect(koTitleQuery(['아내', '친구'])).toBe('"아내"* AND "친구"*')
  })
})
