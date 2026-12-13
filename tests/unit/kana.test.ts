import { describe, expect, it } from 'vitest'
import { hangulToLoose, kanaToLoose, looseKey, personLooseKeys, romajiToLoose } from '@shared/kana'

describe('한글로 배우 이름 찾기', () => {
  const same = (kana: string, ...others: string[]) => {
    const k = kanaToLoose(kana)
    for (const o of others) expect(looseKey(o), `${o} ↔ ${kana}`).toBe(k)
  }

  it('가나와 한글 표기가 같은 키가 된다', () => {
    same('あおいつかさ', '아오이 츠카사', '아오이 쓰카사', 'Aoi Tsukasa')
    same('みかみゆあ', '미카미 유아')
    same('はたのゆい', '하타노 유이')
    same('すずもりれむ', '스즈모리 레무')
    same('こじまみなみ', '코지마 미나미', '고지마 미나미')
    same('かえでかれん', '카에데 카렌')
    same('しんむらあかり', '신무라 아카리')
    same('おくださき', '오쿠다 사키')
  })

  it('장음·요음 차이를 흡수한다', () => {
    expect(kanaToLoose('ゆうき')).toBe(hangulToLoose('유키'))
    expect(kanaToLoose('しょう')).toBe(hangulToLoose('쇼'))
    expect(kanaToLoose('ちゃん')).toBe(hangulToLoose('짱'))
    expect(kanaToLoose('ちゃん')).toBe(hangulToLoose('챵'))
    expect(kanaToLoose('りょう')).toBe(hangulToLoose('료'))
    expect(kanaToLoose('おおしま')).toBe(hangulToLoose('오시마'))
    expect(kanaToLoose('キャンディ')).toBe(kanaToLoose('きゃんでぃ'))
  })

  it('로마자는 이름·성 순서를 둘 다 넣는다', () => {
    expect(personLooseKeys('あおいつかさ', 'Tsukasa Aoi').split('|')).toEqual(['aoitukasa', 'tukasaaoi'])
    expect(romajiToLoose('Shun')).toBe('suN')
    expect(romajiToLoose('Ryouko')).toBe(kanaToLoose('りょうこ'))
  })

  it('키를 만들 수 없는 글자는 빈 문자열', () => {
    expect(looseKey('葵つかさ')).toBe('tukasa')
    expect(looseKey('人妻')).toBe('')
  })
})
