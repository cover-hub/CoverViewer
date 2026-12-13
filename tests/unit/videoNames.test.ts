import { describe, expect, it } from 'vitest'
import { fixCodeInName, isCompanion, isNonDmmCode, mentionsName, nameHits } from '@shared/videoNames'
import { normalizeCode } from '../../src/main/videos/relink'

const first = (name: string) => nameHits(name)[0]

describe('영상 이름에서 품번 찾기', () => {
  it('사이트 접두·화질 표시가 붙은 보통 품번', () => {
    expect(first('site800.com@SSIS-001')).toMatchObject({ code: 'SSIS-001', how: 'code' })
    expect(first('SSNI-674(1080P)@18P2P')).toMatchObject({ code: 'SSNI-674', how: 'code' })
    expect(first('PRED-221@site000.com_무엇#이든')).toMatchObject({ code: 'PRED-221', how: 'code' })
    expect(first('[FHD]ipx-100 제목')).toMatchObject({ code: 'IPX-100', how: 'code' })
  })

  it('자막 표시 C·UC는 뗀 후보도 낸다', () => {
    expect(first('SSIS-001-C')).toMatchObject({ code: 'SSIS-001' })
    expect(nameHits('SSIS-001C').map((h) => h.code)).toEqual(['SSIS-001C', 'SSIS-001'])
    expect(nameHits('SSIS-001UC').map((h) => h.code)).toContain('SSIS-001')
  })

  it('분할 번호', () => {
    expect(first('[Abc.la]abp-721cd1')).toMatchObject({ code: 'ABP-721', part: 1 })
    expect(first('[Abc.la]abp-721cd2')).toMatchObject({ code: 'ABP-721', part: 2 })
    expect(first('SSIS-001-part2')).toMatchObject({ code: 'SSIS-001', part: 2 })
    expect(first('SSIS-001-2')).toMatchObject({ code: 'SSIS-001', part: 2 })
    expect(first('SSIS-001-C-1')).toMatchObject({ code: 'SSIS-001', part: 1 })
    expect(first('SSIS-001')).toMatchObject({ part: null })
  })

  it('하이픈 없는 이름은 검수 후보 (plain)', () => {
    expect(first('ssis001')).toMatchObject({ code: 'SSIS-001', how: 'plain' })
    expect(first('YMDD935A')).toMatchObject({ code: 'YMDD-935', how: 'plain', part: 1 })
    expect(first('YMDD935B')).toMatchObject({ code: 'YMDD-935', part: 2 })
    // 앞에 날짜, 뒤에 화질이 붙은 이름
    expect(first('0719miae092FHD')).toMatchObject({ code: 'MIAE-092', how: 'plain' })
    expect(first('0320-abp119HD')).toMatchObject({ code: 'ABP-119', how: 'plain' })
    expect(first('site1080.com@pppd00543hhb')).toMatchObject({ code: 'PPPD-543', how: 'plain' })
  })

  it('MGS 아마추어 계열은 DMM 밖', () => {
    expect(first('abcd.cc@259LUXU-1216')).toMatchObject({ code: 'LUXU-1216', how: 'code' })
    expect(isNonDmmCode('LUXU-1216')).toBe(true)
    expect(isNonDmmCode('GANA-100')).toBe(true)
  })

  it('글자 사이에 점을 넣은 이름은 검수 후보 (dotted)', () => {
    expect(nameHits('EPORNER.COM - [w2fclaklk3v] I.P.X-997 - Nishimiya')).toContainEqual({ code: 'IPX-997', how: 'dotted', part: null })
    expect(nameHits('EPORNER.COM - [vGI7V8yvScU] I.P X-762 - Nishi')).toContainEqual({ code: 'IPX-762', how: 'dotted', part: null })
    expect(nameHits('EPORNER.COM - [JnGWrNbuyna] I.P.Z.Z 244 Nishi')).toContainEqual({ code: 'IPZZ-244', how: 'dotted', part: null })
  })

  it('FC2·무수정은 작품 데이터 밖 품번', () => {
    expect(first('FC2-PPV-1234567')).toMatchObject({ code: 'FC2-PPV-1234567', how: 'fc2' })
    expect(first('fc2ppv 1234567 제목')).toMatchObject({ code: 'FC2-PPV-1234567' })
    // 번호 뒤의 _1·_02는 분할 번호 (실제 이름), _1080p는 아니다
    expect(first('FC2-PPV-1520624_1')).toMatchObject({ code: 'FC2-PPV-1520624', part: 1 })
    expect(first('[xyz.la]FC2-ppv-437689_02')).toMatchObject({ code: 'FC2-PPV-437689', part: 2 })
    expect(first('FC2-PPV-1234567_1080p').part).toBeNull()
    expect(first('FC2-PPV-1234567').part).toBeNull()
    expect(nameHits('391309_3xplanet_Caribbeancom_010124-001')).toContainEqual({ code: 'CARIB-010124-001', how: 'uncensored', part: null })
    expect(nameHits('site800.com@011225-001-CARIB')).toContainEqual({ code: 'CARIB-011225-001', how: 'uncensored', part: null })
    expect(nameHits('398333_3xplanet_1Pondo_021724_001')).toContainEqual({ code: '1PONDO-021724-001', how: 'uncensored', part: null })
    expect(nameHits('HEYZO-1234 제목')).toContainEqual({ code: 'HEYZO-1234', how: 'uncensored', part: null })
    expect(isNonDmmCode('FC2-PPV-1234567')).toBe(true)
    expect(isNonDmmCode('SSIS-001')).toBe(false)
  })

  it('품번이 없는 이름', () => {
    for (const name of ['Massage.Creep.-.Gigi.Rivera', 'brazzersexxtra.24.01.12.emiri.momota', 'aquarium2', '20170212144334_X265', 'home - 영상 (1)', '[01]', '582']) {
      expect(nameHits(name), name).toEqual([])
    }
  })
})

describe('검수·이름 바꾸기 도우미', () => {
  it('배우 이름이 파일 이름에 있는지', () => {
    expect(mentionsName('EPORNER.COM - I.P.X-997 - Yume Nishimiya', ['Yume Nishimiya', '西宮ゆめ'])).toBe(true)
    expect(mentionsName('I.P.X-997 Nishimiya', ['Nishimiya Yume'])).toBe(true)
    expect(mentionsName('葵つかさ SSIS-001', ['Tsukasa Aoi', '葵つかさ'])).toBe(true)
    // 짧은 단어(Aoi)는 우연히 겹칠 수 있어 보지 않는다
    expect(mentionsName('aoi blue', ['Tsukasa Aoi'])).toBe(false)
    expect(mentionsName('IPX-997', ['Yume Nishimiya'])).toBe(false)
  })

  it('이름 속 품번 부분만 고친다 (앞뒤는 그대로)', () => {
    expect(fixCodeInName('접두-miae092fhd', 'MIAE-092')).toBe('접두-miae-092fhd')
    expect(fixCodeInName('0719miae092FHD', 'MIAE-092')).toBe('0719miae-092FHD')
    expect(fixCodeInName('0320-abp119HD', 'ABP-119')).toBe('0320-abp-119HD')
    expect(fixCodeInName('site1080.com@pppd00543hhb', 'PPPD-543')).toBe('site1080.com@pppd-00543hhb')
    expect(fixCodeInName('abp408.Uncen', 'ABP-408')).toBe('abp-408.Uncen')
    expect(fixCodeInName('ABP462 Nao Wakana', 'ABP-462')).toBe('ABP-462 Nao Wakana')
    expect(fixCodeInName('ABP 462 Nao', 'ABP-462')).toBe('ABP-462 Nao')
    expect(fixCodeInName('EPORNER.COM - [w2f] I.P.X-997 - Nishimiya Yume (1080)', 'IPX-997')).toBe('EPORNER.COM - [w2f] IPX-997 - Nishimiya Yume (1080)')
    expect(fixCodeInName('EPORNER.COM - [v] I.P X-762 - Nishi', 'IPX-762')).toBe('EPORNER.COM - [v] IPX-762 - Nishi')
    expect(fixCodeInName('EPORNER.COM - [J] I.P.Z.Z 244 Nishi', 'IPZZ-244')).toBe('EPORNER.COM - [J] IPZZ-244 Nishi')
    // 이미 바르거나 이름에 그 품번이 없으면 그대로 (null)
    expect(fixCodeInName('site800.com@SSIS-001', 'SSIS-001')).toBeNull()
    expect(fixCodeInName('random clip', 'SSIS-002')).toBeNull()
    expect(fixCodeInName('ipx1000', 'IPX-100')).toBeNull()
  })

  it('고친 이름은 다시 훑어도 같은 품번으로 읽힌다', () => {
    for (const [name, code] of [
      ['0719miae-092FHD', 'MIAE-092'],
      ['site1080.com@pppd-00543hhb', 'PPPD-543'],
      ['0320-abp-119HD', 'ABP-119'],
      // 사이트 주소 뒤 하이픈 (com-0202bf…를 COM-202BF로 읽지 않게)
      ['site2048.com-0202bf-567-h264', 'BF-567'],
      ['site2048.com-1024dasd-467-h264', 'DASD-467'],
      // 품번이 주소 앞에 오면 그대로
      ['IPX-487_site000.com_무엇', 'IPX-487'],
      ['EPORNER.COM - [w2f] IPX-997 - Nishimiya', 'IPX-997'],
    ]) {
      expect(
        nameHits(name)
          .filter((h) => h.how === 'code')
          .map((h) => h.code),
        name,
      ).toContain(code)
    }
  })

  it('같은 이름 자막', () => {
    expect(isCompanion('IPX-997', 'IPX-997.srt')).toBe(true)
    expect(isCompanion('IPX-997', 'ipx-997.ko.srt')).toBe(true)
    expect(isCompanion('IPX-997', 'IPX-997.chs.ass')).toBe(true)
    expect(isCompanion('IPX-997', 'IPX-9970.srt')).toBe(false)
    expect(isCompanion('IPX-997', 'IPX-997-1.srt')).toBe(false)
    expect(isCompanion('IPX-997', 'IPX-997.mp4')).toBe(false)
  })

  it('직접 쓴 품번 맞추기', () => {
    expect(normalizeCode(' ipx997 ')).toBe('IPX-997')
    expect(normalizeCode('IPX-997')).toBe('IPX-997')
    expect(normalizeCode('fc2 ppv 1234567')).toBe('FC2-PPV-1234567')
    expect(() => normalizeCode('없음')).toThrow()
  })
})
