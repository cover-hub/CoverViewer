import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { boostFactorOf, cleanBoostFactor, cleanTasteConditions, TASTE_BOOST_MAX, TASTE_BOOST_MIN } from '@shared/taste'
import type { Suggestion, TasteCondition } from '@shared/types'
import { cleanTasteOptions, tasteRequest } from '../../src/main/taste'
import { defaultSettings, sanitizeSettings } from '../../src/main/settings'
import { addTasteCondition, setTasteBoost, tasteBoostOf, tasteNotes, tasteSuggestion, toggleTasteBoost } from '../../src/renderer/src/picksView'
import { openFakeCatalog } from './catalogFixture'
import { cleanTmp, tmpDir } from './tmp'

describe('추천 조건 입력', () => {
  it('아는 종류·양수 번호·이름만 받고 중복과 개수를 자른다', () => {
    expect(
      cleanTasteConditions([
        null,
        { kind: 'actor', id: 1, name: 'a' },
        { kind: 'genre', id: -1, name: 'b' },
        { kind: 'genre', id: '2', name: ' 장르 ' },
        { kind: 'genre', id: 2, name: '중복' },
        { kind: 'title', name: '同窓会' },
      ]),
    ).toEqual([
      { kind: 'genre', id: 2, name: '장르' },
      { kind: 'title', id: null, name: '同窓会' },
    ])
    expect(cleanTasteConditions(Array.from({ length: 30 }, (_, id) => ({ kind: 'series', id: id + 1, name: 'a' })))).toHaveLength(20)
    expect(cleanTasteConditions('all')).toEqual([])
    const only: TasteCondition[] = [{ kind: 'title', id: null, name: '同窓会' }]
    const opts = cleanTasteOptions({ only })
    expect(tasteRequest([], {}, [], [], opts, []).only).toEqual(only)
  })

  it('칩을 다시 고르면 하나만 남고, 추천에 맞는 자동완성만 받는다', () => {
    const e: TasteCondition = { kind: 'actress', id: 1, name: '새 이름' }
    expect(addTasteCondition([{ ...e, name: '옛 이름' }], e)).toEqual([e])
    expect(tasteSuggestion({ kind: 'genre', id: 2, label: '장르' })).toMatchObject({ kind: 'genre', id: 2, name: '장르' })
    for (const kind of ['code', 'prefix', 'actor', 'text'] as Suggestion['kind'][]) expect(tasteSuggestion({ kind, id: 1, label: 'a' })).toBeNull()
  })

  it('작품 숨기기 설정은 취향에서 빼기와 따로 남기고 main 입력에도 전달한다', () => {
    const e: TasteCondition = { kind: 'genre', id: 2, name: '장르' }
    const s = sanitizeSettings({ tasteHidden: [e, e, { kind: 'unknown', id: 1, name: 'x' }], tasteMuted: ['actress:1'] }, defaultSettings('x'))
    expect(s.tasteHidden).toEqual([e])
    expect(s.tasteMuted).toEqual(['actress:1'])
    expect(tasteRequest([], {}, [], [], cleanTasteOptions({}), s.tasteMuted, null, { hidden: s.tasteHidden }).hidden).toEqual([e])
  })

  it('올리기는 2배 켜고 끄기이며, 취향에서 뺀 항목을 다시 넣는다', () => {
    const e: TasteCondition = { kind: 'actress', id: 1, name: 'a' }
    const next = toggleTasteBoost(e, { tasteMuted: ['actress:1', 'genre:2'], tasteBoosted: ['title:同窓会'], tasteBoostFactors: { 'title:同窓会': 5 } })
    expect(next).toEqual({ tasteMuted: ['genre:2'], tasteBoosted: ['title:同窓会', 'actress:1'], tasteBoostFactors: { 'title:同窓会': 5, 'actress:1': 2 } })
    expect(toggleTasteBoost(e, next)).toEqual({ tasteMuted: ['genre:2'], tasteBoosted: ['title:同窓会'], tasteBoostFactors: { 'title:同窓会': 5 } })
    expect(sanitizeSettings({ tasteBoosted: ['genre:2', 'genre:2', 'bad', null] }, defaultSettings('x')).tasteBoosted).toEqual(['genre:2'])
  })

  it('올리기 배율: 항목마다 1.5~10배로 고르고, 예전 저장값(배율 없음)은 2배, 범위 밖은 자른다', () => {
    const e: TasteCondition = { kind: 'actress', id: 1, name: 'a' }
    const s = { tasteMuted: [], tasteBoosted: ['genre:2'], tasteBoostFactors: {} }
    // 예전에 저장한 올리기는 배율이 없으니 2배
    expect(tasteBoostOf({ kind: 'genre', id: 2, name: 'g' }, s)).toBe(2)
    expect(tasteBoostOf(e, s)).toBeNull()
    const five = setTasteBoost(e, 5, s)
    expect(five).toEqual({ tasteMuted: [], tasteBoosted: ['genre:2', 'actress:1'], tasteBoostFactors: { 'actress:1': 5 } })
    expect(tasteBoostOf(e, five)).toBe(5)
    // 다시 고르면 바꿀 뿐 쌓지 않는다
    expect(setTasteBoost(e, 10, five).tasteBoostFactors).toEqual({ 'actress:1': 10 })
    expect(setTasteBoost(e, 10, five).tasteBoosted).toEqual(['genre:2', 'actress:1'])
    expect(setTasteBoost(e, 99, five).tasteBoostFactors['actress:1']).toBe(TASTE_BOOST_MAX)
    expect(setTasteBoost(e, null, five)).toEqual(s)
    expect([1.5, 3, 0.2, -5, 1e9, '7', 'x', null].map(cleanBoostFactor)).toEqual([1.5, 3, TASTE_BOOST_MIN, TASTE_BOOST_MIN, TASTE_BOOST_MAX, 7, 2, 2])
    expect(boostFactorOf({ 'actress:1': 3 }, 'actress:1')).toBe(3)
    expect(boostFactorOf({ 'actress:1': 3 }, 'actress:2')).toBe(2)
    expect(boostFactorOf({}, 'constructor')).toBe(2)
    // 설정을 저장할 때도 같은 범위로 자르고 모르는 열쇠는 뺀다
    const clean = sanitizeSettings({ tasteBoosted: ['actress:1'], tasteBoostFactors: { 'actress:1': 50, 'genre:2': 1, bad: 3, 'series:3': 'x' } }, defaultSettings('x'))
    expect(clean.tasteBoostFactors).toEqual({ 'actress:1': TASTE_BOOST_MAX, 'genre:2': TASTE_BOOST_MIN, 'series:3': 2 })
    expect(sanitizeSettings({ tasteBoostFactors: [1, 2] }, defaultSettings('x')).tasteBoostFactors).toEqual({})
    expect(defaultSettings('x').tasteBoostFactors).toEqual({})
    // main 입력에는 올린 항목의 배율만 (고르지 않은 것은 2배, 범위 밖은 자른다)
    const req = tasteRequest([], {}, [], [], cleanTasteOptions({}), [], null, { boosted: ['actress:1', 'genre:2'], boostFactors: { 'actress:1': 30, 'series:9': 5 } })
    expect(req.boostFactors).toEqual({ 'actress:1': TASTE_BOOST_MAX, 'genre:2': 2 })
  })

  it('카드 아래 "왜 추천"에 올린 배율을 적는다', () => {
    const actress = { kind: 'actress' as const, id: 1, name: 'a', ko: null, weight: 1, works: 3 }
    const genre = { kind: 'genre' as const, id: 2, name: '장르', ko: null, weight: 1, works: 3 }
    const pick = { work: { code: 'ABC-001' }, reasons: [actress, genre], fresh: false } as unknown as Parameters<typeof tasteNotes>[0][number]
    const s = { tasteMuted: [], tasteBoosted: ['actress:1'], tasteBoostFactors: { 'actress:1': 5 } }
    expect(
      tasteNotes(
        [pick],
        (e) => e.name,
        (e) => tasteBoostOf(e, s),
      ).get('ABC-001'),
    ).toBe('좋아하는 배우 ↑5배 · 장르')
    expect(tasteNotes([pick], (e) => e.name).get('ABC-001')).toBe('좋아하는 배우 · 장르')
  })
})

describe('추천에서 이것만 보기', () => {
  let fixture: ReturnType<typeof openFakeCatalog>
  beforeAll(() => {
    const dir = tmpDir('taste-conditions-')
    fixture = openFakeCatalog(dir)
    const db = new DatabaseSync(path.join(dir, 'catalog.db'))
    db.exec(
      "INSERT INTO genre (id, ja, works) VALUES (2, 'テスト', 2); INSERT INTO work_genre VALUES (4, 2), (5, 2); INSERT INTO director (id, kanji, works) VALUES (1, '監督', 1); INSERT INTO work_director VALUES (4, 1)",
    )
    db.close()
    fixture.q.setOwned(['ABC-001', 'ABC-002', 'XYZ-003'])
  })
  afterAll(() => {
    fixture?.close()
    cleanTmp()
  })
  const result = (only: TasteCondition[], extra = {}) =>
    fixture.q
      .taste({
        seeds: [
          { code: 'ABC-001', weight: 6 },
          { code: 'ABC-002', weight: 1 },
          { code: 'XYZ-003', weight: 1 },
        ],
        exclude: [],
        muted: [],
        since: null,
        upcoming: false,
        counts: { rated: 1, played: 0, favorites: 0 },
        only,
        ...extra,
      })
      .value.picks.map((p) => p.work.code)
  const term = (kind: TasteCondition['kind'], id: number | null, name = '条件'): TasteCondition => ({ kind, id, name })

  it('종류마다 조건을 적용하고 여러 조건은 모두 만족해야 한다', () => {
    for (const only of [[term('actress', 1), term('series', 10)], [term('genre', 2), term('label', 1)], [term('director', 1)], [term('maker', 1), term('title', null, '同窓会')]])
      expect(result(only)).toEqual(['ABC-004'])
    expect(result([term('label', 2)])).toEqual(['XYZ-005'])
    expect(result([term('actress', 1), term('label', 2)])).toEqual([])
  })

  it('취향 위쪽에 없는 조건도 모으고 제목의 기호는 글자로 찾는다', () => {
    expect(result([term('actress', 3)])).toEqual(['QQQ-006'])
    expect(result([term('title', null, '同窓会')])).toContain('DEF-009')
    expect(result([term('title', null, '%')])).toEqual([])
    expect(result([term('title', null, '同窓会')], { since: '2025-01-01', scoreAll: true })).toEqual(['ABC-004'])
    expect(result([term('series', 10)], { exclude: ['ABC-004'] })).toEqual([])
  })

  it('취향에서 빼기는 작품을 남기고 숨기기는 어느 하나라도 맞으면 뺀다', () => {
    expect(result([], { muted: ['actress:1'] })).toContain('ABC-004')
    for (const hidden of [
      [term('actress', 1)],
      [term('series', 10)],
      [term('label', 1)],
      [term('maker', 1)],
      [term('director', 1)],
      [term('title', null, '同窓会')],
      [term('genre', 2)],
    ])
      expect(result([], { hidden })).not.toContain('ABC-004')
    expect(result([term('genre', 2)], { hidden: [term('label', 1)] })).toEqual(['XYZ-005'])
    // 시리즈가 없는 작품은 "그 시리즈 숨기기"에 걸리지 않는다 (SQL NULL도 false로 다룬다)
    expect(result([], { hidden: [term('series', 10)] })).toContain('XYZ-005')
    expect(result([], { scoreAll: true, since: '2025-01-01', hidden: [term('actress', 1), term('label', 2)] })).toEqual(['QQQ-006'])
    expect(
      fixture.q
        .taste({
          seeds: [{ code: 'ABC-001', weight: 6 }],
          exclude: [],
          muted: [],
          hidden: [term('actress', 1)],
          since: null,
          upcoming: false,
          counts: { rated: 1, played: 0, favorites: 0 },
        })
        .value.profile.some((e) => e.kind === 'actress' && e.id === 1),
    ).toBe(true)
  })

  it('올린 항목이 겹치는 작품만 점수가 높아지고, 취향에서 빼기는 올리기보다 먼저다', () => {
    const req = {
      seeds: [
        { code: 'ABC-001', weight: 6 },
        { code: 'ABC-002', weight: 1 },
        { code: 'XYZ-003', weight: 1 },
      ],
      exclude: [],
      muted: [],
      since: null,
      upcoming: false,
      counts: { rated: 1, played: 0, favorites: 0 },
    }
    const base = fixture.q.taste(req).value
    for (const key of ['actress:1', 'series:10', 'label:1', 'maker:1', 'title:同窓会']) {
      const boosted = fixture.q.taste({ ...req, boosted: [key] }).value
      expect(boosted.picks.find((p) => p.work.code === 'ABC-004')!.score).toBeGreaterThan(base.picks.find((p) => p.work.code === 'ABC-004')!.score)
      if (key !== 'title:同窓会') expect(boosted.picks.find((p) => p.work.code === 'XYZ-005')!.score).toBe(base.picks.find((p) => p.work.code === 'XYZ-005')!.score)
    }
    expect(fixture.q.taste({ ...req, muted: ['actress:1'], boosted: ['actress:1'] }).value.picks).toEqual(fixture.q.taste({ ...req, muted: ['actress:1'] }).value.picks)
  })

  it('올리기 배율이 클수록 그 항목이 겹치는 작품의 점수가 오르고, 다른 작품은 그대로, 상한 밖 배율은 상한으로 자른다', () => {
    const req = {
      seeds: [
        { code: 'ABC-001', weight: 6 },
        { code: 'ABC-002', weight: 1 },
        { code: 'XYZ-003', weight: 1 },
      ],
      exclude: [],
      muted: [],
      since: null,
      upcoming: false,
      counts: { rated: 1, played: 0, favorites: 0 },
    }
    const run = (factor?: number) => fixture.q.taste({ ...req, boosted: ['label:1'], ...(factor === undefined ? {} : { boostFactors: { 'label:1': factor } }) }).value
    const scoreOf = (factor: number | undefined, code: string) => run(factor).picks.find((p) => p.work.code === code)!.score
    const scores = [1.5, 2, 3, 5, 10].map((f) => scoreOf(f, 'ABC-004'))
    for (let i = 1; i < scores.length; i++) expect(scores[i]).toBeGreaterThan(scores[i - 1])
    // 배율 없는 예전 올리기는 2배와 같다
    expect(scoreOf(undefined, 'ABC-004')).toBe(scoreOf(2, 'ABC-004'))
    // 상한 밖은 상한
    expect(scoreOf(1000, 'ABC-004')).toBe(scoreOf(10, 'ABC-004'))
    // 그 레이블이 아닌 작품은 배율과 상관없다
    expect(scoreOf(10, 'XYZ-005')).toBe(scoreOf(1.5, 'XYZ-005'))
  })
})
