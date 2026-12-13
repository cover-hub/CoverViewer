import { describe, expect, it } from 'vitest'
import { clampRating, fileRating, ratingOf, ratingText, splitExt, stripRating, withRating } from '@shared/rating'
import { nameHits } from '@shared/videoNames'
import { playKey } from '@shared/videoTypes'

describe('내 평점 (이름의 ㅁ)', () => {
  it('실제 이름 모양에서 읽는다', () => {
    expect(ratingOf('SSIS-001ㅁㅁ')).toBe(2)
    expect(ratingOf('ㅁㅁsite800.com@SSIS-001')).toBe(2)
    expect(ratingOf('ㅁㅁㅁ[99z.me]dasd-554')).toBe(3)
    expect(ratingOf('site800.com@EBWH-054 ㅁㅁ')).toBe(2)
    // 끝의 _ 뒤에 붙은 것도 끝으로 본다
    expect(ratingOf('site800.com@ADN-714ㅁㅁ_')).toBe(2)
    // 가운데 것은 평점이 아니다 (끝의 것을 읽는다)
    expect(ratingOf('site600.com@STARS-225Aㅁㅁㅁ_UNCENSORED_LEAKED_NOWATERMARKㅁ')).toBe(1)
    expect(ratingOf('ABPㅁ-721')).toBe(0)
    expect(ratingOf('SSIS-001')).toBe(0)
    // 4개가 넘으면 4점. 조합형 ᄆ(U+1106)은 읽지 않는다: 맥에서 온 NFD 이름의 첫소리 (마돈나)
    expect(ratingOf('SSIS-001ㅁㅁㅁㅁㅁ')).toBe(4)
    expect(ratingOf('SSIS-001ᄆᄆ')).toBe(0)
    expect(ratingOf('마돈나'.normalize('NFD'))).toBe(0)
    expect(withRating('마돈나'.normalize('NFD'), 0)).toBe('마돈나'.normalize('NFD'))
  })

  it('ㅁ 부분만 바꾼다', () => {
    expect(withRating('SSIS-001', 2)).toBe('SSIS-001ㅁㅁ')
    expect(withRating('SSIS-001ㅁ', 3)).toBe('SSIS-001ㅁㅁㅁ')
    expect(withRating('SSIS-001ㅁㅁ', 0)).toBe('SSIS-001')
    expect(withRating('ㅁㅁsite800.com@SSIS-001', 4)).toBe('ㅁㅁㅁㅁsite800.com@SSIS-001')
    expect(withRating('ㅁㅁsite800.com@SSIS-001', 0)).toBe('site800.com@SSIS-001')
    expect(withRating('site800.com@ADN-714ㅁㅁ_', 1)).toBe('site800.com@ADN-714ㅁ_')
    // 지울 때는 사이의 빈칸 하나도 지운다 (붙일 때는 그대로)
    expect(withRating('site800.com@EBWH-054 ㅁㅁ', 0)).toBe('site800.com@EBWH-054')
    expect(withRating('site800.com@EBWH-054 ㅁㅁ', 3)).toBe('site800.com@EBWH-054 ㅁㅁㅁ')
    expect(withRating('ㅁ 제목', 0)).toBe('제목')
    expect(withRating('SSIS-001', 0)).toBe('SSIS-001')
    expect(stripRating('ㅁㅁPRED-142')).toBe('PRED-142')
  })

  it('품번 찾기는 평점 표시를 빼고 본다', () => {
    // 앞에 ㅁ이 붙어도 사이트 주소(hhd800)를 품번으로 읽지 않는다
    expect(nameHits('ㅁㅁsite800.com@LULU-258').map((h) => h.code)).toEqual(['LULU-258'])
    expect(nameHits('SSIS-001ㅁㅁㅁ')[0]).toMatchObject({ code: 'SSIS-001', how: 'code' })
    expect(nameHits('abp-721cd2ㅁ')[0]).toMatchObject({ code: 'ABP-721', part: 2 })
  })

  it('품번 없는 파일의 재생 기록 열쇠는 평점을 바꿔도 같다', () => {
    const f = { kind: 'none' as const, code: null, name: 'random clip.mp4', size: 10 }
    expect(playKey(f)).toBe('file:random clip.mp4|10')
    expect(playKey({ ...f, name: 'Random Clipㅁㅁ.mp4' })).toBe('file:random clip.mp4|10')
    expect(playKey({ ...f, kind: 'catalog', code: 'SSIS-001', name: 'SSIS-001ㅁ.mp4' })).toBe('SSIS-001')
  })

  it('도우미', () => {
    expect(splitExt('a.b.mp4')).toEqual(['a.b', '.mp4'])
    expect(splitExt('DVD 제목')).toEqual(['DVD 제목', ''])
    expect(fileRating({ name: 'SSIS-001ㅁㅁ.mp4' })).toBe(2)
    expect(fileRating({ name: '제목ㅁ', dvd: true })).toBe(1)
    expect(clampRating(9)).toBe(4)
    expect(clampRating('x')).toBe(0)
    expect(clampRating(-1)).toBe(0)
    expect(ratingText(3)).toBe('■■■□')
  })
})
