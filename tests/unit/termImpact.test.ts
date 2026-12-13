// 용어 변경 영향 미리보기: 용어 차이·글(termImpactView.ts), 검색 워커가 번역 캐시(titles.db)와 원제에서 찾기(작은 가짜 DB 둘),
// IPC 처리기의 원문 다듬기. 번역 서버·모델은 쓰지 않는다.
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { titleHash } from '@shared/titleKo'
import type { TermImpact } from '@shared/types'
import { TERM_IMPACT_LIST, TERM_IMPACT_SOURCES, type UserTerm } from '@shared/userTerms'
import { CatalogQueries, openCatalogDb } from '../../src/main/catalog/queries'
import { CREATE_INDEXES, CREATE_TABLES } from '../../src/main/catalog/schema'
import type { CatalogService } from '../../src/main/catalog/service'
import { titleHandlers } from '../../src/main/ipc/titles'
import type { JsonStore } from '../../src/main/jsonStore'
import { TITLES_SCHEMA } from '../../src/main/translate/store'
import { changeText, impactMore, impactSources, impactText, termChanges } from '../../src/renderer/src/termImpactView'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)

describe('용어 차이와 글', () => {
  const saved: UserTerm[] = [
    { ja: '中出し', ko: '질내사정' },
    { ja: '人妻', ko: '유부녀' },
    { ja: '熟女', ko: '숙녀' },
  ]
  it('더함·고침은 편집 글 순서로, 지움은 뒤에. 그대로인 용어는 넣지 않는다', () => {
    const next: UserTerm[] = [
      { ja: 'ナンパ', ko: '헌팅' },
      { ja: '人妻', ko: '아내' },
      { ja: '中出し', ko: '질내사정' },
    ]
    const c = termChanges(saved, next)
    expect(c).toEqual([
      { ja: 'ナンパ', before: null, after: '헌팅' },
      { ja: '人妻', before: '유부녀', after: '아내' },
      { ja: '熟女', before: '숙녀', after: null },
    ])
    expect(c.map(changeText)).toEqual(['더함 ナンパ = 헌팅', '고침 人妻: 유부녀 → 아내', '지움 熟女 = 숙녀'])
    expect(termChanges(saved, saved)).toEqual([])
  })
  it('영향 글과 물을 원문 수', () => {
    const i: TermImpact = { ja: 'x', total: 12, manual: 2, works: [] }
    expect(impactText(undefined)).toBe('찾는 중…')
    expect(impactText({ ...i, total: 0, manual: 0 })).toBe('이 원문이 들어간 기존 번역 없음')
    expect(impactText(i)).toBe('이 원문이 들어간 기존 번역 12편 (직접 고친 제목 2편)')
    expect(impactText({ ...i, manual: 0 })).toBe('이 원문이 들어간 기존 번역 12편')
    expect(impactMore(i)).toBe('앞의 0편만 보입니다 (직접 고친 제목 먼저, 발매일 최신 순)')
    expect(impactMore({ ...i, total: 0 })).toBe('')
    const many = Array.from({ length: TERM_IMPACT_SOURCES + 5 }, (_, n) => ({ ja: `w${n}`, before: null, after: 'k' }))
    expect(impactSources(many)).toHaveLength(TERM_IMPACT_SOURCES)
  })
})

/** 작품 데이터와 번역 캐시를 만들어 검색 워커처럼 연다 */
function openFake(dir: string, withTitles = true) {
  const dbFile = path.join(dir, 'catalog.db')
  const db = new DatabaseSync(dbFile)
  db.exec(CREATE_TABLES)
  const work = db.prepare(`INSERT INTO work (id, code, prefix, num, cid, cids, services, title_ja, date) VALUES (?, ?, 'ABC', ?, '', '', '', ?, ?)`)
  const works: [number, string, string, string][] = [
    [1, 'ABC-001', '人妻と中出し温泉', '2024-01-01'],
    [2, 'ABC-002', '人妻の休日', '2024-03-01'],
    [3, 'ABC-003', '人妻の秘密', '2024-02-01'],
    [4, 'ABC-004', '熟女の旅', '2024-04-01'],
    [5, 'ABC-005', '人妻だけど', '2024-05-01'],
  ]
  for (const [id, code, title, date] of works) work.run(id, code, id, title, date)
  for (const [, sql] of CREATE_INDEXES) db.exec(sql)
  db.close()
  const titlesFile = path.join(dir, 'titles.db')
  const t = new DatabaseSync(titlesFile)
  t.exec(TITLES_SCHEMA)
  const put = t.prepare('INSERT INTO ko_title (code, h, ko, how, at) VALUES (?, ?, ?, ?, 1)')
  put.run('ABC-001', titleHash('人妻と中出し温泉'), '유부녀와 질내사정 온천', 1)
  put.run('ABC-002', titleHash('人妻の休日'), '아내의 휴일 (직접)', 4)
  put.run('ABC-003', titleHash('人妻の秘密'), '유부녀의 비밀', 1)
  // 원제가 바뀐 뒤의 옛 번역은 지금 번역이 아니다
  put.run('ABC-005', titleHash('人妻だった'), '유부녀였다', 1)
  // 번역 실패는 기존 번역이 아니다
  put.run('ABC-004', titleHash('熟女の旅'), null, 9)
  put.run('series:1', titleHash('人妻シリーズ'), '유부녀 시리즈', 1)
  t.close()
  const opened = openCatalogDb(dbFile, withTitles ? titlesFile : null)
  return { q: new CatalogQueries(opened.db, opened.titles), close: () => opened.db.close() }
}

describe('검색 워커: 이 원문이 들어간 기존 번역', () => {
  it('지금 원제의 번역만, 직접 고친 제목을 먼저(표시), 그다음 발매일 최신 순. 시리즈 이름·실패·옛 원제 번역은 빼고 limit편까지', () => {
    const { q, close } = openFake(tmpDir('term-impact-'))
    try {
      const [wife, cream, mature, none] = q.termImpact(['人妻', '中出し', '熟女', '存在しない'], 10)!
      expect(wife).toMatchObject({ ja: '人妻', total: 3, manual: 1 })
      expect(wife.works.map((w) => [w.code, w.manual])).toEqual([
        ['ABC-002', true],
        ['ABC-003', false],
        ['ABC-001', false],
      ])
      expect(wife.works[0]).toEqual({ id: 2, code: 'ABC-002', titleJa: '人妻の休日', ko: '아내의 휴일 (직접)', manual: true })
      expect(cream).toMatchObject({ total: 1, manual: 0 })
      expect(cream.works.map((w) => w.code)).toEqual(['ABC-001'])
      expect(mature).toEqual({ ja: '熟女', total: 0, manual: 0, works: [] })
      expect(none.total).toBe(0)
      // 목록만 자르고 수는 모두 센다
      const [cut] = q.termImpact(['人妻'], 1)!
      expect(cut.total).toBe(3)
      expect(cut.works).toHaveLength(1)
    } finally {
      close()
    }
  })

  it('번역 캐시가 붙어 있지 않으면 null', () => {
    const { q, close } = openFake(tmpDir('term-impact-none-'), false)
    try {
      expect(q.termImpact(['人妻'], 10)).toBeNull()
    } finally {
      close()
    }
  })
})

describe('IPC: 원문을 다듬어 물을 수만큼', () => {
  it('글자로 바꾸고 앞뒤 빈칸을 떼며 같은 원문은 한 번, 빈 것은 빼고, 원문 수와 작품 수를 자른다', async () => {
    const termImpact = vi.fn(async (sources: string[], limit: number) => sources.map((ja) => ({ ja, total: limit, manual: 0, works: [] })))
    const h = titleHandlers({
      names: {} as JsonStore<never>,
      terms: {} as JsonStore<UserTerm[]>,
      catalog: { termImpact } as unknown as CatalogService,
      titleStore: {} as never,
      translate: () => null,
      send: vi.fn(),
    })
    await h.terms.impact([' 人妻 ', '人妻', '', 5, 'x'.repeat(100)] as never)
    expect(termImpact).toHaveBeenLastCalledWith(['人妻', '5', 'x'.repeat(40)], TERM_IMPACT_LIST)
    await h.terms.impact(Array.from({ length: 50 }, (_, i) => `w${i}`))
    expect(termImpact.mock.calls.at(-1)![0]).toHaveLength(TERM_IMPACT_SOURCES)
    await h.terms.impact('人妻' as never)
    expect(termImpact).toHaveBeenLastCalledWith([], TERM_IMPACT_LIST)
  })
})
