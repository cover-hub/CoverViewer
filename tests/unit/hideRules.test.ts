// 가리기 규칙 (@shared/hideRules). 제목 표본은 2026-10-06 덤프에서 가져온 실제 제목이다.
import { describe, expect, it } from 'vitest'
import { cleanHide, DEFAULT_HIDE, discCount, exceptOwn, HIDE_BIT, hiddenBy, hideMask, hidesAny, isSetTitle, kindBits, SET_TITLE_PROBES } from '@shared/hideRules'

describe('제목으로 보는 패키지·세트', () => {
  it('N枚組: 3枚組 이상은 늘, 2枚組는 4시간 이상일 때만', () => {
    expect(discCount('制服 ウブ揃い 610分完全盤6枚組')).toBe(6)
    expect(discCount('ロリ8時間 パイパン美少女DISC（2枚組）')).toBe(2)
    expect(discCount('BIGMORKAL TRIBUTEBOX 人妻・熟女 10枚組')).toBe(10)
    expect(discCount('全角 １２枚組')).toBe(12)
    expect(discCount('二枚組')).toBe(0)
    expect(isSetTitle('制服 ウブ揃い 610分完全盤6枚組', 610)).toBe(true)
    // 시간을 모르거나 짧게 적혀 있어도 3枚組 이상은 세트
    expect(isSetTitle('スクエアエンタテインメント団地妻16時間4枚組 【DISC.1】', null)).toBe(true)
    expect(isSetTitle('田舎のお母さんの青姦 8時間（2枚組）', 480)).toBe(true)
    // 짧은 2枚組는 보통 작품이 섞인다 (DVD+Blu-ray, 1~3시간짜리)
    expect(isSetTitle('実物大AV 赤井美月（2枚組）', 110)).toBe(false)
    expect(isSetTitle('明日花キララ ヌキたい！をフルサポート！！ （DVD＋Blu-ray Disc 2枚組）', 120)).toBe(false)
  })

  it('BOX·セット販売·コンプリート·まとめ는 4시간 이상이고 장소·동사가 아닐 때만', () => {
    expect(isSetTitle('純朴ロ●ータBOX 16時間', 962)).toBe(true)
    expect(isSetTitle('熟女・人妻アナルSEX50人10時間コンプリート', 600)).toBe(true)
    expect(isSetTitle('素人「神乳」まとめ4時間 1万人のおっぱい星人が選んだ！最高級天然おっぱい15人', 244)).toBe(true)
    // 4시간 미만
    expect(isSetTitle('Maids in Dream コンプリート版', 60)).toBe(false)
    expect(isSetTitle('顔バレVIP●ER素人まとめ 2 リクルートスーツから溢れる美巨乳', 123)).toBe(false)
    expect(isSetTitle('パンツ売りの少女 J○ぱんつ着衣性交セット販売中', 123)).toBe(false)
    // 장소·동사·대소문자
    expect(isSetTitle('ロ●ータ天国ニッポン！性犯罪の低年齢化！ カラオケBOXで輪●売春をさせられた中○生たち', 240)).toBe(false)
    expect(isSetTitle('盗撮 女性専用ビデオBOXでオナニーする熟女たち', 300)).toBe(false)
    expect(isSetTitle('SOD女子社員 ハダカになるより恥ずかしい脱ぎキャンBOX野球拳', 300)).toBe(false)
    expect(isSetTitle('Boin「JULIA」Box JULIA', 300)).toBe(false)
    expect(isSetTitle('ハメッ娘サークル 2 羞恥心ゼロのドスケベぎゃる5人。み〜んなまとめてヤッちゃいます！', 300)).toBe(false)
    expect(isSetTitle('【VR】【まとめ買い特典あり】働く！美咲かんな！', 300)).toBe(false)
    expect(isSetTitle(null, 600)).toBe(false)
  })

  it('색인으로 후보를 모을 낱말은 규칙이 보는 낱말을 모두 덮는다', () => {
    const titles = ['純朴ロ●ータBOX 16時間', '8時間（2枚組）', '１２枚組', 'コンプリート', 'まとめ4時間', 'セット販売']
    for (const t of titles) expect(SET_TITLE_PROBES.some((p) => t.toLowerCase().includes(p.toLowerCase()))).toBe(true)
  })
})

describe('가리는 종류', () => {
  const work = { genres: [] as string[], title: '普通の作品', runtime: 120, cast: 1 }

  it('장르·제목·출연 수로 종류를 정하고 켠 것만 가린다', () => {
    expect(hiddenBy(work, DEFAULT_HIDE)).toEqual([])
    expect(hiddenBy({ ...work, genres: ['セット商品'] }, DEFAULT_HIDE)).toEqual(['set'])
    expect(hiddenBy({ ...work, genres: ['女優ベスト・総集編'] }, DEFAULT_HIDE)).toEqual(['group'])
    expect(hiddenBy({ ...work, genres: ['イメージビデオ'] }, DEFAULT_HIDE)).toEqual(['image'])
    // アイドル・芸能人·特典付き・セット商品은 가리지 않는다
    expect(hiddenBy({ ...work, genres: ['アイドル・芸能人', '特典付き・セット商品'] }, DEFAULT_HIDE)).toEqual([])
    expect(hiddenBy({ ...work, title: '全6枚組' }, DEFAULT_HIDE)).toEqual(['set'])
    // 출연 수: 기본 10명 이상
    expect(hiddenBy({ ...work, cast: 9 }, DEFAULT_HIDE)).toEqual([])
    expect(hiddenBy({ ...work, cast: 10 }, DEFAULT_HIDE)).toEqual(['group'])
    expect(hiddenBy({ ...work, cast: 5 }, { ...DEFAULT_HIDE, groupCast: 4 })).toEqual(['group'])
    // 끈 종류는 가리지 않는다
    expect(hiddenBy({ ...work, genres: ['セット商品', 'イメージビデオ'], cast: 20 }, { ...DEFAULT_HIDE, set: false, group: false })).toEqual(['image'])
    expect(kindBits({ ...work, genres: ['福袋', 'ベスト・総集編'] })).toBe(HIDE_BIT.set | HIDE_BIT.group)
  })

  it('비트·켬 여부·기준 작품과 같은 종류는 빼기', () => {
    expect(hideMask(DEFAULT_HIDE)).toBe(7)
    expect(hideMask({ ...DEFAULT_HIDE, group: false })).toBe(HIDE_BIT.set | HIDE_BIT.image)
    expect(hidesAny(DEFAULT_HIDE)).toBe(true)
    expect(hidesAny({ ...DEFAULT_HIDE, set: false, group: false, image: false })).toBe(false)
    expect(hidesAny(null)).toBe(false)
    // 총집편을 보는 중이면 총집편·단체작은 가리지 않고, 세트·이미지 비디오는 가린다
    expect(exceptOwn(DEFAULT_HIDE, HIDE_BIT.group, 1)).toEqual({ ...DEFAULT_HIDE, group: false })
    // 출연이 많은 작품을 보는 중이면 단체작도
    expect(exceptOwn(DEFAULT_HIDE, 0, 12)).toEqual({ ...DEFAULT_HIDE, group: false })
    expect(exceptOwn(DEFAULT_HIDE, 0, 2)).toEqual(DEFAULT_HIDE)
  })

  it('설정 값 바로잡기', () => {
    expect(cleanHide(undefined)).toEqual(DEFAULT_HIDE)
    expect(cleanHide({ set: false, group: 'x', groupCast: 2 })).toEqual({ ...DEFAULT_HIDE, set: false, groupCast: 3 })
    expect(cleanHide({ groupCast: 1000 }).groupCast).toBe(50)
    expect(cleanHide({ groupCast: 'abc' }, { ...DEFAULT_HIDE, groupCast: 6 }).groupCast).toBe(6)
  })
})
