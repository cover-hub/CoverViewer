// 내 영상 › 통계 › 재생의 계산 (playStatsView.ts): 본 작품 비율, 항목 이름·누르면 할 일, 많이 본 작품·배우 막대, 주별·요일·시간대 막대.
// PlayStats.tsx에 있던 계산을 그대로 옮긴 것이라, 옛 코드를 아래 legacy…에 복사해 같은 입력으로 같은 결과인지 견준다.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { isNonDmmCode } from '@shared/videoNames'
import { dirOf, folderKey } from '@shared/videoPaths'
import type { Named, Settings, WorkSummary } from '@shared/types'
import type { PlayEntry, PlayStatItem, PlayStats, VideoFile } from '@shared/videoTypes'
import type { Bar } from '../../src/renderer/src/components/statCharts'
import {
  actressBars,
  actressPlays,
  coveragePercent,
  coverageSub,
  coverageTitle,
  describePlayItems,
  playCharts,
  playCoverage,
  topBars,
  type PlayItem,
} from '../../src/renderer/src/playStatsView'
import { personLabel, relativeTime, titleOf } from '../../src/renderer/src/util'
import { emptySummary, isCardWork, type Owned } from '../../src/renderer/src/videoFormat'
import { file } from './viewFixture'

const DAY = 24 * 3600_000
const NOW = new Date('2026-10-12T03:00:00Z').getTime()

// ---------- 옛 PlayStats.tsx의 계산 (바꾸기 전 그대로) ----------

const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]
const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토']
const legacyFallback = (code: string): WorkSummary | null => (isNonDmmCode(code) ? null : emptySummary(code))

function legacyCoverage(owned: Map<string, Owned>, played: Map<string, PlayEntry>) {
  const works = [...owned.entries()].filter(([c, o]) => isCardWork(c, o)).map(([c]) => c)
  return {
    works: works.length,
    seen: works.filter((c) => played.has(c)).length,
    files: [...played.keys()].filter((k) => k.startsWith('file:')).length,
  }
}

/** 옛 describe (useMemo 안의 함수). openViewer·push는 부른 기록을 남기는 가짜 */
function legacyDescribe(
  list: PlayItem[],
  summaries: Map<string, WorkSummary>,
  fileByKey: Map<string, VideoFile>,
  settings: Pick<Settings, 'titleLang'>,
  koTitles: Map<string, string | null>,
  openViewer: (items: WorkSummary[], index: number) => void,
  push: (r: { name: 'videos'; tab: 'browse'; folder: string }) => void,
) {
  const made = new Map<string, WorkSummary | null>()
  for (const i of list) if (i.code && !summaries.has(i.code) && !made.has(i.code)) made.set(i.code, legacyFallback(i.code))
  const views = list.map((i) => (i.code ? (summaries.get(i.code) ?? made.get(i.code) ?? null) : null))
  const viewable = [...new Set(views.filter((s): s is WorkSummary => !!s))]
  return list.map((i, idx) => {
    const s = views[idx]
    const title = s ? titleOf(s, settings, koTitles) : null
    const f = i.code ? undefined : fileByKey.get(i.key)
    const open = s ? () => openViewer(viewable, viewable.indexOf(s)) : f ? () => push({ name: 'videos', tab: 'browse', folder: folderKey(f.root, dirOf(f)) }) : undefined
    return { label: i.code ? `${i.code}${title ? ` ${title}` : ''}` : `파일 · ${i.name}`, title, open, hint: s ? '눌러서 작품 보기' : f ? '눌러서 폴더별 보기' : '' }
  })
}

type Described = { label: string; title: string | null; open: (() => void) | undefined; hint: string }

function legacyTop(top: PlayStatItem[], d: Described[]): Bar[] {
  return top.map((i, idx) => ({
    key: i.key,
    label: d[idx].label,
    value: i.count,
    text: `${i.count.toLocaleString()}번`,
    title: [d[idx].label, `${i.count.toLocaleString()}번 · 마지막 ${relativeTime(i.at)}`, d[idx].hint].filter(Boolean).join('\n'),
    onClick: d[idx].open,
  }))
}

function legacyActresses(
  played: Map<string, PlayEntry>,
  summaries: Map<string, WorkSummary>,
  settings: Pick<Settings, 'nameKorean'>,
  names: Map<string, string>,
  searchFor: (q: unknown) => void,
): Bar[] {
  const m = new Map<number, { plays: number; works: number; a: WorkSummary['actresses'][number] }>()
  for (const [key, p] of played) {
    if (key.startsWith('file:')) continue
    for (const a of summaries.get(key)?.actresses ?? []) {
      const e = m.get(a.id) ?? { plays: 0, works: 0, a }
      e.plays += p.count
      e.works++
      m.set(a.id, e)
    }
  }
  return [...m.values()]
    .sort((x, y) => y.plays - x.plays || y.works - x.works)
    .slice(0, 10)
    .map(({ plays, works, a }) => {
      const label = personLabel('actress', a, settings, names, true)
      return {
        key: String(a.id),
        label,
        value: plays,
        text: `${plays.toLocaleString()}번 · ${works}편`,
        title: `${label} (${a.name}) · ${works}편을 ${plays.toLocaleString()}번 재생\n눌러서 이 배우 검색`,
        onClick: () => searchFor({ terms: [{ kind: 'actress', id: a.id, name: label }] }),
      }
    })
}

function legacyCharts(stats: Pick<PlayStats, 'weeks' | 'weekdays' | 'hours'>) {
  const md = (d: Date) => `${d.getMonth() + 1}. ${d.getDate()}.`
  const weeks: Bar[] = stats.weeks.map((w, i) => {
    const start = new Date(w.start)
    const end = new Date(w.start)
    end.setDate(end.getDate() + 6)
    const newMonth = i === 0 || new Date(stats.weeks[i - 1].start).getMonth() !== start.getMonth()
    return { key: String(w.start), label: newMonth ? `${start.getMonth() + 1}월` : '', value: w.count, title: `${md(start)} ~ ${md(end)}: ${w.count.toLocaleString()}번` }
  })
  const weekdays: Bar[] = WEEK_ORDER.map((d) => ({
    key: String(d),
    label: WEEKDAY[d],
    value: stats.weekdays[d],
    title: `${WEEKDAY[d]}요일: ${stats.weekdays[d].toLocaleString()}번`,
  }))
  const hours: Bar[] = stats.hours.map((n, h) => ({ key: String(h), label: h % 3 === 0 ? String(h) : '', value: n, title: `${h}시: ${n.toLocaleString()}번` }))
  return { weeks, weekdays, hours }
}

/** 옛 coverage 글 (JSX 안의 식. 2026-10-12 PotPlayer 재생 기록을 넣으며 "이 앱에서"를 "(PotPlayer에서 바로 연 것 포함)"으로 바꿈) */
const legacyPct = (c: { works: number; seen: number }) => (c.works ? (c.seen / c.works) * 100 : 0)
const legacySub = (c: { works: number; seen: number; files: number }) => {
  const pct = legacyPct(c)
  return `${pct < 10 && pct > 0 ? pct.toFixed(1) : Math.round(pct)}%${c.files ? ` · 품번 없는 영상 ${c.files.toLocaleString()}개` : ''}`
}
const legacyTitle = (c: { works: number; seen: number; files: number }) =>
  `가진 작품 ${c.works.toLocaleString()}편 중 한 번이라도 재생한 작품 ${c.seen.toLocaleString()}편 (PotPlayer에서 바로 연 것 포함)${c.files ? `\n품번 없는 영상 ${c.files.toLocaleString()}개도 재생했습니다` : ''}`

// ---------- 표본 ----------

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const actress = (id: number, p: Partial<Named> = {}): Named => ({ id, name: `배우${id} (別名${id})`, ko: null, ...p })
const summary = (code: string, actresses: Named[] = [], p: Partial<WorkSummary> = {}): WorkSummary => ({
  id: 1,
  code,
  cid: null,
  titleJa: `${code} 일본어 제목`,
  titleEn: `${code} English`,
  titleKo: null,
  date: null,
  actresses,
  ...p,
})
const owns = (code: string, kind: VideoFile['kind'] = 'catalog'): [string, Owned] => [code, { files: [file(`${code}.mp4`, { code, kind })], online: true }]

/** 재생한 품번 40개(배우 12명이 겹쳐 출연)·품번 없는 파일 3개·작품 데이터에 없는 품번 */
function sample() {
  const rnd = lcg(1012)
  const actresses = Array.from({ length: 12 }, (_, i) => actress(i + 1, i % 3 === 0 ? { ko: `한글${i + 1}` } : {}))
  const summaries = new Map<string, WorkSummary>()
  const played = new Map<string, PlayEntry>()
  const owned = new Map<string, Owned>()
  for (let i = 0; i < 40; i++) {
    const code = `ABC-${100 + i}`
    const cast = actresses.filter(() => rnd() < 0.18)
    summaries.set(code, summary(code, cast))
    played.set(code, { at: NOW - Math.floor(rnd() * 50) * DAY, count: 1 + Math.floor(rnd() * 4) })
    if (rnd() < 0.8) owned.set(...owns(code))
  }
  for (let i = 0; i < 30; i++) if (rnd() < 0.7) owned.set(...owns(`XYZ-${i}`))
  owned.set(...owns('FC2-PPV-1', 'outside'))
  owned.set(...owns('FC2-PPV-2', 'catalog'))
  for (const k of ['file:a.mp4|100', 'file:b.mp4|200', 'file:c.mp4|300']) played.set(k, { at: NOW - DAY, count: 5 })
  played.set('NOPE-001', { at: NOW, count: 9 })
  return { actresses, summaries, played, owned }
}

describe('playCoverage / coverageSub / coverageTitle', () => {
  const { owned, played } = sample()

  it('옛 coverage와 같다', () => {
    const c = playCoverage(owned, played)
    expect(c).toEqual(legacyCoverage(owned, played))
    expect(c.works).toBeGreaterThan(30)
    expect(c.seen).toBeGreaterThan(10)
    expect(c.files).toBe(3)
  })

  it('표지를 찾을 수 없는 작품은 가진 작품에 세지 않고, 가진 것 중 재생한 것만 본 작품', () => {
    const o = new Map<string, Owned>([owns('AAA-001'), owns('AAA-002'), owns('FC2-PPV-9', 'outside'), owns('FC2-PPV-8', 'catalog')])
    const p = new Map<string, PlayEntry>([
      ['AAA-001', { at: 1, count: 1 }],
      ['FC2-PPV-9', { at: 1, count: 1 }],
      ['ZZZ-999', { at: 1, count: 1 }],
      ['file:x|1', { at: 1, count: 1 }],
    ])
    expect(playCoverage(o, p)).toEqual({ works: 3, seen: 1, files: 1 })
    expect(playCoverage(new Map(), new Map())).toEqual({ works: 0, seen: 0, files: 0 })
  })

  it('비율 글: 0 → 0%, 10% 밑은 소수 한 자리, 그 위는 반올림, 품번 없는 영상이 있으면 덧붙인다', () => {
    const table: [{ works: number; seen: number; files: number }, number, string][] = [
      [{ works: 0, seen: 0, files: 0 }, 0, '0%'],
      [{ works: 200, seen: 0, files: 0 }, 0, '0%'],
      [{ works: 200, seen: 7, files: 0 }, 3.5, '3.5%'],
      [{ works: 1000, seen: 1, files: 0 }, 0.1, '0.1%'],
      [{ works: 100, seen: 10, files: 0 }, 10, '10%'],
      [{ works: 3, seen: 1, files: 1200 }, 33.33333333333333, `33% · 품번 없는 영상 ${(1200).toLocaleString()}개`],
      [{ works: 7, seen: 7, files: 2 }, 100, '100% · 품번 없는 영상 2개'],
    ]
    for (const [c, pct, sub] of table) {
      expect(coveragePercent(c)).toBeCloseTo(pct, 10)
      expect(coverageSub(c)).toBe(sub)
      expect(coveragePercent(c)).toBe(legacyPct(c))
      expect(coverageSub(c)).toBe(legacySub(c))
      expect(coverageTitle(c)).toBe(legacyTitle(c))
    }
    expect(coverageTitle({ works: 12, seen: 3, files: 0 })).toBe('가진 작품 12편 중 한 번이라도 재생한 작품 3편 (PotPlayer에서 바로 연 것 포함)')
    expect(coverageTitle({ works: 12, seen: 3, files: 4 })).toBe('가진 작품 12편 중 한 번이라도 재생한 작품 3편 (PotPlayer에서 바로 연 것 포함)\n품번 없는 영상 4개도 재생했습니다')
  })
})

describe('describePlayItems: 옛 describe와 같다', () => {
  const { summaries } = sample()
  const f1 = file('가.mp4', { kind: 'none', code: null, root: 'r1', dir: 'A\\B' })
  const f2 = file('나.mp4', { kind: 'none', code: null, root: 'r2', dir: 'DVD1\\VIDEO_TS', dvd: true })
  const fileByKey = new Map<string, VideoFile>([
    ['file:가.mp4|100', f1],
    ['file:나.mp4|100', f2],
  ])
  const koTitles = new Map<string, string | null>([['ABC-101', '번역된 제목']])
  const list: PlayItem[] = [
    { key: 'ABC-101', code: 'ABC-101', name: 'ABC-101.mp4' },
    { key: 'ABC-102', code: 'ABC-102', name: 'ABC-102.mp4' },
    // 작품 데이터에 없는 DMM 계열 품번: 표지만 찾는 요약으로 열린다 (같은 품번이 두 번 나와도 뷰어 목록에는 한 번)
    { key: 'NEW-001', code: 'NEW-001', name: 'NEW-001.mp4' },
    { key: 'NEW-001', code: 'NEW-001', name: 'NEW-001.mp4' },
    // 작품 데이터에 없는 DMM 밖 품번: 열지 않는다
    { key: 'FC2-PPV-77', code: 'FC2-PPV-77', name: 'FC2-PPV-77.mp4' },
    { key: 'file:가.mp4|100', code: null, name: '가.mp4' },
    { key: 'file:나.mp4|100', code: null, name: '나.mp4' },
    // 목록에 없는 품번 없는 파일
    { key: 'file:없음.mp4|1', code: null, name: '없음.mp4' },
    { key: 'ABC-101', code: 'ABC-101', name: 'ABC-101.mp4' },
  ]

  /** 항목마다 글과, 눌렀을 때 일어나는 일(openViewer·push 기록) */
  function run(settings: Pick<Settings, 'titleLang'>, make: 'new' | 'old') {
    const calls: unknown[] = []
    const openViewer = (items: WorkSummary[], index: number) => calls.push(['viewer', items.map((s) => s.code), index])
    const rows =
      make === 'old'
        ? legacyDescribe(list, summaries, fileByKey, settings, koTitles, openViewer, (r) => calls.push(['push', r]))
        : describePlayItems(list, summaries, fileByKey, {
            titleOf: (s) => titleOf(s, settings, koTitles),
            openViewer,
            openFolder: (folder) => calls.push(['push', { name: 'videos', tab: 'browse', folder }]),
          })
    const shown = rows.map((r) => ({ label: r.label, title: r.title, hint: r.hint, clickable: !!r.open }))
    for (const r of rows) r.open?.()
    return { shown, calls }
  }

  it('제목 언어마다 이름·눌렀을 때 할 일이 같다', () => {
    for (const titleLang of ['ja', 'en', 'ko'] as const) {
      const now = run({ titleLang }, 'new')
      expect(now).toEqual(run({ titleLang }, 'old'))
      expect(now.shown).toHaveLength(list.length)
    }
  })

  it('항목별 글', () => {
    const { shown, calls } = run({ titleLang: 'ko' }, 'new')
    expect(shown).toEqual([
      { label: 'ABC-101 번역된 제목', title: '번역된 제목', hint: '눌러서 작품 보기', clickable: true },
      { label: 'ABC-102 ABC-102 일본어 제목', title: 'ABC-102 일본어 제목', hint: '눌러서 작품 보기', clickable: true },
      { label: 'NEW-001', title: null, hint: '눌러서 작품 보기', clickable: true },
      { label: 'NEW-001', title: null, hint: '눌러서 작품 보기', clickable: true },
      { label: 'FC2-PPV-77', title: null, hint: '', clickable: false },
      { label: '파일 · 가.mp4', title: null, hint: '눌러서 폴더별 보기', clickable: true },
      { label: '파일 · 나.mp4', title: null, hint: '눌러서 폴더별 보기', clickable: true },
      { label: '파일 · 없음.mp4', title: null, hint: '', clickable: false },
      { label: 'ABC-101 번역된 제목', title: '번역된 제목', hint: '눌러서 작품 보기', clickable: true },
    ])
    // 뷰어 목록에는 같은 작품이 한 번만 (ABC-101·NEW-001은 두 번 나오지만), 항목을 누르면 그 작품 자리로
    const viewable = ['ABC-101', 'ABC-102', 'NEW-001']
    expect(calls).toEqual([
      ['viewer', viewable, 0],
      ['viewer', viewable, 1],
      ['viewer', viewable, 2],
      ['viewer', viewable, 2],
      ['push', { name: 'videos', tab: 'browse', folder: 'r1|A\\B' }],
      // DVD 파일은 DVD 폴더 위의 폴더 (VIDEO_TS면 두 단계 위)
      ['push', { name: 'videos', tab: 'browse', folder: 'r2|' }],
      ['viewer', viewable, 0],
    ])
  })

  it('같은 품번의 요약은 하나만 만든다 (뷰어 목록에 같은 요약이 두 번 들어가지 않는다)', () => {
    let seen: WorkSummary[] = []
    const rows = describePlayItems(list, summaries, fileByKey, { titleOf: () => null, openViewer: (items) => (seen = items), openFolder: () => {} })
    rows[2].open?.()
    expect(seen.map((s) => s.code)).toEqual(['ABC-101', 'ABC-102', 'NEW-001'])
    expect(seen[2]).toEqual(emptySummary('NEW-001'))
  })
})

describe('topBars', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })
  afterAll(() => {
    vi.useRealTimers()
  })

  const top: PlayStatItem[] = [
    { key: 'ABC-101', code: 'ABC-101', name: 'a.mp4', count: 1200, at: NOW - 3 * DAY },
    { key: 'file:가.mp4|100', code: null, name: '가.mp4', count: 4, at: NOW - 90_000 },
    { key: 'FC2-PPV-77', code: 'FC2-PPV-77', name: 'b.mp4', count: 2, at: NOW - 40 * DAY },
  ]
  const d: Described[] = [
    { label: 'ABC-101 제목', title: '제목', open: () => {}, hint: '눌러서 작품 보기' },
    { label: '파일 · 가.mp4', title: null, open: undefined, hint: '' },
    { label: 'FC2-PPV-77', title: null, open: undefined, hint: '' },
  ]

  it('옛 막대와 같다', () => {
    expect(topBars(top, d)).toEqual(legacyTop(top, d))
    expect(topBars(top, d, NOW)).toEqual(legacyTop(top, d))
  })

  it('막대 하나: 횟수·글·누르면 할 일, 풍선 글은 줄마다 이름 · 횟수와 마지막 재생 · 안내', () => {
    const bars = topBars(top, d)
    expect(bars[0]).toMatchObject({ key: 'ABC-101', label: 'ABC-101 제목', value: 1200, text: `${(1200).toLocaleString()}번`, onClick: d[0].open })
    expect(bars[0].title).toBe(`ABC-101 제목\n${(1200).toLocaleString()}번 · 마지막 3일 전\n눌러서 작품 보기`)
    // 안내가 없으면 그 줄은 없다
    expect(bars[1].title).toBe('파일 · 가.mp4\n4번 · 마지막 1분 전')
    expect(bars[2].title).toBe(`FC2-PPV-77\n2번 · 마지막 ${new Date(NOW - 40 * DAY).toLocaleDateString('ko-KR')}`)
    expect(bars[1].onClick).toBeUndefined()
  })

  it('지금을 인수로 받는다 (안 주면 부른 때의 시계)', () => {
    expect(topBars(top, d, NOW + 10 * DAY)[0].title).toContain('마지막 13일 전')
    expect(topBars(top, d)[0].title).toContain('마지막 3일 전')
  })

  it('비어 있으면 빈 목록', () => {
    expect(topBars([], [])).toEqual([])
  })
})

describe('actressPlays / actressBars', () => {
  const { actresses, summaries, played } = sample()
  const names = new Map<string, string>([['actress:2', '고친 이름 (별명)']])
  const settings = { nameKorean: true }

  /** 새 쪽: 막대를 만들고 누르면 검색으로 보낸 기록을 남긴다 */
  function viaNew(set: Pick<Settings, 'nameKorean'>) {
    const searches: unknown[] = []
    const bars = actressBars(
      actressPlays(played, summaries),
      (a) => personLabel('actress', a, set, names, true),
      (id, label) => searches.push({ terms: [{ kind: 'actress', id, name: label }] }),
    )
    for (const b of bars) b.onClick?.()
    return { bars: bars.map(({ onClick, ...rest }) => ({ ...rest, clickable: !!onClick })), searches }
  }
  function viaOld(set: Pick<Settings, 'nameKorean'>) {
    const searches: unknown[] = []
    const bars = legacyActresses(played, summaries, set, names, (q) => searches.push(q))
    for (const b of bars) b.onClick?.()
    return { bars: bars.map(({ onClick, ...rest }) => ({ ...rest, clickable: !!onClick })), searches }
  }

  it('옛 배우 막대와 같다 (한글 이름을 켠 때·끈 때)', () => {
    for (const set of [settings, { nameKorean: false }]) {
      const now = viaNew(set)
      expect(now).toEqual(viaOld(set))
      expect(now.bars.length).toBe(10)
    }
  })

  it('재생 횟수 합이 큰 순서, 같으면 작품 수가 많은 순서, 상위 10명, 품번 없는 파일은 세지 않는다', () => {
    const plays = actressPlays(played, summaries)
    expect(plays).toHaveLength(10)
    for (let i = 1; i < plays.length; i++) {
      const [x, y] = [plays[i - 1], plays[i]]
      expect(x.plays > y.plays || (x.plays === y.plays && x.works >= y.works)).toBe(true)
    }
    // 12명 중 10명만, 합계는 직접 센 값
    const want = new Map<number, { plays: number; works: number }>()
    for (const [key, p] of played)
      for (const a of summaries.get(key)?.actresses ?? []) want.set(a.id, { plays: (want.get(a.id)?.plays ?? 0) + p.count, works: (want.get(a.id)?.works ?? 0) + 1 })
    for (const e of plays) expect({ plays: e.plays, works: e.works }).toEqual(want.get(e.a.id))
    expect(actresses.length).toBe(12)
  })

  it('작은 예: 합계·정렬·같은 점수 순서·limit', () => {
    const a1 = actress(1)
    const a2 = actress(2)
    const a3 = actress(3)
    const s = new Map<string, WorkSummary>([
      ['A-1', summary('A-1', [a1, a2])],
      ['A-2', summary('A-2', [a1])],
      ['A-3', summary('A-3', [a3])],
      ['file:x|1', summary('file:x|1', [a3])],
    ])
    const p = new Map<string, PlayEntry>([
      ['A-1', { at: 1, count: 2 }],
      ['A-2', { at: 1, count: 1 }],
      ['A-3', { at: 1, count: 3 }],
      ['file:x|1', { at: 1, count: 100 }],
      ['NONE-1', { at: 1, count: 100 }],
    ])
    // a1: 3번·2편, a2: 2번·1편, a3: 3번·1편 → 3번 같으면 작품 수가 많은 a1이 먼저
    expect(actressPlays(p, s).map((e) => [e.a.id, e.plays, e.works])).toEqual([
      [1, 3, 2],
      [3, 3, 1],
      [2, 2, 1],
    ])
    expect(actressPlays(p, s, 2).map((e) => e.a.id)).toEqual([1, 3])
    expect(actressPlays(new Map(), s)).toEqual([])
  })

  it('막대 글과 누르면 할 일', () => {
    const a = actress(5, { ko: '한글5' })
    const s = new Map([['A-1', summary('A-1', [a])]])
    const p = new Map<string, PlayEntry>([['A-1', { at: 1, count: 1500 }]])
    const picked: [number, string][] = []
    const [bar] = actressBars(
      actressPlays(p, s),
      (x) => personLabel('actress', x, { nameKorean: true }, new Map(), true),
      (id, label) => picked.push([id, label]),
    )
    expect(bar).toMatchObject({ key: '5', label: '한글5', value: 1500, text: `${(1500).toLocaleString()}번 · 1편` })
    expect(bar.title).toBe(`한글5 (배우5 (別名5)) · 1편을 ${(1500).toLocaleString()}번 재생\n눌러서 이 배우 검색`)
    bar.onClick?.()
    expect(picked).toEqual([[5, '한글5']])
  })

  it('같은 배우의 첫 번째 기록으로 이름을 정한다', () => {
    const s = new Map([
      ['A-1', summary('A-1', [actress(1, { ko: '먼저' })])],
      ['A-2', summary('A-2', [actress(1, { ko: '나중' })])],
    ])
    const p = new Map<string, PlayEntry>([
      ['A-1', { at: 1, count: 1 }],
      ['A-2', { at: 1, count: 1 }],
    ])
    expect(actressPlays(p, s)[0].a.ko).toBe('먼저')
  })
})

describe('playCharts', () => {
  const local = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime()
  // 월요일마다 12주 (9월 둘째 주부터 11월까지: 달이 두 번 바뀐다)
  const weeks = Array.from({ length: 12 }, (_, i) => ({ start: local(2026, 9, 7 + i * 7), count: i * 3 }))
  const stats = { weeks, weekdays: [5, 1, 2, 3, 4, 0, 12345], hours: Array.from({ length: 24 }, (_, h) => h * 2) }

  it('옛 막대와 같다', () => {
    expect(playCharts(stats)).toEqual(legacyCharts(stats))
    const empty = { weeks: [], weekdays: [0, 0, 0, 0, 0, 0, 0], hours: Array.from({ length: 24 }, () => 0) }
    expect(playCharts(empty)).toEqual(legacyCharts(empty))
  })

  it('주별: 첫 막대와 달이 바뀐 주에만 "n월", 풍선 글은 월요일 ~ 일요일', () => {
    const { weeks: bars } = playCharts(stats)
    expect(bars.map((b) => b.label)).toEqual(['9월', '', '', '', '10월', '', '', '', '11월', '', '', ''])
    expect(bars[0]).toMatchObject({ key: String(weeks[0].start), value: 0, title: '9. 7. ~ 9. 13.: 0번' })
    // 달을 넘는 주도 일요일까지 (9. 28. ~ 10. 4.)
    expect(bars[3].title).toBe('9. 28. ~ 10. 4.: 9번')
    expect(bars[4].label).toBe('10월')
  })

  it('요일: 월요일부터 일요일 순서, 값은 0 = 일요일 기준 표에서', () => {
    const { weekdays } = playCharts(stats)
    expect(weekdays.map((b) => [b.key, b.label, b.value])).toEqual([
      ['1', '월', 1],
      ['2', '화', 2],
      ['3', '수', 3],
      ['4', '목', 4],
      ['5', '금', 0],
      ['6', '토', 12345],
      ['0', '일', 5],
    ])
    expect(weekdays[5].title).toBe(`토요일: ${(12345).toLocaleString()}번`)
  })

  it('시간대: 24칸, 3시간마다 시각을 적는다', () => {
    const { hours } = playCharts(stats)
    expect(hours).toHaveLength(24)
    expect(hours.map((b) => b.label).join('|')).toBe('0|||3|||6|||9|||12|||15|||18|||21||')
    expect(hours[13]).toMatchObject({ key: '13', value: 26, title: '13시: 26번' })
  })

  it('다시 불러도 입력을 바꾸지 않는다', () => {
    const copy = JSON.parse(JSON.stringify(stats))
    playCharts(stats)
    expect(stats).toEqual(copy)
  })
})
