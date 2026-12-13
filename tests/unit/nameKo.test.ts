import { describe, expect, it } from 'vitest'
import { kanaWordToHangul, koName, mainName, romajiToKana, splitAliases } from '@shared/nameKo'

describe('가나 → 한글 (커뮤니티 표기)', () => {
  it('つ=츠, か·た=카·타, ん=ㄴ, っ=ㅅ', () => {
    expect(kanaWordToHangul('つかさ')).toBe('츠카사')
    expect(kanaWordToHangul('かざま')).toBe('카자마')
    expect(kanaWordToHangul('たかはし')).toBe('타카하시')
    expect(kanaWordToHangul('かれん')).toBe('카렌')
    expect(kanaWordToHangul('はっとり')).toBe('핫토리')
    expect(kanaWordToHangul('しんむら')).toBe('신무라')
  })

  it('오우 장음만 줄이고 나머지 장음은 둔다', () => {
    expect(kanaWordToHangul('さとう')).toBe('사토')
    expect(kanaWordToHangul('しょうだ')).toBe('쇼다')
    expect(kanaWordToHangul('ほうじょう')).toBe('호조')
    expect(kanaWordToHangul('りょうこ')).toBe('료코')
    expect(kanaWordToHangul('おおつき')).toBe('오오츠키')
    expect(kanaWordToHangul('ゆうき')).toBe('유우키')
    expect(kanaWordToHangul('れいこ')).toBe('레이코')
    expect(kanaWordToHangul('にいむら')).toBe('니이무라')
    expect(kanaWordToHangul('エリー')).toBe('에리')
  })

  it('요음·외래어 소리·따로 쓴 탁점', () => {
    expect(kanaWordToHangul('きょうこ')).toBe('쿄코')
    expect(kanaWordToHangul('じゅりあ')).toBe('주리아')
    expect(kanaWordToHangul('ちひろ')).toBe('치히로')
    expect(kanaWordToHangul('てぃな')).toBe('티나')
    expect(kanaWordToHangul('か゛')).toBe('가')
    expect(kanaWordToHangul('ﾕｲ')).toBe('유이')
  })
})

describe('이름 띄어쓰기와 다른 이름', () => {
  it('로마자로 성과 이름을 나눈다 (장음은 앞 낱말에)', () => {
    expect(koName('波多野結衣', 'はたのゆい', 'Yui Hatano')).toBe('하타노 유이')
    expect(koName('さとう遥希', 'さとうはるき', 'Haruki Sato')).toBe('사토 하루키')
    expect(koName('翔田千里', 'しょうだちさと', 'Chisato Shoda')).toBe('쇼다 치사토')
    expect(koName('北条麻妃', 'ほうじょうまき', 'Maki Hojo')).toBe('호조 마키')
    expect(koName('大槻ひびき', 'おおつきひびき', 'Hibiki Otsuki')).toBe('오오츠키 히비키')
    expect(koName('結城みさ', 'ゆうきみさ', 'Misa Yuki')).toBe('유우키 미사')
    expect(koName('篠田ゆう', 'しのだゆう', 'Yu Shinoda')).toBe('시노다 유우')
    expect(koName('新村あかり', 'にいむらあかり', 'Akari Niimura')).toBe('니이무라 아카리')
    expect(koName('羽月希', 'はづきのぞみ', 'Nozomi Hatzuki')).toBe('하즈키 노조미')
    expect(koName('葵つかさ', 'あおいつかさ', 'Tsukasa Aoi')).toBe('아오이 츠카사')
    expect(koName('つぼみ', 'つぼみ', 'Tsubomi')).toBe('츠보미')
  })

  it('괄호 속 다른 이름은 따로 바꾼다', () => {
    expect(koName('川上ゆう（森野雫）', 'かわかみゆう（もりのしずく）', 'Yu Kawakami (Shizuku Morino)')).toBe('카와카미 유우 (모리노 시즈쿠)')
    expect(koName('晶エリー（新井エリー、大沢佑香）', 'あきらえりー（あらいえりー、おおさわゆうか）', 'Elly Akira (Elly Arai, Yuka Osawa)')).toBe(
      '아키라 에리 (아라이 에리, 오오사와 유우카)',
    )
    // 로마자가 다른 이름 것만 있으면 한자·가나 경계로 나눈다
    expect(koName('森沢かな（飯岡かなこ）', 'もりさわかな（いいおかかなこ）', 'Kanako Ioka')).toBe('모리사와 카나 (이이오카 카나코)')
    expect(splitAliases('Reiko Sawamura (Honami Takasaka, Masumi Takasaka)')).toEqual({ main: 'Reiko Sawamura', aliases: ['Honami Takasaka', 'Masumi Takasaka'] })
    expect(mainName('카와카미 유우 (모리노 시즈쿠)')).toBe('카와카미 유우')
  })

  it('예명은 로마자와 같은 순서로도 나눈다 (감독)', () => {
    expect(koName('ドラゴン西川', 'どらごんにしかわ', 'Dragon Nishikawa')).toBe('도라곤 니시카와')
    expect(koName('三島六三郎', 'みしまろくさぶろう', 'Rokusaburo Mishima')).toBe('미시마 로쿠사부로')
  })

  it('가나가 없으면 로마자로 만든다', () => {
    expect(romajiToKana('Tsukasa')).toBe('つかさ')
    expect(romajiToKana('Konno')).toBe('こんの')
    expect(romajiToKana('Hatta')).toBe('はった')
    expect(koName(null, null, 'Hitomi Fujiwara')).toBe('후지와라 히토미')
    expect(koName(null, null, 'Minami(26)')).toBe('미나미 (26)')
    expect(koName('ちひろ', null, 'Chihiro')).toBe('치히로')
    // 일본어로 읽을 수 없는 외국 이름은 만들지 않는다
    expect(koName(null, null, 'Edyn Blair')).toBeNull()
  })
})
