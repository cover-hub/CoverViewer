// 통계 › 재생의 최근 관심 변화: 최근 재생 세기(recentWindow), 배우·장르 구성(interestShift), 검색 워커의 workTags(작은 가짜 작품 DB),
// 화면의 두 칸·차이 표시·안내 글(playStatsView.shiftColumns·shiftNotes).
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { InterestShift, PlayEntry } from '@shared/videoTypes'
import { CatalogQueries, openCatalogDb } from '../../src/main/catalog/queries'
import { CREATE_INDEXES, CREATE_TABLES } from '../../src/main/catalog/schema'
import type { WorkTags } from '../../src/main/catalog/query/works'
import { interestShift, recentWindow } from '../../src/main/videos/interest'
import type { PlayLogEntry } from '../../src/main/videos/plays'
import { SHIFT_MIN_PLAYS, shiftColumns, shiftMark, shiftNotes } from '../../src/renderer/src/playStatsView'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)

const DAY = 24 * 3600_000
const NOW = new Date('2026-10-18T03:00:00Z').getTime()

const play = (key: string, at: number, src?: 'potplayer'): PlayLogEntry => ({
  kind: 'play',
  at,
  key,
  code: key.startsWith('file:') ? null : key,
  name: `${key}.mp4`,
  size: 1,
  root: 'r1',
  ...(src ? { src } : {}),
})

describe('recentWindow: 최근 재생만 품번마다 센다', () => {
  it('30일 안의 앱·PotPlayer 재생을 더하고, 오래된 것·미래 시각·재생목록은 넣지 않는다. 품번 없는 파일은 따로 센다', () => {
    const app: PlayLogEntry[] = [
      play('AAA-001', NOW - 40 * DAY),
      play('AAA-001', NOW - 2 * DAY),
      play('AAA-001', NOW - 1 * DAY),
      play('file:x.mp4|1', NOW - DAY),
      { kind: 'playlist', at: NOW - DAY, name: 'p', count: 9 },
      play('BBB-002', NOW + DAY),
    ]
    const pot = [play('CCC-003', NOW - 3 * DAY, 'potplayer')]
    const w = recentWindow(app, {}, pot, {}, NOW)
    expect([...w.codes]).toEqual([
      ['AAA-001', 2],
      ['CCC-003', 1],
    ])
    expect(w.files).toBe(1)
    expect(w.trimmed).toBe(false)
  })

  it('날짜 모르는 재생은 출처별로 요약 횟수 − 로그 줄 수로 센다 (PotPlayer 처음 읽기는 날짜 0으로 요약에만 있다)', () => {
    const appPlayed: Record<string, PlayEntry> = { 'AAA-001': { at: NOW, count: 5 }, 'BBB-002': { at: 0, count: 2 } }
    const potPlayed: Record<string, PlayEntry> = { 'CCC-003': { at: 0, count: 1 }, 'DDD-004': { at: NOW - DAY, count: 1 } }
    const w = recentWindow([play('AAA-001', NOW - DAY), play('AAA-001', NOW - 50 * DAY)], appPlayed, [play('DDD-004', NOW - DAY, 'potplayer')], potPlayed, NOW)
    expect(w.undated).toEqual({ app: 3 + 2, potplayer: 1 })
    expect(w.codes.get('AAA-001')).toBe(1)
  })

  it('로그가 줄이는 한도(keep)만큼 쌓였으면 잘렸을 수 있다고 알린다', () => {
    const log = [play('A-1', NOW - DAY), play('A-1', NOW - DAY)]
    expect(recentWindow(log, {}, [], {}, NOW, 30, 2).trimmed).toBe(true)
    expect(recentWindow([], {}, log, {}, NOW, 30, 2).trimmed).toBe(true)
    expect(recentWindow(log, {}, [], {}, NOW, 30, 3).trimmed).toBe(false)
  })
})

const TAGS: WorkTags = {
  works: [
    { code: 'AAA-001', actresses: [1], genres: [10, 11] },
    { code: 'AAA-002', actresses: [1], genres: [10] },
    { code: 'BBB-001', actresses: [2], genres: [11] },
    { code: 'BBB-002', actresses: [2, 2], genres: [11] },
    { code: 'CCC-001', actresses: [3], genres: [12] },
  ],
  actresses: [
    { id: 1, name: 'あい', ko: '아이' },
    { id: 2, name: 'びい', ko: '비이' },
    { id: 3, name: 'しい', ko: null },
  ],
  genres: [
    { id: 10, name: '巨乳' },
    { id: 11, name: '人妻' },
    { id: 12, name: 'ドラマ' },
  ],
}

describe('interestShift: 최근 재생 수와 가진 작품 수를 배우·장르마다', () => {
  it('최근은 재생 수, 보유는 작품 수(같은 품번은 한 번). 데이터에 없는 품번은 분모에서 빼고 따로 센다. 한 작품에 같은 배우가 두 번 있어도 한 번', () => {
    const w = {
      codes: new Map([
        ['CCC-001', 6],
        ['BBB-002', 1],
        ['ZZZ-999', 2],
      ]),
      files: 1,
      undated: { app: 4, potplayer: 1 },
      trimmed: false,
    }
    const s = interestShift(w, ['AAA-001', 'AAA-002', 'BBB-001', 'BBB-002', 'AAA-001', 'NOPE-1'], TAGS)
    expect(s).toMatchObject({ days: 30, recentPlays: 7, recentFiles: 1, recentUnknown: 2, ownedWorks: 4, ownedUnknown: 1, undated: { app: 4, potplayer: 1 } })
    expect(s.actresses).toEqual([
      { id: 3, name: 'しい', ko: null, recent: 6, owned: 0 },
      { id: 2, name: 'びい', ko: '비이', recent: 1, owned: 2 },
      { id: 1, name: 'あい', ko: '아이', recent: 0, owned: 2 },
    ])
    expect(s.genres.map((g) => [g.name, g.recent, g.owned])).toEqual([
      ['ドラマ', 6, 0],
      ['人妻', 1, 3],
      ['巨乳', 0, 2],
    ])
  })

  it('최근·보유 각각 상위 top개의 합집합만 보낸다', () => {
    const w = { codes: new Map([['CCC-001', 1]]), files: 0, undated: { app: 0, potplayer: 0 }, trimmed: false }
    const s = interestShift(w, ['AAA-001', 'AAA-002', 'BBB-001'], TAGS, 30, 1)
    // 최근 1위 しい + 보유 1위 あい(2편, 같은 2편이면 번호 순)
    expect(s.actresses.map((a) => a.id)).toEqual([3, 1])
  })
})

describe('workTags: 검색 워커가 품번의 배우·장르를 읽는다 (작은 가짜 작품 DB)', () => {
  it('판매·행사 표시 장르는 빼고, 데이터에 없는 품번은 빠지며, 배우 이름은 한자 > 로마자 > 가나', () => {
    const dir = tmpDir('interest-')
    const dbFile = path.join(dir, 'catalog.db')
    const db = new DatabaseSync(dbFile)
    db.exec(CREATE_TABLES)
    const work = db.prepare(`INSERT INTO work (id, code, prefix, num, cid, cids, services) VALUES (?, ?, 'ABC', ?, '', '', '')`)
    work.run(1, 'ABC-001', 1)
    work.run(2, 'ABC-002', 2)
    db.exec("INSERT INTO actress (id, kanji, romaji) VALUES (1, NULL, 'Ai Test'), (2, 'びい', 'Bii')")
    db.exec("INSERT INTO genre (id, ja) VALUES (10, '巨乳'), (11, 'セール対象商品'), (12, '人妻')")
    db.exec('INSERT INTO work_actress (work_id, actress_id, ord) VALUES (1, 1, 0), (1, 2, 1), (2, 2, 0)')
    db.exec('INSERT INTO work_genre (work_id, genre_id) VALUES (1, 10), (1, 11), (2, 12)')
    for (const [, sql] of CREATE_INDEXES) db.exec(sql)
    db.close()
    const opened = openCatalogDb(dbFile)
    try {
      const q = new CatalogQueries(opened.db, false)
      const t = q.workTags(['ABC-001', 'ABC-002', 'NONE-1'])
      expect(t.works).toEqual([
        { code: 'ABC-001', actresses: [1, 2], genres: [10] },
        { code: 'ABC-002', actresses: [2], genres: [12] },
      ])
      expect(t.actresses.map((a) => [a.id, a.name])).toEqual([
        [1, 'Ai Test'],
        [2, 'びい'],
      ])
      expect(t.genres.map((g) => g.name).sort()).toEqual(['人妻', '巨乳'])
      expect(q.workTags([])).toEqual({ works: [], actresses: [], genres: [] })
    } finally {
      opened.db.close()
    }
  })
})

describe('화면: 두 칸과 차이 표시', () => {
  it('15%p 이상 차이, 또는 두 배 이상이면서 2.5%p 이상 차이(많은 쪽 수 3 이상)일 때만. 최근 재생이 적으면 표시하지 않는다', () => {
    expect(shiftMark(0.4, 0.1, 10)).toBe('up')
    expect(shiftMark(0.05, 0.3, 10)).toBe('down')
    // 흔한 장르: 두 배는 안 되지만 15%p 넘게
    expect(shiftMark(0.63, 0.46, 176)).toBe('up')
    expect(shiftMark(0.3, 0.2, 10)).toBeNull()
    // 배우: 비율은 작아도 두 배 넘고 2.5%p 이상 (실제 기록의 8.5% ↔ 2.4%)
    expect(shiftMark(0.085, 0.024, 176, 15, 42)).toBe('up')
    expect(shiftMark(0.006, 0.03, 176, 1, 51)).toBeNull()
    expect(shiftMark(0.005, 0.04, 176, 1, 51)).toBe('down')
    // 두 배는 넘지만 차이가 2.5%p 안 됨 / 많은 쪽 수가 3 미만
    expect(shiftMark(0.03, 0.01, 176, 5, 5)).toBeNull()
    expect(shiftMark(0.08, 0.02, 10, 2, 9)).toBeNull()
    expect(shiftMark(0.08, 0.02, 10, 3, 9)).toBe('up')
    expect(shiftMark(0.9, 0, SHIFT_MIN_PLAYS - 1)).toBeNull()
  })

  it('최근 칸은 재생 순, 보유 칸은 작품 순. 같은 배우는 두 칸에서 같은 표시, 누르면 그 배우를 검색한다', () => {
    const w = {
      codes: new Map([
        ['CCC-001', 6],
        ['BBB-002', 1],
      ]),
      files: 0,
      undated: { app: 0, potplayer: 0 },
      trimmed: false,
    }
    const s = interestShift(w, ['AAA-001', 'AAA-002', 'BBB-001', 'BBB-002'], TAGS)
    const pick = vi.fn()
    const c = shiftColumns(s, s.actresses, (r) => r.ko ?? r.name, pick)
    expect(c.recent.map((l) => [l.label, l.text, l.other, l.mark])).toEqual([
      ['しい', '86% · 6번', '보유 0%', 'up'],
      ['비이', '14% · 1번', '보유 50%', 'down'],
    ])
    expect(c.owned.map((l) => [l.label, l.text, l.other, l.mark])).toEqual([
      ['비이', '50% · 2편', '최근 14%', 'down'],
      ['아이', '50% · 2편', '최근 0%', 'down'],
    ])
    c.owned[1].onClick()
    expect(pick).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), '아이')
    expect(c.recent[0].title).toContain('최근 30일 재생 6번 (86%) · 가진 작품 0편 (0%)')
  })

  it('안내: 뺀 것·날짜 모르는 재생·잘렸을 수 있음·재생이 적음. 없는 것은 말하지 않는다', () => {
    const base: InterestShift = {
      days: 30,
      recentPlays: 10,
      recentFiles: 0,
      recentUnknown: 0,
      ownedWorks: 3,
      ownedUnknown: 0,
      undated: { app: 0, potplayer: 0 },
      trimmed: false,
      actresses: [],
      genres: [],
    }
    expect(shiftNotes(base)).toEqual([])
    const notes = shiftNotes({ ...base, recentPlays: 2, recentFiles: 3, recentUnknown: 1, ownedUnknown: 4, undated: { app: 5, potplayer: 7 }, trimmed: true })
    expect(notes).toEqual([
      '최근 재생 중 품번 없는 영상 3번, 작품 데이터에 없는 품번 1번은 배우·장르를 몰라 뺐습니다.',
      '가진 작품 중 작품 데이터에 없는 4편은 뺐습니다.',
      '날짜를 모르는 재생은 최근에 넣지 않았습니다: 앱 기록 5번 (날짜를 남기기 전이거나 오래되어 잘린 기록) · PotPlayer 7번 (처음 읽을 때 이미 목록에 있던 것 등).',
      '재생 로그가 한도에 닿아 오래된 날짜 기록 일부가 잘렸을 수 있습니다 (횟수는 그대로입니다).',
      '최근 재생이 2번뿐이라 차이는 표시하지 않습니다.',
    ])
    expect(shiftNotes({ ...base, undated: { app: 0, potplayer: 2 } })).toEqual([
      '날짜를 모르는 재생은 최근에 넣지 않았습니다: PotPlayer 2번 (처음 읽을 때 이미 목록에 있던 것 등).',
    ])
  })
})
