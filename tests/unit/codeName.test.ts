// 품번 이름으로 바꾸기의 새 이름 (@shared/codeName, 순수 함수): 실제 이름 모양에서 품번만 남기고 평점 ㅁ(자리·띄어쓰기)·분할 표시·확장자를 지키며,
// 바꾼 이름을 훑기(nameHits)가 같은 품번·같은 분할 번호로 다시 읽는지 (다시 읽지 못하는 이름은 만들지 않는다).
import { describe, expect, it } from 'vitest'
import { ratingOf, ratingParts, splitExt, stripRating } from '@shared/rating'
import { nameHits } from '@shared/videoNames'
import { codeName, codePart, midMark, nameParts, otherCodes, sameCodeAgain } from '@shared/codeName'

/** 훑기처럼: 이름에서 찾은 보통 품번 후보 중 code의 분할 번호 (정한 품번이면 assigned로 null) */
function scannedPart(name: string, code: string, assigned: boolean): number | null {
  if (assigned) return null
  return nameHits(splitExt(name)[0]).find((h) => h.code === code)?.part ?? null
}

/** 새 이름 (scan.ts가 찾은 품번·분할 번호 → codePart → codeName) */
function rename(name: string, code: string, assigned = false): string {
  const p = nameParts(splitExt(name)[0], code, scannedPart(name, code, assigned))
  return codeName(name, code, p.part, p.tags)
}

describe('새 이름: 품번만 남긴다', () => {
  // [지금 이름, 품번, 새 이름, 정한 품번인지(검수 승인·직접 지정)]
  const cases: [string, string, string, boolean?][] = [
    // 소유자가 든 예
    ['site.com@miae092fhd ㅁㅁ.mp4', 'MIAE-092', 'MIAE-092 ㅁㅁ.mp4', true],
    ['SSIS-001-C_cd2.mkv', 'SSIS-001', 'SSIS-001 cd2-C.mkv'],
    // 사이트 주소·화질 표시·꼬리 글자
    ['site800.com@SSIS-001.mp4', 'SSIS-001', 'SSIS-001.mp4'],
    ['SSNI-674(1080P)@18P2P.mp4', 'SSNI-674', 'SSNI-674.mp4'],
    ['[Abc.la]abp-721cd1.avi', 'ABP-721', 'ABP-721 cd1.avi'],
    ['ipx-997 FHD.mp4', 'IPX-997', 'IPX-997.mp4'],
    ['IPX-997 [4K] 60FPS.mkv', 'IPX-997', 'IPX-997 4K.mkv'],
    ['4K SSIS-001 [HEVC].mkv', 'SSIS-001', 'SSIS-001 4K.mkv'],
    ['[字幕]SSIS-001 中文字幕.mp4', 'SSIS-001', 'SSIS-001.mp4'],
    ['site2048.com-0202ssis001-h264.mp4', 'SSIS-001', 'SSIS-001.mp4', true],
    ['EPORNER.COM - [aB1] I.P.X-997 - Yume Nishimiya.mp4', 'IPX-997', 'IPX-997.mp4', true],
    ['0719miae092FHD.mp4', 'MIAE-092', 'MIAE-092.mp4', true],
    ['3xplanet_SSIS-001_Tsukasa Aoi 葵つかさ.wmv', 'SSIS-001', 'SSIS-001.wmv'],
    // 판본 꼬리표 (소유자 결정 2026-10-17): 중국어 자막 -C, 무수정·유출 UC, 4K, 한글 자막판 (분할이 아니다)
    ['SSIS-001-C.mp4', 'SSIS-001', 'SSIS-001-C.mp4'],
    ['juy-006-C.mp4', 'JUY-006', 'JUY-006-C.mp4'],
    ['SSIS-001C.mp4', 'SSIS-001', 'SSIS-001-C.mp4'],
    ['SSIS-001_ch.mp4', 'SSIS-001', 'SSIS-001-C.mp4'],
    ['SSIS-001-UC.mp4', 'SSIS-001', 'SSIS-001-C UC.mp4'],
    ['SSIS-001-U.mp4', 'SSIS-001', 'SSIS-001 UC.mp4'],
    ['site600.com@STAR-931_UNCENSORED_LEAKED_NOWATERMARK.mp4', 'STAR-931', 'STAR-931 UC.mp4'],
    ['JUQ-208-uncensored-nyap2p.com.mp4', 'JUQ-208', 'JUQ-208 UC.mp4'],
    ['MIGD-584_Uncen.mp4', 'MIGD-584', 'MIGD-584 UC.mp4'],
    ['[無修正][流出] SSIS-001.mp4', 'SSIS-001', 'SSIS-001 UC.mp4'],
    ['SSIS-001 Mosaic Removed, Uncensored.mp4', 'SSIS-001', 'SSIS-001 UC.mp4'],
    // LTX 판 (소유자 결정 2026-11-04): 소유자 폴더의 실제 이름 모양
    ['123456.com@SSIS-181-LTX.mp4', 'SSIS-181', 'SSIS-181 LTX.mp4'],
    ['123456.com@[LTX模型破解]SGKI-108-UC.mp4', 'SGKI-108', 'SGKI-108-C UC LTX.mp4'],
    ['123456.com@SSIS-465-UC.mp4', 'SSIS-465', 'SSIS-465-C UC.mp4'],
    ['SSIS-181 cd2 LTX ㅁㅁ.mp4', 'SSIS-181', 'SSIS-181 cd2 LTX ㅁㅁ.mp4'],
    ['ALTX-001.mp4', 'ALTX-001', 'ALTX-001.mp4'],
    ['mdon-039-4k.mp4', 'MDON-039', 'MDON-039 4K.mp4'],
    ['4k999.com@JUR-837ㅁㅁ.mp4', 'JUR-837', 'JUR-837ㅁㅁ.mp4'],
    ['MIAE-062-사자나미 아야-자막 - 지역양아치들에게 빼앗긴 여자친구.ts', 'MIAE-062', 'MIAE-062 자막.ts'],
    ['[한글자막AV ]MIMK-064 형수님.mp4', 'MIMK-064', 'MIMK-064 자막.mp4'],
    ['ABW-087 無修正 流出 cd2 ㅁㅁ.mp4', 'ABW-087', 'ABW-087 cd2 UC ㅁㅁ.mp4'],
    ['ABW-087-C_cd2 uncensored 4K 자막ㅁ.mp4', 'ABW-087', 'ABW-087 cd2-C UC 4K 자막ㅁ.mp4'],
    ['ㅁㅁSSIS-001-C.mp4', 'SSIS-001', 'ㅁㅁSSIS-001-C.mp4'],
    // 판본 표시·앞 유통 번호·앞자리 0·소문자
    ['abf-005bod.mp4', 'ABF-005', 'ABF-005.mp4'],
    ['300MIUM-001.mp4', 'MIUM-001', 'MIUM-001.mp4'],
    ['SSIS-0001.mp4', 'SSIS-001', 'SSIS-001.mp4'],
    ['ssis-001.mp4', 'SSIS-001', 'SSIS-001.mp4'],
    ['ssis-001.MP4', 'SSIS-001', 'SSIS-001.MP4'],
    // 분할: 모두 " cdN" 하나의 모양으로
    ['SSIS-001 part2.mp4', 'SSIS-001', 'SSIS-001 cd2.mp4'],
    ['SSIS-001-pt.1.mp4', 'SSIS-001', 'SSIS-001 cd1.mp4'],
    ['SSIS-001_2.mp4', 'SSIS-001', 'SSIS-001 cd2.mp4'],
    ['SSIS-001-A.mp4', 'SSIS-001', 'SSIS-001 cd1.mp4'],
    ['SSIS-001-B.mp4', 'SSIS-001', 'SSIS-001 cd2.mp4'],
    ['YMDD935A.mp4', 'YMDD-935', 'YMDD-935 cd1.mp4', true],
    ['SSIS-001 disc 2 ㅁ.mp4', 'SSIS-001', 'SSIS-001 cd2 ㅁ.mp4'],
    ['FC2-PPV-1234567_1.mp4', 'FC2-PPV-1234567', 'FC2-PPV-1234567 cd1.mp4'],
    // 위 폴더 이름이 품번인 영상 (이름에는 품번이 없다)
    ['cd1.mp4', 'SSIS-001', 'SSIS-001 cd1.mp4', true],
    ['video.mp4', 'SSIS-001', 'SSIS-001.mp4', true],
    // 평점 ㅁ: 앞·끝, 이름과의 띄어쓰기 그대로 (끝의 _는 빠진다)
    ['EBWH-054 ㅁㅁ.mp4', 'EBWH-054', 'EBWH-054 ㅁㅁ.mp4'],
    ['SSIS-001ㅁㅁㅁ.mp4', 'SSIS-001', 'SSIS-001ㅁㅁㅁ.mp4'],
    ['site800.com@ADN-714ㅁㅁ_.mp4', 'ADN-714', 'ADN-714ㅁㅁ.mp4'],
    ['ㅁㅁsite800.com@SSIS-001.mp4', 'SSIS-001', 'ㅁㅁSSIS-001.mp4'],
    ['ㅁㅁ site800.com@SSIS-001.mp4', 'SSIS-001', 'ㅁㅁ SSIS-001.mp4'],
    ['[Abc.la]abp-721cd2 ㅁ.avi', 'ABP-721', 'ABP-721 cd2 ㅁ.avi'],
    // 무수정 계열 (정한 품번)
    ['Caribbeancom 010124-001 이름.mp4', 'CARIB-010124-001', 'CARIB-010124-001.mp4', true],
  ]
  it.each(cases)('%s → %s', (from, code, to, assigned) => {
    expect(rename(from, code, assigned === true)).toBe(to)
  })

  it('바꾼 이름은 훑기가 같은 품번·같은 분할 번호로 다시 읽고, 평점도 그대로다', () => {
    for (const [from, code, , assigned] of cases) {
      const { part, tags } = nameParts(splitExt(from)[0], code, scannedPart(from, code, assigned === true))
      const to = codeName(from, code, part, tags)
      expect(sameCodeAgain(to, code, part), `${from} → ${to}`).toBe(true)
      expect(otherCodes(splitExt(to)[0], code), to).toBe(false)
      const hit = nameHits(splitExt(to)[0])[0]
      expect(hit, to).toMatchObject({ code, part })
      expect(ratingOf(splitExt(to)[0]), to).toBe(ratingOf(splitExt(from)[0]))
      // 평점을 뺀 이름은 품번(과 분할 표시·꼬리표)뿐이다
      expect(stripRating(splitExt(to)[0]).startsWith(part === null ? code : `${code} cd${part}`), to).toBe(true)
      // 같은 이름을 다시 지으면 그대로 (이미 품번 이름): 꼬리표도 다시 읽는다
      const again = nameParts(splitExt(to)[0], code, nameHits(splitExt(to)[0])[0].part)
      expect(again.tags, to).toEqual(tags)
      expect(codeName(to, code, again.part, again.tags)).toBe(to)
    }
  })

  it('다시 읽지 못하는 이름은 알아본다: 번호 뒤에 글자가 붙은 품번의 분할 표시', () => {
    // AOZ-301Z cd2는 훑기가 분할을 숫자 바로 뒤에서만 찾아 cd2를 읽지 못한다 → 바꾸지 않는다 (codeNames.ts의 roundtrip)
    expect(sameCodeAgain(codeName('aoz301z_cd2.mp4', 'AOZ-301Z', 2), 'AOZ-301Z', 2)).toBe(false)
    expect(sameCodeAgain(codeName('aoz301z.mp4', 'AOZ-301Z', null), 'AOZ-301Z', null)).toBe(true)
    // 다른 품번으로 읽히면 아니다
    expect(sameCodeAgain('SSIS-001.mp4', 'SSIS-002', null)).toBe(false)
    expect(sameCodeAgain('SSIS-001 cd1.mp4', 'SSIS-001', null)).toBe(false)
  })

  it('분할 번호: 품번 글자를 분할로 읽지 않고, 영문 낱말 속 part·cd는 분할이 아니다', () => {
    expect(codePart('Apartment2 SSIS-001', 'SSIS-001', null)).toBe(null)
    expect(codePart('PT-012 sample', 'PT-012', null)).toBe(null)
    expect(codePart('ABCD-123 abcd2', 'ABCD-123', null)).toBe(null)
    expect(codePart('SSIS-001 [CD 2]', 'SSIS-001', null)).toBe(2)
    // 훑기가 찾은 분할이 먼저다
    expect(codePart('abp-721cd1 part2', 'ABP-721', 1)).toBe(1)
  })

  it('A·B는 글자 분할로 표시하고 (짝 확인은 계획이), -C는 분할 글자가 아니다', () => {
    expect(nameParts('ppt-016A', 'PPT-016', 1)).toMatchObject({ part: 1, letter: true })
    expect(nameParts('DANDY-481B', 'DANDY-481', 2)).toMatchObject({ part: 2, letter: true })
    expect(nameParts('SSIS-001-A', 'SSIS-001', null)).toMatchObject({ part: 1, letter: true })
    expect(nameParts('SSIS-001-C', 'SSIS-001', null)).toMatchObject({ part: null, letter: false, tags: { c: true } })
    expect(nameParts('abp-721cd1', 'ABP-721', 1)).toMatchObject({ part: 1, letter: false })
    // 다른 품번 모양·가운데 ㅁ
    expect(otherCodes('SSIS-001 259LUXU-1234 bonus', 'SSIS-001')).toBe(true)
    expect(otherCodes('SSIS-001 FC2-PPV-1234567', 'SSIS-001')).toBe(true)
    expect(otherCodes('site600.com@STARS-225A', 'STARS-225')).toBe(false)
    expect(otherCodes('juy-006-C', 'JUY-006')).toBe(false)
    expect(midMark('site600.com@STARS-225Aㅁㅁㅁ_UNCENSORED_LEAKED_NOWATERMARKㅁㅁㅁ')).toBe(true)
    expect(midMark('SSIS-001 ㅁㅁ')).toBe(false)
    expect(midMark('ㅁㅁSSIS-001')).toBe(false)
  })

  it('평점 모양 (ratingParts): 표시 글자·자리·띄어쓰기', () => {
    expect(ratingParts('EBWH-054 ㅁㅁ')).toEqual({ marks: 'ㅁㅁ', side: 'end', gap: ' ' })
    expect(ratingParts('ADN-714ㅁㅁ_')).toEqual({ marks: 'ㅁㅁ', side: 'end', gap: '' })
    expect(ratingParts('ㅁㅁ site800.com@SSIS-001')).toEqual({ marks: 'ㅁㅁ', side: 'start', gap: ' ' })
    expect(ratingParts('ㅁㅁㅁㅁㅁSSIS-001')).toEqual({ marks: 'ㅁㅁㅁㅁㅁ', side: 'start', gap: '' })
    expect(ratingParts('SSIS-001')).toBeNull()
  })
})

it('AI·nyap2p·쏘걸 표시는 새 이름에 남기지 않는다 (소유자 결정 2026-12-26)', () => {
  for (const name of ['SSIS-001-AI.mp4', 'SSIS-001-nyap2p.com.mp4', 'SSIS-001 - AV쏘걸-AVSogirl.mp4']) {
    const { part, tags } = nameParts(splitExt(name)[0], 'SSIS-001', null)
    expect([name, codeName(name, 'SSIS-001', part, tags)]).toEqual([name, 'SSIS-001.mp4'])
  }
})
