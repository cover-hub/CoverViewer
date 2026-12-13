// 추천 화면의 계산·글 (picksView.ts): 다시 볼 것의 거르기·순서·카드 아래 글, 내 취향/새 작품의 항목 이름·"왜 추천" 글.
// PicksPage.tsx에 있던 계산을 그대로 옮긴 것이라, 옛 코드를 아래 legacy…에 복사해 같은 입력으로 같은 결과인지 견준다.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { genreKo } from '@shared/genreKo'
import { dailyJitter, rewatchScore } from '@shared/taste'
import type { Settings, TasteEntry, TasteKind, TastePick, WorkSummary } from '@shared/types'
import type { PlayEntry, VideoFile } from '@shared/videoTypes'
import {
  KIND_LABEL,
  neverPlayedCount,
  rewatchNote,
  rewatchNotes,
  rewatchRows,
  tasteKey,
  tasteLabel,
  tasteNotes,
  type RewatchRow,
  type RewatchSort,
} from '../../src/renderer/src/picksView'
import { personLabel, relativeTime } from '../../src/renderer/src/util'
import { isCardWork, workRating, type Owned } from '../../src/renderer/src/videoFormat'
import { file } from './viewFixture'

const DAY = 24 * 3600_000
const NOW = new Date('2026-10-12T03:00:00Z').getTime()
const SORTS: RewatchSort[] = ['today', 'rating', 'stale']

/** 옛 RewatchTab의 rows 계산 (바꾸기 전 그대로) */
function legacyRows(owned: Map<string, Owned>, played: Map<string, PlayEntry>, minRate: number, sort: RewatchSort, now: number, day: number, shuffle: number) {
  const out: { code: string; rating: number; plays: number; at: number | null; score: number; jitter: number }[] = []
  for (const [code, o] of owned) {
    if (!isCardWork(code, o)) continue
    const rating = workRating(o)
    const p = played.get(code)
    const plays = p?.count ?? 0
    if (rating < minRate && !(minRate <= 1 && rating === 0 && plays >= 2)) continue
    const jitter = dailyJitter(code, day * 31 + shuffle)
    const score = rewatchScore(rating, plays, p?.at ?? null, now, jitter)
    if (score <= 0) continue
    out.push({ code, rating, plays, at: p?.at ?? null, score, jitter })
  }
  const by: Record<RewatchSort, (a: (typeof out)[number], b: (typeof out)[number]) => number> = {
    today: (a, b) => b.score - a.score,
    rating: (a, b) => b.rating - a.rating || (a.at ?? 0) - (b.at ?? 0) || b.jitter - a.jitter,
    stale: (a, b) => (a.at ?? 0) - (b.at ?? 0) || b.rating - a.rating || b.jitter - a.jitter,
  }
  return out.sort(by[sort])
}

/** 옛 RewatchTab의 notes (relativeTime이 Date.now()를 읽는다. 아래 시험은 시계를 NOW에 세워 둔다) */
const legacyNotes = (pageRows: { code: string; rating: number; plays: number; at: number | null }[]) =>
  new Map(pageRows.filter((r) => r.at).map((r) => [r.code, `마지막 재생 ${relativeTime(r.at!)} · ${r.plays}번${r.rating ? '' : ' (평점 없음)'}`]))

/** 정해진 순서로 나오는 가짜 난수 (시험마다 같은 입력) */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const mu = (n: number) => 'ㅁ'.repeat(n)
const own = (code: string, ratings: number[], kind: VideoFile['kind'] = 'catalog'): [string, Owned] => [
  code,
  { files: ratings.map((r, i) => file(`${code}-${i}${mu(r)}.mp4`, { code, kind })), online: true },
]
const play = (daysAgo: number, count = 1): PlayEntry => ({ at: NOW - daysAgo * DAY, count })

/** 작품 80개: 평점 0~4(파일이 둘이면 높은 쪽), 재생 기록 있는 것·없는 것, 표지를 찾을 수 없는 것(FC2) 섞어서 */
function sample() {
  const rnd = lcg(20261012)
  const owned = new Map<string, Owned>()
  const played = new Map<string, PlayEntry>()
  for (let i = 0; i < 80; i++) {
    const code = i < 66 ? `ABC-${100 + i}` : i < 72 ? `FC2-PPV-${1000 + i}` : i < 76 ? `HEYZO-${2000 + i}` : `XYZ-${300 + i}`
    // FC2·HEYZO는 작품 데이터에 없는(outside) 파일이면 카드로 안 보이고, 앞 두 개는 작품 데이터에 있는(catalog) 것
    const kind: VideoFile['kind'] = i >= 66 && i < 76 && i % 3 !== 0 ? 'outside' : 'catalog'
    const files = 1 + Math.floor(rnd() * 2)
    owned.set(
      ...own(
        code,
        Array.from({ length: files }, () => Math.floor(rnd() * 5)),
        kind,
      ),
    )
    const r = rnd()
    if (r < 0.7) played.set(code, { at: NOW - Math.floor(rnd() * 400 * 24) * 3600_000, count: 1 + Math.floor(rnd() * 6) })
  }
  // 같은 평점·같은 마지막 재생이 겹치는 것 (순서를 오늘의 순서가 정한다)
  for (const code of ['ABC-100', 'ABC-101', 'ABC-102', 'ABC-103']) {
    owned.set(...own(code, [3]))
    played.set(code, { at: NOW - 90 * DAY, count: 2 })
  }
  return { owned, played }
}

describe('rewatchRows: 옛 코드와 같은 결과', () => {
  const { owned, played } = sample()

  it('평점 기준 · 순서 · 오늘의 순서(shuffle) · 날짜 모두 같다', () => {
    let total = 0
    for (const minRate of [1, 2, 3, 4]) {
      for (const sort of SORTS) {
        for (const shuffle of [0, 1, 7]) {
          for (const day of [20738, 20739]) {
            const want = legacyRows(owned, played, minRate, sort, NOW, day, shuffle)
            expect(rewatchRows(owned, played, { minRate, sort, shuffle, now: NOW, day })).toEqual(want)
            total += want.length
          }
        }
      }
    }
    // 아무것도 안 나오는 시험이 아니다
    expect(total).toBeGreaterThan(500)
    expect(rewatchRows(owned, played, { minRate: 1, sort: 'today', shuffle: 0, now: NOW, day: 20738 }).length).toBeGreaterThan(30)
  })

  it('지금(now)이 달라지면 점수가 달라진다 (지금을 인수로 받는다)', () => {
    const at = (now: number) => rewatchRows(owned, played, { minRate: 1, sort: 'today', shuffle: 0, now, day: 20738 })
    expect(at(NOW + 200 * DAY)).toEqual(legacyRows(owned, played, 1, 'today', NOW + 200 * DAY, 20738, 0))
    expect(at(NOW + 200 * DAY)).not.toEqual(at(NOW))
  })

  it('받은 목록을 바꾸지 않는다', () => {
    const o = new Map(owned)
    const p = new Map(played)
    rewatchRows(o, p, { minRate: 2, sort: 'rating', shuffle: 1, now: NOW, day: 20738 })
    expect([...o]).toEqual([...owned])
    expect([...p]).toEqual([...played])
  })
})

describe('rewatchRows: 거르는 규칙', () => {
  const owned = new Map<string, Owned>([
    own('AAA-001', [0]),
    own('AAA-002', [0]),
    own('AAA-003', [0]),
    own('AAA-004', [1]),
    own('AAA-005', [2]),
    own('AAA-006', [4]),
    own('AAA-007', [1, 3]),
    own('FC2-PPV-1', [4], 'outside'),
    own('FC2-PPV-2', [4], 'catalog'),
  ])
  const played = new Map<string, PlayEntry>([
    ['AAA-001', play(100, 1)],
    ['AAA-002', play(100, 2)],
    ['AAA-003', play(100, 9)],
    ['AAA-005', play(100, 3)],
    ['FC2-PPV-1', play(100, 3)],
  ])
  const codes = (minRate: number) => rewatchRows(owned, played, { minRate, sort: 'rating', shuffle: 0, now: NOW, day: 20738 }).map((r) => r.code)

  it('평점 전체: 평점 있는 것과, 평점 없이 두 번 이상 본 것', () => {
    // AAA-001(평점 없음·1번)은 빠지고, AAA-002·003(평점 없음·2번 이상)은 들어온다. 평점이 같으면 오래 안 본 것이 먼저(재생 기록 없음 → 오래된 재생)
    expect(codes(1).sort()).toEqual(['AAA-002', 'AAA-003', 'AAA-004', 'AAA-005', 'AAA-006', 'AAA-007', 'FC2-PPV-2'].sort())
  })

  it('■■ 이상부터는 평점 없는 것은 몇 번을 봤어도 뺀다', () => {
    expect(codes(2).sort()).toEqual(['AAA-005', 'AAA-006', 'AAA-007', 'FC2-PPV-2'])
    expect(codes(3).sort()).toEqual(['AAA-006', 'AAA-007', 'FC2-PPV-2'])
    expect(codes(4).sort()).toEqual(['AAA-006', 'FC2-PPV-2'])
  })

  it('표지를 찾을 수 없는 품번(FC2, 작품 데이터에도 없음)은 뺀다', () => {
    expect(codes(1)).not.toContain('FC2-PPV-1')
    expect(codes(1)).toContain('FC2-PPV-2')
  })

  it('파일이 둘이면 높은 평점', () => {
    expect(rewatchRows(owned, played, { minRate: 1, sort: 'rating', shuffle: 0, now: NOW, day: 20738 }).find((r) => r.code === 'AAA-007')?.rating).toBe(3)
  })

  it('행의 값: 평점·재생 횟수·마지막 재생(없으면 null)·오늘의 순서값', () => {
    const rows = rewatchRows(owned, played, { minRate: 1, sort: 'rating', shuffle: 3, now: NOW, day: 20738 })
    const by = new Map(rows.map((r) => [r.code, r]))
    expect(by.get('AAA-004')).toMatchObject({ rating: 1, plays: 0, at: null, jitter: dailyJitter('AAA-004', 20738 * 31 + 3) })
    expect(by.get('AAA-005')).toMatchObject({ rating: 2, plays: 3, at: NOW - 100 * DAY })
    expect(by.get('AAA-005')?.score).toBe(rewatchScore(2, 3, NOW - 100 * DAY, NOW, dailyJitter('AAA-005', 20738 * 31 + 3)))
  })
})

describe('rewatchRows: 순서', () => {
  const owned = new Map<string, Owned>([own('A-1', [2]), own('A-2', [4]), own('A-3', [4]), own('A-4', [2]), own('A-5', [3])])
  const played = new Map<string, PlayEntry>([
    ['A-1', play(200)],
    ['A-2', play(50)],
    ['A-3', play(300)],
    // A-4(평점 2)와 A-5(평점 3)는 재생 기록이 없다
  ])
  const order = (sort: RewatchSort) => rewatchRows(owned, played, { minRate: 1, sort, shuffle: 0, now: NOW, day: 20738 }).map((r) => r.code)

  it('평점순: 높은 평점 먼저, 같으면 재생 기록 없음 → 오래 안 본 것', () => {
    expect(order('rating')).toEqual(['A-3', 'A-2', 'A-5', 'A-4', 'A-1'])
  })

  it('오래 안 본 순: 재생 기록 없음 먼저, 그다음 오래된 재생, 같으면 높은 평점', () => {
    expect(order('stale')).toEqual(['A-5', 'A-4', 'A-3', 'A-1', 'A-2'])
  })

  it('오늘의 추천: 점수가 큰 것부터', () => {
    const rows = rewatchRows(owned, played, { minRate: 1, sort: 'today', shuffle: 0, now: NOW, day: 20738 })
    expect(rows.map((r) => r.score)).toEqual(rows.map((r) => r.score).sort((a, b) => b - a))
  })

  it('"다른 것 보기"(shuffle)는 오늘의 추천의 순서만 바꾸고, 나오는 작품은 그대로', () => {
    const at = (shuffle: number) => rewatchRows(owned, played, { minRate: 1, sort: 'today', shuffle, now: NOW, day: 20738 }).map((r) => r.code)
    const orders = [0, 1, 2, 3, 4, 5].map(at)
    expect(new Set(orders.map((o) => o.join())).size).toBeGreaterThan(1)
    for (const o of orders) expect([...o].sort()).toEqual(['A-1', 'A-2', 'A-3', 'A-4', 'A-5'])
  })
})

describe('rewatchNote / rewatchNotes', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })
  afterAll(() => {
    vi.useRealTimers()
  })

  const row = (p: Partial<RewatchRow> & { code: string }): RewatchRow => ({ rating: 3, plays: 2, at: NOW - 3 * DAY, score: 1, jitter: 0.5, ...p })

  it('"마지막 재생 3일 전 · 2번" (평점이 없으면 뒤에 표시)', () => {
    expect(rewatchNote(row({ code: 'A' }), NOW)).toBe('마지막 재생 3일 전 · 2번')
    expect(rewatchNote(row({ code: 'A', rating: 0, plays: 5, at: NOW - 30 * 60_000 }), NOW)).toBe('마지막 재생 30분 전 · 5번 (평점 없음)')
    expect(rewatchNote(row({ code: 'A', at: NOW - 5 * 3600_000 }), NOW)).toBe('마지막 재생 5시간 전 · 2번')
  })

  it('재생 기록이 있는 작품만 품번으로 찾게 모은다', () => {
    const rows = [row({ code: 'A' }), row({ code: 'B', at: null, plays: 0 }), row({ code: 'C', rating: 0, plays: 3, at: NOW - 40 * DAY })]
    const notes = rewatchNotes(rows, NOW)
    expect([...notes.keys()]).toEqual(['A', 'C'])
    expect(notes).toEqual(legacyNotes(rows))
    expect(notes.get('C')).toBe(`마지막 재생 ${new Date(NOW - 40 * DAY).toLocaleDateString('ko-KR')} · 3번 (평점 없음)`)
  })

  it('옛 글과 같다 (표본 전체)', () => {
    const { owned, played } = sample()
    const rows = rewatchRows(owned, played, { minRate: 1, sort: 'today', shuffle: 0, now: NOW, day: 20738 })
    expect(rewatchNotes(rows)).toEqual(legacyNotes(rows))
    expect(rewatchNotes(rows, NOW).size).toBeGreaterThan(20)
  })
})

describe('neverPlayedCount', () => {
  it('재생 기록이 없는 행의 수', () => {
    const r = (code: string, at: number | null): RewatchRow => ({ code, rating: 1, plays: at ? 1 : 0, at, score: 1, jitter: 0 })
    expect(neverPlayedCount([r('A', null), r('B', 5), r('C', null)])).toBe(2)
    expect(neverPlayedCount([])).toBe(0)
  })
})

// ---------- 내 취향 / 새 작품: 항목 이름과 카드 아래 "왜 추천" ----------

/** 옛 TasteTab의 것 (바꾸기 전 그대로) */
const legacyCut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s)
const LEGACY_KIND_LABEL: Record<TasteKind, string> = { actress: '배우', series: '시리즈', director: '감독', label: '레이블', maker: '제작사', genre: '장르', title: '제목 주제어' }
const legacyTasteKey = (e: TasteEntry) => `${e.kind}:${e.id ?? e.name}`
function legacyLabel(e: TasteEntry, short: boolean, settings: Pick<Settings, 'nameKorean' | 'genreKorean'>, names: Map<string, string>): string {
  if (e.kind === 'actress' || e.kind === 'director') return personLabel(e.kind, { id: e.id!, name: e.name, ko: e.ko }, settings, names, short)
  if (e.kind === 'genre') return (settings.genreKorean ? genreKo(e.name) : null) ?? e.name
  if (e.kind === 'title') return `「${e.name}」`
  return short ? legacyCut(e.name, 14) : e.name
}
function legacyTasteNotes(pagePicks: TastePick[], settings: Pick<Settings, 'nameKorean' | 'genreKorean'>, names: Map<string, string>) {
  const label = (e: TasteEntry, short = false) => legacyLabel(e, short, settings, names)
  const m = new Map<string, string>()
  const reason = (e: TasteEntry) =>
    e.kind === 'actress' ? '좋아하는 배우' : e.kind === 'genre' || e.kind === 'title' ? label(e, true) : `${LEGACY_KIND_LABEL[e.kind]} ${label(e, true)}`
  for (const p of pagePicks) {
    const text = [...(p.fresh ? ['새로 들어옴'] : []), ...new Set(p.reasons.map(reason))].join(' · ')
    if (text) m.set(p.work.code, text)
  }
  return m
}

const entry = (kind: TasteKind, name: string, p: Partial<TasteEntry> = {}): TasteEntry => ({ kind, id: kind === 'title' ? null : 7, name, ko: null, weight: 1, works: 3, ...p })
const work = (code: string): WorkSummary => ({ id: 1, code, cid: null, titleJa: null, titleEn: null, titleKo: null, date: null, actresses: [] })
const pick = (code: string, reasons: TasteEntry[], fresh?: boolean): TastePick => ({ work: work(code), reasons, score: 1, ...(fresh === undefined ? {} : { fresh }) })

const LONG = '아주아주아주길고긴제작사이름입니다 (원래 이름)'
/** 14글자(그대로)와 15글자(…) */
const N14 = '가'.repeat(14)
const N15 = '가'.repeat(15)
const ENTRIES: TasteEntry[] = [
  entry('actress', '桜空もも (Momo Sakura)', { id: 1, ko: '사쿠라 모모' }),
  entry('actress', '桜空もも', { id: 2 }),
  entry('actress', '이름 (別名)', { id: 3, ko: '한글 (별명)' }),
  entry('director', '監督 太郎 (Taro)', { id: 4, ko: '감독 타로 (Taro)' }),
  entry('genre', '巨乳'),
  entry('genre', '単体作品'),
  entry('genre', 'ナイショのジャンル'),
  entry('title', '同窓会'),
  entry('series', LONG),
  entry('series', '짧은 시리즈'),
  entry('label', LONG, { id: 9 }),
  entry('maker', N14),
  entry('maker', N15),
]
const NAMES = new Map<string, string>([
  ['actress:2', '고친 이름 (고침)'],
  ['director:4', '고친 감독'],
])
const SETTINGS = [
  { nameKorean: true, genreKorean: true },
  { nameKorean: true, genreKorean: false },
  { nameKorean: false, genreKorean: true },
  { nameKorean: false, genreKorean: false },
]

describe('tasteLabel / tasteKey / KIND_LABEL: 옛 TasteTab과 같다', () => {
  it('항목 이름 (짧게·길게, 한글 이름·장르 설정마다)', () => {
    let n = 0
    for (const set of SETTINGS)
      for (const e of ENTRIES)
        for (const short of [false, true]) {
          expect(tasteLabel(e, short, set, NAMES)).toBe(legacyLabel(e, short, set, NAMES))
          n++
        }
    expect(n).toBe(SETTINGS.length * ENTRIES.length * 2)
  })

  it('종류마다 이름 규칙', () => {
    const on = { nameKorean: true, genreKorean: true }
    const off = { nameKorean: false, genreKorean: false }
    // 배우·감독: 고친 이름 > 자동 한글 이름 > 원래 이름, 짧게는 괄호 속 다른 이름을 뺀다
    expect(tasteLabel(ENTRIES[0], false, on, NAMES)).toBe('사쿠라 모모')
    expect(tasteLabel(ENTRIES[1], true, on, NAMES)).toBe('고친 이름')
    expect(tasteLabel(ENTRIES[1], false, on, NAMES)).toBe('고친 이름 (고침)')
    expect(tasteLabel(ENTRIES[0], true, off, NAMES)).toBe('桜空もも')
    expect(tasteLabel(ENTRIES[0], false, off, NAMES)).toBe('桜空もも (Momo Sakura)')
    expect(tasteLabel(ENTRIES[3], false, on, NAMES)).toBe('고친 감독')
    // 장르: 한국어 보기를 켜고 번역이 있을 때만 한국어 (짧게/길게 같다)
    expect(tasteLabel(ENTRIES[4], true, on, NAMES)).toBe(genreKo('巨乳'))
    expect(tasteLabel(ENTRIES[4], false, off, NAMES)).toBe('巨乳')
    expect(tasteLabel(ENTRIES[6], true, on, NAMES)).toBe('ナイショのジャンル')
    // 제목 주제어: 「 」로 감싼다
    expect(tasteLabel(ENTRIES[7], true, on, NAMES)).toBe('「同窓会」')
    expect(tasteLabel(ENTRIES[7], false, on, NAMES)).toBe('「同窓会」')
    // 나머지: 짧게는 14글자까지 (넘으면 …), 길게는 그대로
    expect(tasteLabel(ENTRIES[8], true, on, NAMES)).toBe(`${LONG.slice(0, 14)}…`)
    expect(tasteLabel(ENTRIES[8], false, on, NAMES)).toBe(LONG)
    expect(tasteLabel(ENTRIES[11], true, on, NAMES)).toBe(N14)
    expect(tasteLabel(ENTRIES[12], true, on, NAMES)).toBe(`${N14}…`)
  })

  it('취향에서 뺀 항목의 열쇠(설정에 저장되는 글자)와 종류 이름', () => {
    for (const e of ENTRIES) expect(tasteKey(e)).toBe(legacyTasteKey(e))
    expect(tasteKey(entry('actress', 'x', { id: 12 }))).toBe('actress:12')
    expect(tasteKey(entry('title', '同窓会'))).toBe('title:同窓会')
    expect(KIND_LABEL).toEqual(LEGACY_KIND_LABEL)
  })
})

describe('tasteNotes: 카드 아래 "왜 추천"', () => {
  const picks: TastePick[] = [
    pick('A-1', [ENTRIES[0], ENTRIES[8], ENTRIES[4]], true),
    pick('A-2', [ENTRIES[7], ENTRIES[9], ENTRIES[10], ENTRIES[11]]),
    // 같은 글이 되는 까닭은 한 번만 (배우가 둘이어도 "좋아하는 배우" 하나)
    pick('A-3', [ENTRIES[0], ENTRIES[1], ENTRIES[2]]),
    // 까닭이 없고 새로 들어온 것도 아니면 글이 없다
    pick('A-4', []),
    pick('A-5', [], true),
    pick('A-6', [ENTRIES[3]], false),
  ]

  it('옛 글과 같다 (설정마다)', () => {
    for (const set of SETTINGS) expect(tasteNotes(picks, (e, short) => tasteLabel(e, !!short, set, NAMES))).toEqual(legacyTasteNotes(picks, set, NAMES))
  })

  it('글: 새로 들어옴 · 까닭들 (배우는 "좋아하는 배우", 장르·주제어는 이름만, 그 밖에는 종류와 이름)', () => {
    const on = { nameKorean: true, genreKorean: true }
    const notes = tasteNotes(picks, (e, short) => tasteLabel(e, !!short, on, NAMES))
    expect([...notes]).toEqual([
      ['A-1', `새로 들어옴 · 좋아하는 배우 · 시리즈 ${LONG.slice(0, 14)}… · ${genreKo('巨乳')}`],
      ['A-2', `「同窓会」 · 시리즈 짧은 시리즈 · 레이블 ${LONG.slice(0, 14)}… · 제작사 ${N14}`],
      ['A-3', '좋아하는 배우'],
      ['A-5', '새로 들어옴'],
      ['A-6', '감독 고친 감독'],
    ])
  })

  it('받은 목록이 비면 빈 표', () => {
    expect(tasteNotes([], (e) => e.name).size).toBe(0)
  })
})
