import { describe, expect, it } from 'vitest'
import { dupSignature, type VideoFile } from '@shared/videoTypes'
import { dhash, grayOf, groupNoCode, hashDistance, noCodeLinked, noCodeMatch, seriesNames, type NoCodeItem } from '@shared/nocodeDups'
import { splitExt } from '@shared/rating'
import { codeName, nameParts } from '@shared/codeName'
import {
  adoptDefault,
  dupListView,
  editionOf,
  findDupGroups,
  findNoCodeGroups,
  groupDuplicates,
  lengthsDiffer,
  maxRating,
  needsPick,
  pickKeep,
  pickPlace,
} from '../../src/renderer/src/dups'
import { dupChoice } from '../../src/renderer/src/dupPlan'

let n = 0
const file = (name: string, p: Partial<VideoFile> = {}): VideoFile => ({
  id: `f${++n}`,
  root: 'r',
  rel: name,
  name,
  dir: '',
  size: 100,
  mtime: 1,
  kind: 'catalog',
  code: 'SSIS-001',
  how: 'name',
  part: null,
  subs: 0,
  dvd: false,
  review: null,
  ...p,
})

describe('중복 묶음', () => {
  it('판 표시 (실제 이름)', () => {
    expect(editionOf('JUQ-208-uncensored-nyap2p.com.mp4')).toBe('무수정')
    expect(editionOf('ABW-043-nyap2p.com.mp4')).toBe('무수정')
    expect(editionOf('(______) MIDE-095 (Uncensored Leaked).mp4')).toBe('무수정')
    expect(editionOf('site800.com@MIMK-082_uncensored.mp4')).toBe('무수정')
    expect(editionOf('CAWD-743-AI.mp4')).toBe('AI')
    expect(editionOf('HND-659-린네 토우카-자막 - AV쏘걸-AVSogirl.mp4')).toBe('자막판')
    expect(editionOf('PRED-148-미타니 아카리-자막 - 면허 합숙 NTR.ts')).toBe('자막판')
    expect(editionOf('site800.com@SSIS-001.mp4')).toBe('')
    // 배우 이름 Ai, 낱말 속 AI는 판 표시가 아니다
    expect(editionOf('SSIS-001 Ai Hongo.mp4')).toBe('')
    expect(editionOf('MAIKO-001.mp4')).toBe('')
  })

  it('품번 이름으로 바꾼 꼬리표(-C·UC·LTX)도 판 표시로 읽는다', () => {
    expect(editionOf('SSIS-001 UC.mp4', 'SSIS-001')).toBe('무수정')
    expect(editionOf('SSIS-001 cd2-C UC ㅁㅁ.mp4', 'SSIS-001')).toBe('무수정·중국어 자막')
    expect(editionOf('SSIS-181-LTX.mp4', 'SSIS-181')).toBe('LTX')
    expect(editionOf('SSIS-001-C.mp4', 'SSIS-001')).toBe('중국어 자막')
    expect(editionOf('SSIS-001-U.mp4', 'SSIS-001')).toBe('무수정')
    // 화질·평점·분할은 판이 아니다. 품번을 모르면 바로 뒤의 글자를 추측하지 않는다
    expect(editionOf('SSIS-001 cd2 4K ㅁㅁㅁ.mp4', 'SSIS-001')).toBe('')
    expect(editionOf('SSIS-001-C.mp4')).toBe('')
    // 품번 이름으로 바꾸기 전과 뒤의 판 표시가 같아야 한다 (AI·nyap2p·쏘걸은 바꾸기가 남기지 않는다)
    for (const name of [
      'site800.com@SSIS-001-uncensored.mp4',
      'SSIS-001-UC.mp4',
      '[LTX模型破解]SSIS-001-UC.mp4',
      'SSIS-001-C_cd2.mkv',
      'SSIS-001 이름-자막.mp4',
      'site.com@ssis001fhd.mp4',
    ]) {
      const parts = nameParts(splitExt(name)[0], 'SSIS-001', null)
      expect([name, editionOf(codeName(name, 'SSIS-001', parts.part, parts.tags), 'SSIS-001')]).toEqual([name, editionOf(name, 'SSIS-001')])
    }
  })

  it('바꾼 이름의 무수정판과 일반판은 길이·해상도가 같아도 남길 파일을 미리 고르지 않는다', () => {
    const hd = { width: 1920, height: 1080, duration: 7200 }
    const uc = file('SSIS-001 UC.mp4', { size: 2, ...hd })
    const plain = file('SSIS-001.mp4', { size: 1, ...hd })
    const [g] = findDupGroups(new Map([['SSIS-001', { files: [uc, plain] }]]), new Set())
    expect(g.editions).toBe(true)
    expect(dupChoice(g, {}, () => false).keep).toBeNull()
    // -C는 묶음의 품번을 알아야 읽힌다
    const c = file('SSIS-001-C.mp4', { size: 2, ...hd })
    expect(findDupGroups(new Map([['SSIS-001', { files: [c, plain] }]]), new Set())[0].editions).toBe(true)
  })

  it('길이가 크게 다르면 (품번 폴더 안의 광고, 잘린 파일) 남길 파일을 미리 고르지 않는다', () => {
    // 실제 묶음의 모양: 품번 폴더에 든 2MB·11초·2160x1080 광고와 5.5GB·2시간 본편
    const ad = file('ad.mp4', { how: 'folder', size: 2e6, width: 2160, height: 1080, duration: 11 })
    const main = file('SSIS-001.mp4', { size: 5.5e9, width: 1920, height: 1080, duration: 7300 })
    expect(pickKeep([ad, main], () => false)).toBe(ad)
    const [g] = findDupGroups(new Map([['SSIS-001', { files: [ad, main] }]]), new Set())
    expect(needsPick(g)).toBe(true)
    expect(dupChoice(g, {}, () => false).keep).toBeNull()
    expect(dupListView([g], 'ready', 'spare', () => true)).toEqual([])
    // 광고의 정보만 먼저 읽혔거나 둘 다 아직 모를 때도 크기로 막는다
    expect(lengthsDiffer([ad, { ...main, width: null, height: null, duration: null }])).toBe(true)
    expect(
      lengthsDiffer([
        { ...ad, duration: null },
        { ...main, duration: null },
      ]),
    ).toBe(true)
    // 경계: 60초까지, 짧은 쪽이 긴 쪽의 90% 이상이면 미리 고른다
    const len = (a: number, b: number) => lengthsDiffer([file('a.mp4', { duration: a }), file('b.mp4', { duration: b })])
    expect([len(7200, 7260), len(7200, 7260.5), len(90, 100), len(89, 100)]).toEqual([false, true, false, true])
    // 길이를 모를 때 크기 차이가 10배까지면 지금처럼 고른다 (다른 인코딩)
    const size = (a: number, b: number) => lengthsDiffer([file('a.mp4', { size: a }), file('b.mp4', { size: b })])
    expect([size(1, 10), size(1, 10.1)]).toEqual([false, true])
  })

  it('같은 분할끼리, 크기까지 같으면 분할 번호가 달라도 한 묶음', () => {
    const a = file('STARS-225.mp4', { size: 5205764455 })
    const b = file('site600.com@STARS-225_UNCENSORED.mp4', { size: 5205764455 })
    const c = file('site600.com@STARS-225Aㅁㅁㅁ.mp4', { size: 5205764455, part: 1 })
    expect(groupDuplicates([a, b, c]).map((g) => g.length)).toEqual([3])
    // 진짜 분할 (크기 다름)은 묶지 않는다
    const p1 = file('abp-721cd1.mp4', { part: 1, size: 10 })
    const p2 = file('abp-721cd2.mp4', { part: 2, size: 11 })
    expect(groupDuplicates([p1, p2])).toEqual([])
    // 크기가 같은 진짜 분할 (1GB 조각)도, 다리 놓기(1부 A·1부 B, 그리고 B와 크기가 같은 2부 C)도 묶지 않는다
    expect(groupDuplicates([file('x cd1.mp4', { part: 1, size: 7 }), file('x cd2.mp4', { part: 2, size: 7 })])).toEqual([])
    const ga = file('a.mp4', { part: 1, size: 500 })
    const gb = file('b.mp4', { part: 1, size: 400 })
    const gc = file('c.mp4', { part: 2, size: 400 })
    expect(groupDuplicates([ga, gb, gc]).map((g) => g.map((f) => f.name).sort())).toEqual([['a.mp4', 'b.mp4']])
  })

  it('중복 아님으로 둔 묶음은 빼고, 판이 섞이면 표시한다', () => {
    const a = file('SSIS-001.mp4', { size: 1 })
    const b = file('SSIS-001-uncensored-nyap2p.com.mp4', { size: 2 })
    const owned = new Map([['SSIS-001', { files: [a, b] }]])
    const [g] = findDupGroups(owned, new Set())
    expect(g).toMatchObject({ code: 'SSIS-001', editions: true, sameSize: false })
    expect(findDupGroups(owned, new Set([dupSignature([a, b])]))).toEqual([])
    // 이름만 판 표시가 다르고 크기까지 같으면 같은 파일 (판 다름이 아니다)
    const same = file('MIDE-095 (Uncensored Leaked).mp4', { size: 1 })
    expect(findDupGroups(new Map([['SSIS-001', { files: [a, same] }]]), new Set())[0]).toMatchObject({ editions: false, sameSize: true })
    // 평점을 바꿔 이름이 달라져도 같은 표시
    expect(dupSignature([{ ...a, name: 'SSIS-001ㅁㅁ.mp4' }, b])).toBe(g.signature)
  })

  it('남길 파일: 해상도 → 평점 → 배우 폴더 → 자막 → 크기', () => {
    const hd = file('a.mp4', { width: 1920, height: 1080, size: 1 })
    const sd = file('b.mp4', { width: 1280, height: 720, size: 9, subs: 1 })
    expect(pickKeep([sd, hd], () => false)).toBe(hd)
    // 해상도가 같으면 평점, 그다음 배우 폴더
    const rated = file('SSIS-001ㅁㅁ.mp4', { width: 1920, height: 1080 })
    const plain = file('SSIS-001.mp4', { width: 1920, height: 1080, size: 999 })
    expect(pickKeep([plain, rated], () => false)).toBe(rated)
    const inAF = file('x.mp4', { width: 1920, height: 1080, mtime: 0 })
    const outAF = file('y.mp4', { width: 1920, height: 1080, mtime: 9 })
    expect(pickKeep([outAF, inAF], (f) => f === inAF)).toBe(inAF)
  })

  it('둘 자리·자막 데려오기·평점 기본값', () => {
    const keep = file('down.mp4', { duration: 7200 })
    const af = file('actress.mp4', { subs: 1, duration: 7201 })
    expect(pickPlace([keep, af], keep, (f) => f === af)).toBe(af)
    expect(pickPlace([keep, af], keep, () => false)).toBe(keep)
    expect(adoptDefault(keep, af)).toBe(true)
    expect(adoptDefault({ ...keep, duration: 7000 }, af)).toBe(false)
    expect(adoptDefault({ ...keep, subs: 1 }, af)).toBe(false)
    expect(adoptDefault(keep, keep)).toBe(false)
    expect(maxRating([file('a ㅁ.mp4'), file('bㅁㅁㅁ.mp4'), file('c.mp4')])).toBe(3)
  })
})

describe('품번 없는 영상의 중복', () => {
  const H = '0123456789abcdef'
  /** 앞에서부터 n칸(16진수 한 자리마다 1비트)을 뒤집은 dHash: H와의 차이가 n */
  const flip = (h: string, n: number) => [...h].map((c, i) => (i < n ? (parseInt(c, 16) ^ 1).toString(16) : c)).join('')
  const FAR = [...H].map((c) => (15 - parseInt(c, 16)).toString(16)).join('')
  const item = (p: Partial<NoCodeItem>): NoCodeItem => ({ name: 'x.mp4', size: 100, duration: null, hash: null, ...p })
  const nc = (name: string, p: Partial<VideoFile> = {}) => file(name, { kind: 'none', code: null, how: 'nocode', ...p })

  it('썸네일 dHash: 오른쪽보다 밝으면 1, 거의 한 색이면 만들지 않는다', () => {
    const row = (dir: 1 | -1) => Array.from({ length: 72 }, (_, i) => 100 + dir * (i % 9) * 10)
    expect(dhash(row(-1))).toBe('ffffffffffffffff')
    expect(dhash(row(1))).toBe('0000000000000000')
    expect(dhash(Array.from({ length: 72 }, () => 40))).toBeNull()
    expect(dhash(Array.from({ length: 72 }, (_, i) => 40 + (i % 5)))).toBeNull()
    // RGBA·BGRA 모두 세 색의 평균
    expect(grayOf([30, 60, 90, 255, 0, 0, 0, 255])).toEqual([60, 0])
    expect(hashDistance(H, H)).toBe(0)
    expect(hashDistance(H, flip(H, 7))).toBe(7)
    expect(hashDistance(H, FAR)).toBe(64)
  })

  it('크기까지 같으면 같음 (길이·장면이 분명히 다르면 아님), 크기가 다르면 길이와 장면이 둘 다 맞아야 비슷함', () => {
    expect(noCodeMatch(item({}), item({}))).toBe('same')
    expect(noCodeMatch(item({ duration: 60 }), item({ duration: 61.9 }))).toBe('same')
    expect(noCodeMatch(item({ duration: 60 }), item({ duration: 63 }))).toBeNull()
    expect(noCodeMatch(item({ hash: H }), item({ hash: flip(H, 13) }))).toBe('same')
    expect(noCodeMatch(item({ hash: H }), item({ hash: flip(H, 14) }))).toBeNull()
    expect(noCodeMatch(item({ size: 0 }), item({ size: 0 }))).toBeNull()
    // 크기가 다름: 길이 1.5초·장면 8칸 안, 또는 길이 0.2초·장면 13칸 안
    const a = item({ size: 100, duration: 600, hash: H })
    expect(noCodeMatch(a, item({ size: 300, duration: 601.4, hash: flip(H, 8) }))).toBe('similar')
    expect(noCodeMatch(a, item({ size: 300, duration: 601.6, hash: flip(H, 2) }))).toBeNull()
    expect(noCodeMatch(a, item({ size: 300, duration: 600.1, hash: flip(H, 13) }))).toBe('similar')
    expect(noCodeMatch(a, item({ size: 300, duration: 600.5, hash: flip(H, 13) }))).toBeNull()
    // 크기가 98% 넘게 비슷해도 장면이 다르면 (트위터 140초처럼 길이가 정해진 영상) 아니다
    expect(noCodeMatch(item({ size: 1000, duration: 140, hash: H }), item({ size: 999, duration: 140, hash: FAR }))).toBeNull()
    // 길이나 장면을 모르면 크기가 다른 것은 묶지 않는다
    expect(noCodeMatch(a, item({ size: 300, duration: 600, hash: null }))).toBeNull()
    expect(noCodeMatch(a, item({ size: 300, duration: null, hash: H }))).toBeNull()
    // 묶음: 짝이 이어지면 하나, 한 덩어리인지 다시 보기
    const b = item({ name: 'b', size: 300, duration: 600.1, hash: flip(H, 3) })
    const c = item({ name: 'c', size: 300 })
    const z = item({ name: 'z', size: 500, duration: 600, hash: FAR })
    expect(groupNoCode([a, b, c, z]).map((g) => g.map((i) => i.name ?? '').length)).toEqual([3])
    expect(noCodeLinked([a, b])).toBe(true)
    expect(noCodeLinked([a, z])).toBe(false)
    expect(noCodeLinked([a])).toBe(false)
  })

  it('연번 이름 (1편·2편, 前編·後編, ①②, cd1·cd2, 전각 숫자)', () => {
    for (const [x, y] of [
      ['ep1.mp4', 'ep2.mp4'],
      ['旅行 前編.mp4', '旅行 後編.mp4'],
      ['clip_1.mp4', 'clip_2.mp4'],
      ['Movie part1.mkv', 'Movie part2.mkv'],
      ['abc CD1.avi', 'abc cd2.avi'],
      ['Disc 1.mp4', 'Disc 2.mp4'],
      ['【密会】①.mp4', '【密会】②.mp4'],
      ['영상１.mp4', '영상２.mp4'],
      ['OnlyFans_Mia_Melano 15.mp4', 'OnlyFans_Mia_Melano 60.mp4'],
    ])
      expect(seriesNames(x, y), `${x} / ${y}`).toBe(true)
    for (const [x, y] of [
      ['same.mp4', 'sameㅁㅁ.mp4'],
      ['same.mp4', 'same.mkv'],
      ['【密会】スマホ撮り [240102](1).mp4', '【密会】スマホ撮り.mp4'],
      ['2-1.mp4', 'LINE_MOVIE_1540819499362.mp4'],
      // 브라우저 사본 번호만 다른 것은 연번이 아니라 같은 영상의 사본
      ['Clip - Example.com (1).mp4', 'Clip - Example.com (2).mp4'],
      ['Clip - Example.com (1).mp4', 'Clip - Example.com.mp4'],
    ])
      expect(seriesNames(x, y), `${x} / ${y}`).toBe(false)
  })

  it('묶음: 크기까지 같으면 미리 고르고, 비슷함·장면을 모르는 연번 이름은 고르지 않는다. 품번 있는 파일·검수·DVD는 넣지 않는다', () => {
    const a = nc('trip.mp4', { size: 500, duration: 60, phash: H })
    const b = nc('trip (1).mp4', { size: 500, root: 'r2' })
    const c = nc('trip copy.mp4', { size: 500 })
    const x = nc('show.mp4', { size: 800, duration: 1200, phash: H })
    const y = nc('show 1080p.mkv', { size: 2000, duration: 1200.1, phash: flip(H, 12) })
    const e1 = nc('ep1.mp4', { size: 700 })
    const e2 = nc('ep2.mp4', { size: 700 })
    const others = [
      file('SSIS-001.mp4', { size: 500 }),
      nc('ssis001.mp4', { size: 500, review: { code: 'SSIS-001', how: 'plain', workId: 1, title: null, actresses: [], actressMatch: false } }),
      nc('DVD1', { size: 500, dvd: true }),
      nc('long.mp4', { size: 900, duration: 100 }),
      nc('long2.mp4', { size: 900, duration: 200 }),
    ]
    const groups = findNoCodeGroups([a, b, c, x, y, e1, e2, ...others], new Set())
    const by = (name: string) => groups.find((g) => g.files.some((f) => f.name === name))!
    expect(groups).toHaveLength(3)
    expect(by('trip.mp4')).toMatchObject({ code: '', nocode: 'same', sameSize: true, series: false, noDefault: false })
    expect(by('trip.mp4').files.map((f) => f.name)).toEqual(['trip (1).mp4', 'trip copy.mp4', 'trip.mp4'])
    expect(needsPick(by('trip.mp4'))).toBe(false)
    expect(by('show.mp4')).toMatchObject({ nocode: 'similar', sameSize: false, noDefault: true })
    expect(needsPick(by('show.mp4'))).toBe(true)
    expect(by('ep1.mp4')).toMatchObject({ nocode: 'same', series: true, noDefault: true })
    // 연번 이름이라도 장면까지 같으면 미리 고른다
    const sameScene = findNoCodeGroups(
      [
        { ...e1, phash: H },
        { ...e2, phash: flip(H, 1) },
      ],
      new Set(),
    )
    expect(sameScene[0]).toMatchObject({ series: true, noDefault: false })
  })

  it('중복 아님: 평점을 뺀 이름·크기로 기억해 다시 훑어도(번호·경로가 바뀌어도) 남고, 파일이 늘면 다시 보인다', () => {
    const a = nc('trip.mp4', { size: 500 })
    const b = nc('trip (1).mp4', { size: 500 })
    const [g] = findNoCodeGroups([a, b], new Set())
    const notDup = new Set([g.signature])
    expect(findNoCodeGroups([a, b], notDup)).toEqual([])
    // 다시 훑어 번호·폴더·드라이브가 바뀌어도, 평점을 바꿔도 같은 표시
    const moved = [nc('tripㅁㅁ.mp4', { size: 500, root: 'other', rel: 'x\\tripㅁㅁ.mp4' }), nc('trip (1).mp4', { size: 500, root: 'other' })]
    expect(findNoCodeGroups(moved, notDup)).toEqual([])
    // 같은 파일이 하나 더 생기면 새 묶음으로 다시 보인다
    expect(findNoCodeGroups([...moved, nc('trip again.mp4', { size: 500 })], notDup)[0].files).toHaveLength(3)
  })
})
