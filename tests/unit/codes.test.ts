import { describe, expect, it } from 'vitest'
import { catalogCode, codeFromCid, coverFileName, findCodes, makeImageURLs, parseCode, parsePrefix, parseRange } from '@shared/codes'

describe('품번 해석', () => {
  it('ShowCover와 같은 형식으로 맞춘다', () => {
    expect(parseCode('SSIS-001')?.code).toBe('SSIS-001')
    expect(parseCode('ssis001')?.code).toBe('SSIS-001')
    expect(parseCode('SSIS-0001')?.code).toBe('SSIS-001')
    expect(parseCode('STARS-1234')?.code).toBe('STARS-1234')
    expect(parseCode('AOZ-301Z')?.code).toBe('AOZ-301Z')
    expect(parseCode('ｓｓｉｓ－００１')?.code).toBe('SSIS-001')
  })
  it('유통 번호와 판본 표시를 뗀다', () => {
    expect(parseCode('300MIUM-001')?.code).toBe('MIUM-001')
    expect(parseCode('3DSVR-1056')?.code).toBe('DSVR-1056')
    expect(parseCode('4SSIS001')?.code).toBe('SSIS-001')
    expect(parseCode('ABF-005BOD')?.code).toBe('ABF-005')
    expect(parseCode('BSHD-014DOD')?.code).toBe('BSHD-014')
    expect(parseCode('IMO-014TK2')?.code).toBe('IMO-014')
    expect(parseCode('R-SDMT-115')?.code).toBe('SDMT-115')
    expect(parseCode('T28-100')?.code).toBe('T28-100')
  })
  it('품번이 아니면 null', () => {
    expect(parseCode('SSIS')).toBeNull()
    expect(parseCode('人妻')).toBeNull()
    expect(parseCode('')).toBeNull()
  })
  it('글에서 품번을 모두 찾는다', () => {
    expect(findCodes('오늘 본 것: SSIS-001, ipx-100\nABP-123 그리고 SSIS-001')).toEqual(['SSIS-001', 'IPX-100', 'ABP-123'])
    expect(findCodes('https://www.avdbs.com/menu/dvd.php?dvd_idx=1 MIDV-100')).toEqual(['MIDV-100'])
  })
  it('content_id로 품번을 만든다', () => {
    expect(codeFromCid('1stars00100')?.code).toBe('STARS-100')
    expect(codeFromCid('h_227jump02175')?.code).toBe('JUMP-2175')
    expect(codeFromCid('118tktabf356')?.code).toBe('ABF-356')
    expect(codeFromCid('ssis00001')?.code).toBe('SSIS-001')
    expect(catalogCode(null, 'mdq033').code).toBe('MDQ-033')
    expect(catalogCode('9SSIS-001', '9ssis001').code).toBe('SSIS-001')
  })
  it('dvd_id가 없는 FANZA 한정판 content_id도 계열·번호를 읽는다 (실제 덤프의 모양)', () => {
    // 계열 앞의 한정판 표시는 r18.dev의 dvd_id(D2GVH-595, K9SSIS-853)처럼 계열에 넣는다
    const parts = catalogCode(null, 'd7ymdd502')
    expect(parts).toEqual({ code: 'D7YMDD-502', prefix: 'D7YMDD', num: 502, suffix: '' })
    expect(catalogCode(null, 'd1agav181').code).toBe('D1AGAV-181')
    expect(catalogCode(null, 'k9snos355').code).toBe('K9SNOS-355')
    expect(catalogCode(null, 'ka9oae308').code).toBe('KA9OAE-308')
    expect(catalogCode(null, 'c9fway095').code).toBe('C9FWAY-095')
    expect(catalogCode(null, 'e1nvh079').code).toBe('E1NVH-079')
    expect(catalogCode(null, 'h_068mx3ds00007').code).toBe('MX3DS-007')
    expect(catalogCode('2S4DW001', '1872s4dw001').code).toBe('S4DW-001')
    // dvd_id가 있을 때와 같은 품번이 된다
    expect(catalogCode(null, 'd2gvh595').code).toBe(catalogCode('D2GVH-595', 'd2gvh595').code)
    expect(catalogCode(null, 'k9ssis853').code).toBe(catalogCode('K9SSIS-853', 'k9ssis853').code)
    // 끝의 특전판 표시 TK1·TK2는 dvd_id의 IMO-014TK2처럼 기본 품번으로 합친다. 다른 표시는 남긴다
    expect(catalogCode(null, '1ang014tk1').code).toBe('ANG-014')
    expect(catalogCode(null, '1nhdtc266tk3').code).toBe('NHDTC-266')
    expect(catalogCode(null, '1start498vec1').code).toBe('START-498VEC1')
    expect(catalogCode(null, '1stars00685h2').code).toBe('STARS-685H2')
    // 모양을 모르는 것은 예전처럼 content_id 그대로 (번호 0)
    for (const [dvd, cid] of [
      [null, '139d70100001'],
      [null, 'h_1724m988b00010'],
      ['TD005DV1262', 'td005dv1262'],
      [null, 'agmx00111jo01'],
      [null, '1dandy8kvr00001'],
    ] as const) {
      const p = catalogCode(dvd, cid)
      expect(p.num).toBe(0)
      expect(p.code).toBe(cid.toUpperCase())
    }
  })
  it('하이픈 없이 쓴 한정판 품번도 읽는다', () => {
    expect(parseCode('D7YMDD502')?.code).toBe('D7YMDD-502')
    expect(parseCode('d7ymdd-502')?.code).toBe('D7YMDD-502')
    expect(parseCode('K9SSIS853')?.code).toBe('K9SSIS-853')
    // 보통 품번은 그대로
    expect(parseCode('T28-100')?.code).toBe('T28-100')
    expect(parseCode('MXGS1450D')?.code).toBe('MXGS-1450D')
    expect(parseCode('TKSNOS392')?.code).toBe('TKSNOS-392')
  })
  it('범위와 계열', () => {
    const r = parseRange('SSIS-001~050')!
    expect(r.codes.length).toBe(50)
    expect(r.codes[0]).toBe('SSIS-001')
    expect(r.codes[49]).toBe('SSIS-050')
    expect(parseRange('ssis 1 ~ ssis 3')?.codes).toEqual(['SSIS-001', 'SSIS-002', 'SSIS-003'])
    expect(parseRange('ABP-1~5000', 100)?.truncated).toBe(true)
    expect(parsePrefix('SSIS')).toBe('SSIS')
    expect(parsePrefix('ssis-')).toBe('SSIS')
    expect(parsePrefix('A')).toBeNull()
  })
  it('ShowCover 규칙으로 표지 주소 후보를 만든다', () => {
    const urls = makeImageURLs('START-323')
    expect(urls[0]).toBe('https://pics.dmm.co.jp/mono/movie/1start323/1start323pl.jpg')
    expect(makeImageURLs('ABF-005')[0]).toContain('118abf005r')
    expect(makeImageURLs('KBI-111')[0]).toBe('https://image.mgstage.com/images/kanbi/336kbi/111/pb_e_336kbi-111.jpg')
    expect(makeImageURLs('SSIS-001', true).length).toBeGreaterThan(makeImageURLs('SSIS-001').length)
  })
  it('저장 파일 이름', () => {
    expect(coverFileName('SSIS-001', 800, 538)).toBe('SSIS-001_cover_800x538.jpg')
    expect(coverFileName('../x', 0, 0, 'png')).toBe('X_cover.png')
  })
})
