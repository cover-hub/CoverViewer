// 비슷한 작품의 작은 규칙: 제목 주제어 뽑기, 같은 작품의 다른 판 알아보기. 실제 데이터로 고르는 결과는 tests/live/similar.live.test.ts.
import { describe, expect, it } from 'vitest'
import { titleKeywords } from '../../src/main/catalog/query/corpusStats'
import { isVariant, variantKey } from '../../src/main/catalog/query/variants'

describe('비슷한 작품', () => {
  it('제목에서 한자·가타카나 3자 이상 낱말을 주제어 후보로 뽑고 배우 이름은 뺀다', () => {
    expect(titleKeywords('「妊娠させてください…」 托卵NTR同窓会 種無し旦那に耐えかねて 宇流木さらら', ['宇流木さらら'])).toEqual(['同窓会'])
    expect(titleKeywords('【VR】伝説の昭和グルメ風俗トップレス牛丼屋', [])).toEqual(['グルメ', 'トップレス', '牛丼屋'])
    // 배우 이름의 한자는 주제어가 아니다
    expect(titleKeywords('河北彩花の濃厚な唾液性交', ['河北彩花'])).toEqual(['唾液性交'])
    // 장음만 다른 것은 같은 낱말
    expect(titleKeywords('マッサージー店', [])).toEqual(['マッサージ'])
  })

  it('같은 작품의 다른 판(한정판·앞 글자 붙은 품번·특전만 다른 판)을 알아본다', () => {
    const k = (code: string, prefix: string, num: number, title: string, date = '2026-10-16') => variantKey(code, prefix, num, title, date)
    const base = k('MXGS-1450', 'MXGS', 1450, '性生活に満足できない若妻が同窓会で裏切り行為 巴ひかり')
    expect(isVariant(base, k('MXGS-1450D', 'MXGS', 1450, '【FANZA限定】性生活に満足できない若妻が同窓会で裏切り行為 巴ひかり パンティとチェキ付き'))).toBe(true)
    expect(isVariant(k('SNOS-392', 'SNOS', 392, 'あ', '2026-10-01'), k('TKSNOS-392', 'TKSNOS', 392, 'い', '2026-10-14'))).toBe(true)
    expect(isVariant(k('YMDD-502', 'YMDD', 502, 'こころ', '2026-01-03'), k('D7YMDD502', 'DYMDD', 0, '【FANZA限定】シロウト観察モニタリング', '2026-01-02'))).toBe(true)
    // 특전만 다른 한정판끼리 (같은 날, 앞부분이 같음)
    expect(
      isVariant(
        k('D7YMDD502', 'DYMDD', 0, '【FANZA限定】シロウト観察モニタリング 生ハメ中出しタイムアタック！ 痴女って パンティ付き', '2026-01-02'),
        k('D6YMDD502', 'DYMDD', 0, '【FANZA限定】シロウト観察モニタリング 生ハメ中出しタイムアタック！ 痴女って チェキ付き', '2026-01-02'),
      ),
    ).toBe(true)
    // 한 글자 차이 계열, 같은 시리즈의 다른 작품(끝의 배우 이름이 다름)은 다른 작품
    expect(isVariant(k('SSIS-500', 'SSIS', 500, 'あいう'), k('SIS-500', 'SIS', 500, 'かきく'))).toBe(false)
    expect(
      isVariant(
        k('APNS-424', 'APNS', 424, '「妊娠させてください…」 托卵NTR同窓会 種無し旦那に耐えかねて 宇流木さらら', '2026-10-10'),
        k('APNS-400', 'APNS', 400, '「妊娠させてください…」 托卵NTR同窓会 種無し旦那に耐えかねて あかね麗', '2026-02-07'),
      ),
    ).toBe(false)
  })
})
