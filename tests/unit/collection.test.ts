// 수집 현황: 시리즈 수집 지도(발매일 옛것부터, 같은 작품의 판은 한 편, 판 품번 함께)와 화면의 보유·재생 판단,
// 같이 나온 배우(공동 작품 수·보유 수, 단체작·총집편·가린 작품·발매 예정 빼기, 판 묶기는 검색과 같이).
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_HIDE } from '@shared/hideRules'
import type { SeriesMapItem } from '@shared/types'
import type { PlayEntry } from '@shared/videoTypes'
import { CatalogQueries, openCatalogDb } from '../../src/main/catalog/queries'
import { coStarCount, coStarsNote, coStarTerms } from '../../src/renderer/src/coStarsView'
import { seriesCellLabel, seriesCells, seriesCellTone, seriesCountLine, seriesCounts, seriesVisible } from '../../src/renderer/src/seriesMapView'
import { copy, importFixture, row, video, VIDEO_COLS } from './importFixture'
import { cleanTmp } from './tmp'

const S = { series_id: 77 }
const cast = (cid: string, ids: number[]) => ids.map((a, i) => row(cid, a, i + 1, null))
const DUMP =
  copy(
    'derived_actress',
    ['id', 'name_romaji', 'image_url', 'name_kanji', 'name_kana'],
    Array.from({ length: 12 }, (_, i) => row(i + 1, `Actress ${i + 1}`, null, `女優${i + 1}`, `じょゆう${i + 1}`)),
  ) +
  copy('derived_category', ['id', 'name_en', 'name_ja'], [row(6003, 'Best', 'ベスト・総集編')]) +
  copy('derived_series', ['id', 'name_en', 'name_ja'], [row(77, 'Reunion', '同窓会シリーズ'), row(78, 'Other', '別のシリーズ')]) +
  copy('derived_video', VIDEO_COLS, [
    // 시리즈 77: 옛것부터 TKBBB-003(2022, 아래) → AAA-002(2023) → AAA-001(2024, 한정판 D1AAA-001과 한 편) → AAA-005(발매 예정)
    video('aaa00001', 'AAA-001', '同窓会で再会した人妻 一', '2024-01-01', 2, 'digital', S),
    video('d1aaa001', null, '【FANZA限定】同窓会で再会した人妻 一 チェキ付き', '2024-01-02', 2, 'mono', S),
    video('aaa00002', 'AAA-002', '同窓会の夜に 二本目', '2023-05-01', 2, 'digital', S),
    video('aaa00005', 'AAA-005', '同窓会の未来 五本目', '2099-01-01', 2, 'digital', S),
    // 다른 시리즈의 판만 있는 대표: 그 판이 이 시리즈면 판이 보인다 (대표가 같은 시리즈가 아니므로)
    video('bbb00003', 'BBB-003', '温泉旅行で再会 三本目', '2022-01-01', 2, 'digital', { series_id: 78 }),
    video('tkbbb003', null, '【FANZA限定】温泉旅行で再会 三本目 特典付き', '2022-01-05', 2, 'digital', S),
    // 같이 나온 배우 (배우 1 기준)
    // CCC-001과 한정판 D1CCC-001: 둘 다 배우 1·2 → 한 편
    video('ccc00001', 'CCC-001', '共演作品のいちばん', '2020-01-01', 2, 'digital'),
    video('d1ccc001', null, '【FANZA限定】共演作品のいちばん 特典付き', '2020-01-02', 2, 'mono'),
    // 배우 1·2·3
    video('ccc00002', 'CCC-002', '三人の共演作品', '2021-01-01', 2, 'digital'),
    // 출연 12명: 단체작이라 세지 않는다
    video('ccc00003', 'CCC-003', '大勢の共演作品', '2022-01-01', 2, 'digital'),
    // 발매 예정: 세지 않는다
    video('ccc00004', 'CCC-004', '未来の共演作品', '2099-01-01', 2, 'digital'),
    // 총집편 대표가 가려지면 그 판도 세지 않는다 (검색처럼)
    video('ccc00005', 'CCC-005', '総集編の共演作品', '2021-06-01', 2, 'digital'),
    video('tkccc005', null, '【FANZA限定】総集編の共演作品 特典付き', '2021-06-02', 2, 'digital'),
    // 대표에 출연 정보가 없고 두 판에만 배우 1·3: 검색은 판 두 장이지만 같은 작품이라 한 편
    video('ccc00006', 'CCC-006', '判だけの共演作品', '2021-08-01', 2, 'digital'),
    video('d1ccc006', null, '【FANZA限定】判だけの共演作品 チェキ付き', '2021-08-02', 2, 'mono'),
    video('tkccc006', null, '【FANZA限定】判だけの共演作品 特典付き', '2021-08-03', 2, 'digital'),
  ]) +
  copy(
    'derived_video_actress',
    ['content_id', 'actress_id', 'ordinality', 'release_date'],
    [
      ...cast('aaa00001', [1]),
      ...cast('aaa00002', [1]),
      ...cast('ccc00001', [1, 2]),
      ...cast('d1ccc001', [1, 2]),
      ...cast('ccc00002', [1, 2, 3]),
      ...cast(
        'ccc00003',
        Array.from({ length: 12 }, (_, i) => i + 1),
      ),
      ...cast('ccc00004', [1, 3]),
      ...cast('ccc00005', [1, 2]),
      ...cast('tkccc005', [1, 2]),
      ...cast('d1ccc006', [1, 3]),
      ...cast('tkccc006', [1, 3]),
    ],
  ) +
  copy('derived_video_category', ['content_id', 'category_id', 'release_date'], [row('ccc00005', 6003, null)])

let db: DatabaseSync
let q: CatalogQueries

beforeAll(async () => {
  const { target } = await importFixture(DUMP, { prefix: 'collection-' })
  db = openCatalogDb(target).db
  q = new CatalogQueries(db)
  expect(q.openEditions()).toBeNull()
  q.setHide(DEFAULT_HIDE)
  const hide = q.openHide()
  while (!hide());
})

afterAll(() => {
  db.close()
  cleanTmp()
})

describe('시리즈 수집 지도', () => {
  it('발매일 옛것부터, 같은 작품의 판은 한 편으로 세고 판 품번을 함께 보낸다 (전체 수 = 머리말 작품 수)', () => {
    const map = q.seriesMap(77)
    expect(map.seriesId).toBe(77)
    expect(map.items.map((i) => i.code)).toEqual(['TKBBB-003', 'AAA-002', 'AAA-001', 'AAA-005'])
    expect(map.items.find((i) => i.code === 'AAA-001')!.codes).toEqual(['AAA-001', 'D1AAA-001'])
    // 대표가 다른 시리즈인 판은 그 판이 보이고, 대표 품번도 같은 작품으로 함께
    expect(map.items[0].codes).toEqual(['TKBBB-003', 'BBB-003'])
    expect(map.items.map((i) => i.upcoming)).toEqual([false, false, false, true])
    expect(map.items.length).toBe(q.entity('series', 77)!.works)
    expect(q.seriesMap(999).items).toEqual([])
  })

  it('화면: 이 품번 보유·다른 판으로 보유·재생함·없음·발매 예정과 센 수', () => {
    const items = q.seriesMap(77).items
    const owned = new Map<string, unknown>([
      ['D1AAA-001', {}],
      ['AAA-002', {}],
    ])
    const played = new Map<string, PlayEntry>([
      ['AAA-002', { at: 1, count: 2 }],
      ['BBB-003', { at: 1, count: 1 }],
    ])
    const cells = seriesCells(items, owned, played)
    expect(cells.map((c) => [c.item.code, c.own, c.played])).toEqual([
      ['TKBBB-003', null, true],
      ['AAA-002', 'self', true],
      ['AAA-001', 'edition', false],
      ['AAA-005', null, false],
    ])
    expect(cells.map(seriesCellLabel)).toEqual(['재생함 · 지금 없음', '재생함 · 보유', '다른 판으로 보유 (D1AAA-001)', '발매 예정'])
    expect(cells.map(seriesCellTone)).toEqual(['missing', 'played', 'edition', 'upcoming'])
    const n = seriesCounts(cells)
    expect(n).toEqual({ total: 4, owned: 2, edition: 1, played: 2, missing: 2 })
    expect(seriesCountLine(n)).toBe('전체 4 · 보유 2 (다른 판 1) · 재생 2')
    expect(seriesVisible(cells, true).map((c) => c.item.code)).toEqual(['TKBBB-003', 'AAA-005'])
    expect(seriesVisible(cells, false)).toHaveLength(4)
  })

  it('화면: 아무것도 없으면 모두 없음', () => {
    const item: SeriesMapItem = { id: 1, code: 'X-001', date: null, titleJa: null, upcoming: false, codes: ['X-001'] }
    const cells = seriesCells([item], new Map(), new Map())
    expect(seriesCellLabel(cells[0])).toBe('없음')
    expect(seriesCountLine(seriesCounts(cells))).toBe('전체 1 · 보유 0 · 재생 0')
  })
})

describe('같이 나온 배우', () => {
  it('공동 작품 수: 같은 작품의 판은 한 편, 단체작·총집편 대표·발매 예정은 세지 않는다', () => {
    q.setOwned([])
    const r = q.coStars(1)
    expect(r.items.map((c) => [c.id, c.works, c.owned])).toEqual([
      [2, 2, 0],
      [3, 2, 0],
    ])
    expect(r.items[0].name).toBe('女優2')
    // 센 것: AAA-001·AAA-002·CCC-001·CCC-002·CCC-006(판 둘) / 뺀 것: CCC-003(12명)·CCC-004(예정)·CCC-005(총집편 대표)
    expect([r.counted, r.skipped, r.cast, r.total]).toEqual([5, 3, 10, 2])
    // 단체작에만 함께 나온 배우는 목록에 없다
    expect(r.items.some((c) => c.id >= 4)).toBe(false)
  })

  it('보유 수: 그 작품의 어느 판이든 내 영상에 있으면 한 편', () => {
    q.setOwned(['D1CCC-001', 'TKCCC-006', 'CCC-003'])
    expect(q.coStars(1).items.map((c) => [c.id, c.owned])).toEqual([
      [2, 1],
      [3, 1],
    ])
    q.setOwned([])
  })

  it('출연 수 기준은 설정의 가리기를 따르고, 단체작 가리기를 꺼도 단체작은 세지 않는다', () => {
    q.setHide({ ...DEFAULT_HIDE, group: false, groupCast: 3 })
    const r = q.coStars(1)
    // 3명 이상(CCC-002·CCC-003)도 빠진다. 총집편 대표(CCC-005)도 늘 뺀다
    expect(r.cast).toBe(3)
    expect(r.items.map((c) => [c.id, c.works])).toEqual([
      [2, 1],
      [3, 1],
    ])
    q.setHide(DEFAULT_HIDE)
  })

  it('화면 글과 두 배우 검색', () => {
    expect(coStarCount({ works: 12, owned: 0 })).toBe('함께 12편')
    expect(coStarCount({ works: 1234, owned: 3 })).toBe('함께 1,234편 · 보유 3')
    const note = coStarsNote({ counted: 5, skipped: 3, cast: 10, total: 40, items: Array.from({ length: 30 }) as never })
    expect(note).toContain('함께 나온 배우 40명 중 많은 순 30명')
    expect(note).toContain('출연 10명 이상')
    expect(note).toContain('발매 예정 3편은 세지 않았습니다')
    expect(coStarTerms({ id: 1, name: '가' }, { id: 2, name: '나' })).toEqual([
      { kind: 'actress', id: 1, name: '가' },
      { kind: 'actress', id: 2, name: '나' },
    ])
  })
})
