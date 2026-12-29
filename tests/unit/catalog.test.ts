// 작은 가짜 덤프로 가져오기·검색 전체를 확인한다 (실제 덤프와 같은 pg_dump COPY 형식).
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FollowStatus, SearchRequest } from '@shared/types'
import { copyValue, galleryOf, picUrl } from '../../src/main/catalog/importer'
import { CatalogQueries, openCatalogDb } from '../../src/main/catalog/queries'
import { CREATE_FTS, CREATE_INDEXES, CREATE_TABLES } from '../../src/main/catalog/schema'
import type { FollowSeen } from '../../src/main/catalog/query/follows'
import { FollowService } from '../../src/main/follows'
import { TitleStore } from '../../src/main/translate/store'
import { DEFAULT_HIDE } from '@shared/hideRules'
import { titleHash } from '@shared/titleKo'
import { copy, importFixture, row, video, VIDEO_COLS } from './importFixture'
import { cleanTmp, tmpDir } from './tmp'

const DUMP =
  '--\n-- PostgreSQL database dump\n--\n\nCREATE TABLE public.derived_actress (\n    id integer NOT NULL\n);\n\n' +
  copy(
    'derived_actress',
    ['id', 'name_romaji', 'image_url', 'name_kanji', 'name_kana'],
    [
      row(1006229, 'Tsukasa Aoi', 'aoi_tukasa.jpg', '葵つかさ', 'あおいつかさ'),
      row(1060823, 'Sayaka Otoshiro', 'otosiro_sayaka.jpg', '乙白さやか', 'おとしろさやか'),
      row(999, 'Movie Only', null, '映画だけ', 'えいがだけ'),
    ],
  ) +
  copy(
    'derived_category',
    ['id', 'name_en', 'name_ja'],
    [row(2001, 'Big Tits', '巨乳'), row(8508, 'Big Tits', '巨乳'), row(6533, 'Hi-Def', 'ハイビジョン'), row(4004, 'Groping', null)],
  ) +
  copy('derived_director', ['id', 'name_kanji', 'name_kana', 'name_romaji'], [row(101625, '苺原', 'いちごはら', null)]) +
  copy('derived_label', ['id', 'name_en', 'name_ja'], [row(3474, 'S1 NO.1 STYLE', null)]) +
  copy('derived_maker', ['id', 'name_en', 'name_ja'], [row(3152, 'S1 NO.1 STYLE', 'エスワン'), row(1, 'Movie Studio', null)]) +
  copy('derived_series', ['id', 'name_en', 'name_ja'], [row(77, 'Summer Series', '夏のシリーズ')]) +
  copy('derived_site', ['id', 'name'], [row(1, 'DMM.com'), row(2, 'FANZA')]) +
  copy('derived_video', VIDEO_COLS, [
    video('ssis00001', 'SSIS-001', '禁欲の果てに 葵つかさ', '2021-02-19', 2, 'digital', {
      gallery_full_first: 'digital/video/ssis00001/ssis00001jp-1',
      gallery_full_last: 'digital/video/ssis00001/ssis00001jp-10',
      gallery_thumb_first: 'digital/video/ssis00001/ssis00001-1',
      gallery_thumb_last: 'digital/video/ssis00001/ssis00001-10',
    }),
    video('ssis001', 'SSIS-001', '禁欲の果てに 葵つかさ', '2021-02-19', 2, 'mono'),
    video('4ssis001', '4SSIS001', '禁欲の果てに 葵つかさ', '2021-05-24', 2, 'rental'),
    video('ssis00002', 'SSIS-002', '二本目 \\t タブ', '2021-02-19', 2, 'digital', { title_en: 'Second', series_id: 77 }),
    video('1start00323', null, '未来の作品', '2099-01-01', 2, 'digital'),
    video('abc123', 'ABC-123', '一般映画', '2020-01-01', 1, 'mono', { maker_id: 1 }),
    video('book1', null, '写真集', '2020-01-01', 2, 'ebook'),
  ]) +
  copy(
    'derived_video_actress',
    ['content_id', 'actress_id', 'ordinality', 'release_date'],
    [
      row('ssis00001', 1006229, 1, '2021-02-19'),
      row('ssis00001', 1060823, 2, '2021-02-19'),
      row('ssis001', 1006229, 1, '2021-02-19'),
      row('ssis00002', 1006229, 1, '2021-02-19'),
      row('abc123', 999, 1, '2020-01-01'),
    ],
  ) +
  copy(
    'derived_video_category',
    ['content_id', 'category_id', 'release_date'],
    [row('ssis00001', 2001, null), row('ssis001', 8508, null), row('ssis00001', 6533, null), row('ssis00002', 4004, null)],
  ) +
  copy('derived_video_director', ['content_id', 'director_id'], [row('ssis00001', 101625)]) +
  copy('machine_translation', ['id', 'source_ja', 'target_en', 'timestamp'], [row(1, '禁欲の果てに 葵つかさ', 'After abstaining', '2022-11-04')]) +
  copy('source_dmm_trailer', ['content_id', 'url', 'timestamp'], [row('ssis001', 'https://cc3001.dmm.co.jp/litevideo/freepv/s/ssi/ssis001/ssis001_dmb_w.mp4', '2022-11-11')])

const base: SearchRequest = {
  text: '',
  terms: [],
  sort: 'date',
  page: 1,
  perPage: 20,
  filters: { yearFrom: null, yearTo: null, hideChecked: false, hideViewed: false, upcoming: false },
}

describe('덤프 가져오기와 검색', () => {
  let q: CatalogQueries
  let db: DatabaseSync

  beforeAll(async () => {
    const phases: string[] = []
    const { target, summary } = await importFixture(DUMP, { prefix: 'cat-', onProgress: (p) => phases.push(p.phase) })
    expect(summary.works).toBe(3) // SSIS-001(세 판), SSIS-002, START-323
    expect(phases).toContain('index')
    expect(fs.existsSync(`${target}.staging`)).toBe(false)
    db = new DatabaseSync(target, { readOnly: true })
    q = new CatalogQueries(db)
  })

  afterAll(() => {
    db.close()
    cleanTmp()
  })

  it('파일 이름에 날짜가 없으면 덤프 안의 기록 시각으로 날짜를 정한다', async () => {
    const { target } = await importFixture(DUMP, { prefix: 'cat2-', name: 'dump.sql.gz', target: 'c.db', dumpDate: null })
    const d = new DatabaseSync(target, { readOnly: true })
    expect(d.prepare("SELECT value FROM meta WHERE key = 'dump_date'").get()).toEqual({ value: '2022-11-11' })
    d.close()
  })

  it('COPY 값과 이미지 경로를 푼다', () => {
    expect(copyValue('\\N')).toBeNull()
    expect(copyValue('a\\tb\\\\c')).toBe('a\tb\\c')
    expect(picUrl('digital/video/x/xpl')).toBe('https://pics.dmm.co.jp/digital/video/x/xpl.jpg')
    expect(JSON.parse(galleryOf('digital/video/x/xjp-1', 'digital/video/x/xjp-3', null, null)!)).toEqual({ n: 3, f: 'https://pics.dmm.co.jp/digital/video/x/xjp-{n}.jpg', t: null })
  })

  it('같은 품번의 판을 합치고 일반 영화·전자책은 뺀다', () => {
    const r = q.search({ ...base, text: 'SSIS-001' }).value
    expect(r.items).toHaveLength(1)
    const d = q.detail(r.items[0].id!)!.value
    expect(d.cid).toBe('ssis00001')
    expect(d.services).toEqual(['digital', 'mono', 'rental'])
    expect(d.date).toBe('2021-02-19')
    expect(d.cover).toBe('https://pics.dmm.co.jp/digital/video/ssis00001/ssis00001pl.jpg')
    expect(d.gallery).toHaveLength(10)
    expect(d.trailer).toContain('ssis001_dmb_w.mp4')
    expect(d.titleEn).toBe('After abstaining')
    expect(d.titleEnMachine).toBe(true)
    // 巨乳 두 번호가 하나로
    expect(d.genres.filter((g) => g.name === '巨乳')).toHaveLength(1)
    expect(d.genres.find((g) => g.name === 'ハイビジョン')?.hidden).toBe(true)
    expect(d.directors[0].name).toBe('苺原')
    expect(q.search({ ...base, text: 'ABC-123' }).value.items[0].id).toBeNull()
    expect(db.prepare('SELECT COUNT(*) n FROM actress WHERE id = 999').get()).toEqual({ n: 0 })
  })

  it('배우를 한글로 찾고 그 배우 작품을 보여준다', () => {
    const s = q.suggest('아오이 츠카사')
    expect(s.items[s.best]).toMatchObject({ kind: 'actress', id: 1006229, label: '葵つかさ', count: 2 })
    const r = q.search({ ...base, terms: [{ kind: 'actress', id: 1006229, name: '葵つかさ' }] }).value
    expect(r.items.map((i) => i.code).sort()).toEqual(['SSIS-001', 'SSIS-002'])
    expect(r.header?.image).toBe('https://pics.dmm.co.jp/mono/actjpgs/aoi_tukasa.jpg')
    // 활동 기간은 발매된 작품만 (2099년 발매 예정인 START-323은 뺀다)
    expect(r.header?.years).toEqual([2021, 2021])
    expect(q.entity('maker', 3152)?.years).toEqual([2021, 2021])
    expect(q.entity('genre', 4004)?.years).toEqual([2021, 2021])
    const without = q.search({ ...base, terms: [{ kind: 'actress', id: 1060823, name: 'x', exclude: true }] }).value
    expect(without.items.map((i) => i.code)).toEqual(['SSIS-002'])
  })

  it('장르는 한국어로도 찾는다', () => {
    const s = q.suggest('거유')
    expect(s.items[s.best]).toMatchObject({ kind: 'genre', label: '巨乳' })
    expect(q.suggest('치한').items.some((i) => i.kind === 'genre' && i.label === 'Groping')).toBe(true)
  })

  it('발매 예정·연도·제목·품번 순서', () => {
    expect(q.search(base).value.total).toBe(2)
    expect(q.search({ ...base, filters: { ...base.filters, upcoming: true } }).value.total).toBe(3)
    expect(q.search({ ...base, filters: { ...base.filters, yearFrom: 2022 } }).value.total).toBe(0)
    expect(q.search({ ...base, text: '禁欲の' }).value.items[0].code).toBe('SSIS-001')
    expect(q.search({ ...base, text: '二本' }).value.items[0].code).toBe('SSIS-002')
    expect(q.search({ ...base, text: 'SSIS', sort: 'code' }).value.items.map((i) => i.code)).toEqual(['SSIS-001', 'SSIS-002'])
    expect(q.search({ ...base, text: 'SSIS-001~003' }).value).toMatchObject({ mode: 'range', total: 3, missing: 1 })
    expect(q.search(base, ['SSIS-001']).value.items.map((i) => i.code)).toEqual(['SSIS-002'])
    // 제외 칩(늘 빼는 장르)만 있으면 품번·범위는 그대로 품번으로 찾고, 계열은 제외 칩을 쓴다
    const groping = [{ kind: 'genre' as const, id: 4004, name: 'Groping', exclude: true }]
    expect(q.search({ ...base, text: 'SSIS-002', terms: groping }).value).toMatchObject({ mode: 'codes', total: 1 })
    expect(q.search({ ...base, text: 'SSIS-001~003', terms: groping }).value).toMatchObject({ mode: 'range', total: 3 })
    expect(q.search({ ...base, text: 'SSIS', terms: groping }).value.items.map((i) => i.code)).toEqual(['SSIS-001'])
  })

  it('내 영상: 가진 작품만·없는 작품만, 머리말의 보유 수', () => {
    const aoi = [{ kind: 'actress' as const, id: 1006229, name: '葵つかさ' }]
    expect(q.search({ ...base, terms: aoi }).value.header).toMatchObject({ works: 2, owned: 0 })
    // 작품 데이터 밖 품번(FC2 등)도 함께 온다
    q.setOwned(['SSIS-002', 'FC2-PPV-1234567'])
    const have = { ...base, filters: { ...base.filters, owned: 'have' as const } }
    const lack = { ...base, filters: { ...base.filters, owned: 'lack' as const } }
    expect(q.search(have).value.items.map((i) => i.code)).toEqual(['SSIS-002'])
    expect(q.search(lack).value.items.map((i) => i.code)).toEqual(['SSIS-001'])
    const r = q.search({ ...have, terms: aoi }).value
    expect(r.total).toBe(1)
    expect(r.header).toMatchObject({ works: 2, owned: 1 })
    expect(q.search({ ...base, terms: [{ kind: 'maker', id: 3152, name: 'エスワン' }] }).value.header?.owned).toBe(1)
    expect(q.search({ ...base, terms: [{ kind: 'genre', id: 4004, name: 'Groping' }] }).value.header?.owned).toBe(1)
    // 품번 범위·목록도 따른다
    expect(q.search({ ...have, text: 'SSIS-001~003' }).value).toMatchObject({ total: 1, missing: 0 })
    expect(q.search({ ...lack, text: 'SSIS-001~003' }).value.items.map((i) => i.code)).toEqual(['SSIS-003', 'SSIS-001'])
    expect(q.search({ ...have, text: 'SSIS-001 SSIS-002' }).value.items.map((i) => i.code)).toEqual(['SSIS-002'])
    q.setOwned([])
    expect(q.search(have).value.total).toBe(0)
  })

  it('팔로우: 확인한 뒤로 들어온 작품 (발매 예정 포함, 그때 있던 발매 예정은 빼고)', async () => {
    const AOI = 1006229
    const SAYAKA = 1060823
    // 2021-01-01에 확인했다면 두 작품 다 새 작품 (SSIS-001은 두 배우가 함께 나와 한 번만 센다)
    const old = [
      { id: AOI, seenDate: '2021-01-01', seenCodes: [] },
      { id: SAYAKA, seenDate: '2021-01-01', seenCodes: [] },
    ]
    expect(q.followState(old).map((r) => [r.id, r.name, r.fresh])).toEqual([
      [AOI, '葵つかさ', ['SSIS-002', 'SSIS-001']],
      [SAYAKA, '乙白さやか', ['SSIS-001']],
    ])
    const news = q.followNews(old).value
    expect(news.map((g) => [g.id, g.items.map((i) => i.code)])).toEqual([
      [AOI, ['SSIS-002', 'SSIS-001']],
      [SAYAKA, ['SSIS-001']],
    ])
    // 2021-02-01에 확인: 그때 발매 예정이던 두 작품은 품번으로 기억해서 새 작품이 아니다
    const [seen] = q.followSeen([AOI], '2021-02-01')
    expect(seen).toEqual({ id: AOI, seenDate: '2021-02-01', seenCodes: expect.arrayContaining(['SSIS-001', 'SSIS-002']) })
    expect(q.followState([seen])[0].fresh).toEqual([])
    expect(q.followState([{ id: 424242, seenDate: '2021-01-01', seenCodes: [] }])[0]).toMatchObject({ name: null, fresh: [] })

    // 서비스: 팔로우 → 새 작품 없음, 확인 날짜를 되돌리면 새 작품, 모두 확인
    const dir = tmpDir('follows-')
    const adapter = {
      followState: async (l: FollowSeen[]) => q.followState(l),
      followNews: async (l: FollowSeen[]) => q.followNews(l).value,
      followSeen: async (ids: number[], today: string) => q.followSeen(ids, today),
    }
    const emitted: FollowStatus[] = []
    const file = path.join(dir, 'follows.json')
    const svc = new FollowService(
      file,
      adapter,
      (s) => emitted.push(s),
      () => '2026-10-11',
    )
    await svc.follow(AOI, '아오이 츠카사')
    await svc.follow(SAYAKA, '오토시로 사야카')
    let st = await svc.status()
    expect(st.fresh).toBe(0)
    expect(st.list.map((p) => p.id)).toEqual([SAYAKA, AOI])
    svc.flush()
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    saved.actresses[0].seenDate = '2021-01-01'
    fs.writeFileSync(file, JSON.stringify(saved))
    const again = new FollowService(
      file,
      adapter,
      (s) => emitted.push(s),
      () => '2026-10-11',
    )
    st = await again.status()
    expect(st).toMatchObject({
      fresh: 2,
      list: [
        { id: AOI, fresh: 2, ko: '아오이 츠카사' },
        { id: SAYAKA, fresh: 0 },
      ],
    })
    expect((await again.news()).map((g) => g.id)).toEqual([AOI])
    st = await again.markSeen()
    expect(st.fresh).toBe(0)
    expect(emitted.at(-1)?.fresh).toBe(0)
    await again.unfollow(SAYAKA)
    expect(again.entries().map((e) => e.id)).toEqual([AOI])
    // 저장 타이머를 비운다 (안 그러면 시험 폴더를 지운 뒤 타이머가 follows.json을 다시 만든다)
    again.flush()
  })

  it('숫자만 넣으면 품번 번호에서 찾는다 (번호가 같은 것 먼저)', () => {
    const all = { ...base, filters: { ...base.filters, upcoming: true } }
    const r = q.search({ ...all, text: '2' }).value
    expect(r.items.map((i) => i.code)).toEqual(['SSIS-002', 'START-323'])
    expect(r.label).toBe('품번 번호 2')
    // 배우 조건과 함께
    expect(q.search({ ...all, text: '1', terms: [{ kind: 'actress', id: 1006229, name: '葵つかさ' }] }).value.items.map((i) => i.code)).toEqual(['SSIS-001'])
    // 따옴표는 제목에서만
    expect(q.search({ ...all, text: '"二本"' }).value.items.map((i) => i.code)).toEqual(['SSIS-002'])
    expect(q.search({ ...all, text: '"2"' }).value.total).toBe(0)
    const s = q.suggest('500')
    expect(s.items[s.best]).toMatchObject({ kind: 'code', value: '500' })
    expect(s.items.find((i) => i.kind === 'text')?.value).toBe('"500"')
  })
})

describe('전각 부호가 든 제목·이름', () => {
  let db: DatabaseSync
  let q: CatalogQueries

  beforeAll(() => {
    const dbFile = path.join(tmpDir('cat-wide-'), 'catalog.db')
    const w = new DatabaseSync(dbFile)
    w.exec(CREATE_TABLES)
    const work = w.prepare("INSERT INTO work (id, code, prefix, num, cid, cids, services, title_ja, date) VALUES (?, ?, 'WID', ?, ?, '', '', ?, ?)")
    ;['「もう我慢できない！」人妻、温泉旅館で…おはようございます～！', '【VR】レ○プ願望 Ｓ．Ａ さん', '無関係な作品 レプリカ', '人妻と旅館!'].forEach((title, i) =>
      work.run(i + 1, `WID-00${i + 1}`, i + 1, `wid0000${i + 1}`, title, `2024-0${i + 1}-01`),
    )
    w.prepare("INSERT INTO maker (id, ja, works) VALUES (1, 'ＳＯＤ（仮）！', 3)").run()
    w.prepare("INSERT INTO series (id, ja, works) VALUES (1, '夏だ！　海だ～', 2)").run()
    w.prepare("INSERT INTO genre (id, ja, works) VALUES (1, 'ハイビジョン（４Ｋ）', 1)").run()
    w.prepare("INSERT INTO actress (id, kanji, works) VALUES (1, '葵（あおい）', 1)").run()
    for (const [, sql] of CREATE_INDEXES) w.exec(sql)
    for (const sql of CREATE_FTS) w.exec(sql)
    w.close()
    db = openCatalogDb(dbFile).db
    q = new CatalogQueries(db)
  })

  afterAll(() => {
    db.close()
    cleanTmp()
  })

  const find = (text: string) => q.search({ ...base, text, sort: 'date-asc' }).value.items.map((i) => i.code)

  it('원제를 그대로 붙여 넣으면 그 작품이 나온다 (따옴표로 감싸도, 반각으로 쳐도)', () => {
    const title = '「もう我慢できない！」人妻、温泉旅館で…おはようございます～！'
    expect(find(title)).toEqual(['WID-001'])
    expect(find(`"${title}"`)).toEqual(['WID-001'])
    expect(find('「もう我慢できない!」人妻、温泉旅館で...おはようございます~!')).toEqual(['WID-001'])
    expect(q.suggest(title).items.at(-1)).toMatchObject({ kind: 'text' })
  })

  it('그림 글자(○)는 낱말을 나누지 않는다. 짧은 조각은 부호 자리만 비워 찾는다', () => {
    expect(find('レ○プ')).toEqual(['WID-002'])
    expect(find('人妻、温泉旅館')).toEqual(['WID-001'])
    // 둘 다 두 글자라 순서까지 맞는 것만 (人妻と旅館은 부호가 아니라 글자가 끼었지만 자리 하나라 맞는다)
    expect(find('人妻!旅館')).toEqual(['WID-004'])
  })

  it('부호만 치면 그 부호가 든 제목만 (전체 작품이 나오지 않는다)', () => {
    expect(find('!')).toEqual(['WID-004'])
    expect(find('"!!!"')).toEqual([])
  })

  it('자동완성: 전각 부호·글자가 든 제작사·시리즈·장르·배우', () => {
    const kinds = (text: string) => q.suggest(text).items.filter((i) => i.kind !== 'text')
    expect(kinds('夏だ! 海だ~')).toMatchObject([{ kind: 'series', id: 1 }])
    expect(kinds('夏だ！　海だ～')).toMatchObject([{ kind: 'series', id: 1 }])
    expect(q.suggest('夏だ! 海だ~').best).toBe(0)
    expect(kinds('ＳＯＤ（仮）')).toMatchObject([{ kind: 'maker', id: 1 }])
    expect(kinds('ハイビジョン(4K)')).toMatchObject([{ kind: 'genre', id: 1 }])
    expect(kinds('葵(あおい)')).toMatchObject([{ kind: 'actress', id: 1 }])
  })
})

describe('한글 이름과 번역 제목', () => {
  let target: string
  let q: CatalogQueries
  let db: DatabaseSync
  let store: TitleStore

  beforeAll(async () => {
    const imported = await importFixture(DUMP, { prefix: 'ko-' })
    target = imported.target
    store = new TitleStore(path.join(imported.dir, 'translate', 'titles.db'))
    const opened = openCatalogDb(target, store.file)
    db = opened.db
    q = new CatalogQueries(db, opened.titles)
  })

  afterAll(() => {
    db.close()
    store.close()
    cleanTmp()
  })

  it('카드·상세·머리말에 한글 이름이 붙는다', () => {
    const r = q.search({ ...base, text: 'SSIS-001' }).value.items[0]
    expect(r.actresses.map((a) => a.ko)).toEqual(['아오이 츠카사', '오토시로 사야카'])
    const d = q.detail(r.id!)!.value
    expect(d.people[0]).toMatchObject({ name: '葵つかさ', ko: '아오이 츠카사' })
    expect(d.directors[0]).toMatchObject({ name: '苺原', ko: '이치고하라' })
    expect(q.entity('actress', 1006229)?.ko).toBe('아오이 츠카사')
    const s = q.suggest('아오이 츠카사')
    expect(s.items[s.best]).toMatchObject({ kind: 'actress', id: 1006229, ko: '아오이 츠카사' })
  })

  it('고친 이름으로도 찾는다', () => {
    expect(q.suggest('사야카 누나').items.some((i) => i.id === 1060823)).toBe(false)
    q.setOverrides({ 'actress:1060823': '사야카 누나' })
    const s = q.suggest('사야카 누나')
    expect(s.items[s.best]).toMatchObject({ kind: 'actress', id: 1060823 })
    // 감독도 한글로
    expect(q.suggest('이치고하라').items.some((i) => i.kind === 'director' && i.id === 101625)).toBe(true)
    q.setOverrides({})
  })

  it('번역 제목: 카드 표시, 한글 검색, 원제가 바뀌면 쓰지 않음, 화면 요청의 번역할 것', () => {
    store.put({ code: 'SSIS-001', h: titleHash('禁欲の果てに 葵つかさ'), ko: '금욕 끝에 아오이 츠카사', how: 1 })
    // 원제가 바뀐(해시가 다른) 예전 번역
    store.put({ code: 'SSIS-002', h: 123, ko: '예전 두 번째', how: 1 })
    store.flush()
    expect(q.byCodes(['SSIS-001', 'SSIS-002']).value.map((s) => s.titleKo)).toEqual(['금욕 끝에 아오이 츠카사', null])
    expect(q.search({ ...base, text: '금욕' }).value.items.map((i) => i.code)).toEqual(['SSIS-001'])
    expect(q.search({ ...base, text: '"아오이"' }).value.items.map((i) => i.code)).toEqual(['SSIS-001'])
    expect(q.search({ ...base, text: '없는말' }).value.total).toBe(0)
    // 화면이 요청한 순서대로, 이미 번역한 것은 바로 돌려주고 원제가 바뀐 것은 다시 번역한다
    const src = q.titleSources(['START-323', 'SSIS-002', 'SSIS-001'])
    expect(src.done).toEqual([{ code: 'SSIS-001', ko: '금욕 끝에 아오이 츠카사' }])
    expect(src.todo.map((t) => t.code)).toEqual(['START-323', 'SSIS-002'])
    expect(src.todo[1].names).toEqual([{ ja: '葵つかさ', ko: '아오이 츠카사' }])
  })

  it('시리즈 이름: "series:번호"로 요청한 순서대로, 번역하면 상세·머리말에 붙는다', () => {
    const src = q.titleSources(['series:77', 'START-323', 'series:999'])
    expect(src.todo.map((t) => [t.code, t.title])).toEqual([
      ['series:77', '夏のシリーズ'],
      ['START-323', '未来の作品'],
    ])
    store.put({ code: 'series:77', h: titleHash('夏のシリーズ'), ko: '여름 시리즈', how: 1 })
    store.flush()
    expect(q.titleSources(['series:77']).done).toEqual([{ code: 'series:77', ko: '여름 시리즈' }])
    // 다시 번역할 때는 번역했어도 번역할 것으로
    expect(q.titleSources(['series:77'], true).todo.map((t) => t.code)).toEqual(['series:77'])
    const id = q.search({ ...base, text: 'SSIS-002' }).value.items[0].id!
    expect(q.detail(id)!.value.series).toMatchObject({ id: 77, name: '夏のシリーズ', sub: 'Summer Series', ko: '여름 시리즈' })
    expect(q.entity('series', 77)?.ko).toBe('여름 시리즈')
    // 시리즈 번역은 한국어 제목 검색에 섞이지 않는다
    expect(q.search({ ...base, text: '여름' }).value.total).toBe(0)
  })
})

describe('가리기 (패키지·세트, 단체작·총집편, 이미지 비디오)', () => {
  const many = Array.from({ length: 10 }, (_, i) => i + 2)
  const baseT = '同窓会で再会した元カノと朝まで何度も'
  const bestT = 'ベスト総集編 人妻ナンパ二十人まるごと収録'
  const HIDE_DUMP =
    copy(
      'derived_actress',
      ['id', 'name_romaji', 'image_url', 'name_kanji', 'name_kana'],
      [row(1, 'Aoi', null, '葵', 'あおい'), ...many.map((id) => row(id, `Extra ${id}`, null, `女優${id}`, `じょゆう${id}`))],
    ) +
    copy('derived_label', ['id', 'name_en', 'name_ja'], [row(3474, 'S1 NO.1 STYLE', null)]) +
    // 같은 이름의 장르 번호가 둘이면 가져올 때 가장 작은 번호(6003)로 묶인다. 가리기는 번호가 아니라 이름으로 찾는다
    copy(
      'derived_category',
      ['id', 'name_en', 'name_ja'],
      [
        row(2001, 'Big Tits', '巨乳'),
        row(7267, 'Set Items', 'セット商品'),
        row(6013, 'Compilation', 'ベスト・総集編'),
        row(6003, 'Compilation', 'ベスト・総集編'),
        row(6014, 'Idol Video', 'イメージビデオ'),
        row(1054, 'Idol & Celebrity', 'アイドル・芸能人'),
      ],
    ) +
    copy('derived_video', VIDEO_COLS, [
      video('norm00001', 'NORM-001', '普通の作品', '2026-09-01', 2, 'digital'),
      video('setg00001', 'SETG-001', 'セットの作品', '2026-09-02', 2, 'digital'),
      video('disc00001', 'DISC-001', '熟女 8時間 6枚組', '2026-09-03', 2, 'digital', { runtime_mins: 480 }),
      video('disc00002', 'DISC-002', '短い作品（2枚組）', '2026-09-04', 2, 'digital', { runtime_mins: 110 }),
      video('best00001', 'BEST-001', 'ベスト', '2026-09-05', 2, 'digital'),
      video('many00001', 'MANY-001', '大乱交', '2026-09-06', 2, 'digital'),
      video('imgv00001', 'IMGV-001', 'イメージ', '2026-09-07', 2, 'digital'),
      video('idol00001', 'IDOL-001', 'アイドル', '2026-09-08', 2, 'digital'),
      // 한정판만 세트 장르 (대표는 보이고 판은 숨는다)
      video('abcd00100', 'ABCD-100', baseT, '2026-09-09', 2, 'digital'),
      video('d1abcd100', null, `【FANZA限定】${baseT} パンティとチェキセット`, '2026-09-10', 2, 'mono'),
      // 대표가 총집편 (판에는 장르가 없어도 대표를 가리면 판도 가린다)
      video('efgh00200', 'EFGH-200', bestT, '2026-09-11', 2, 'digital'),
      video('tkefgh200', null, `【FANZA限定】${bestT} チェキ付き`, '2026-09-12', 2, 'mono'),
    ]) +
    copy(
      'derived_video_actress',
      ['content_id', 'actress_id', 'ordinality', 'release_date'],
      [
        ...['norm00001', 'setg00001', 'disc00001', 'disc00002', 'best00001', 'many00001', 'imgv00001', 'idol00001', 'abcd00100', 'd1abcd100', 'efgh00200', 'tkefgh200'].map((cid) =>
          row(cid, 1, 1, null),
        ),
        ...many.map((id) => row('many00001', id, id, null)),
      ],
    ) +
    copy(
      'derived_video_category',
      ['content_id', 'category_id', 'release_date'],
      [
        row('norm00001', 2001, null),
        row('setg00001', 7267, null),
        row('best00001', 6003, null),
        row('imgv00001', 6014, null),
        row('idol00001', 1054, null),
        row('d1abcd100', 7267, null),
        row('efgh00200', 6013, null),
      ],
    )
  const SHOWN = ['ABCD-100', 'DISC-002', 'IDOL-001', 'NORM-001']
  const HIDDEN = ['BEST-001', 'DISC-001', 'EFGH-200', 'IMGV-001', 'MANY-001', 'SETG-001']
  const codes = (r: { items: { code: string }[] }) => r.items.map((i) => i.code).sort()
  const aoi = [{ kind: 'actress' as const, id: 1, name: '葵' }]
  let db: DatabaseSync
  let q: CatalogQueries

  beforeAll(async () => {
    const target = (await importFixture(HIDE_DUMP, { prefix: 'hide-' })).target
    db = openCatalogDb(target).db
    q = new CatalogQueries(db)
    expect(q.openEditions()).toBeNull()
    q.setHide(DEFAULT_HIDE)
    // 표를 다 만들기 전에는 가리지 않는다
    expect(q.search(base).value.total).toBe(10)
    const step = q.openHide()
    while (!step());
  })

  afterAll(() => {
    db.close()
    cleanTmp()
  })

  it('검색에서 가리고 가린 수를 알린다 (많은 검색·좁은 검색·짧은 낱말 모두 같은 수)', () => {
    const all = q.search(base).value
    expect(codes(all)).toEqual(SHOWN)
    expect(all).toMatchObject({ total: 4, hidden: 6 })
    const actress = q.search({ ...base, terms: aoi }).value
    expect(codes(actress)).toEqual(SHOWN)
    expect(actress).toMatchObject({ total: 4, hidden: 6 })
    // 머리말의 작품 수는 가리기와 상관없이 모든 작품 (판은 한 편)
    expect(actress.header?.works).toBe(10)
    // 두 글자 낱말은 표를 다 훑는 길
    const short = q.search({ ...base, text: '作品' }).value
    expect(codes(short)).toEqual(['DISC-002', 'NORM-001'])
    expect(short.hidden).toBe(1)
    // 쪽을 나눠도 개수가 맞는다
    expect([1, 2].map((page) => q.search({ ...base, perPage: 3, page }).value.items.length)).toEqual([3, 1])
  })

  it('가린 것 보기를 켜면 모두 보이고, 대표를 가렸으면 판도 숨는다', () => {
    const shown = q.search({ ...base, filters: { ...base.filters, showHidden: true } }).value
    expect(codes(shown)).toEqual([...SHOWN, ...HIDDEN].sort())
    expect(shown.total).toBe(10)
    expect(shown.hidden).toBeUndefined()
    // 다른 판을 따로 보면 세트 장르인 한정판은 가리고, 총집편 대표의 판은 장르가 없어 보인다
    expect(codes(q.search({ ...base, filters: { ...base.filters, allEditions: true } }).value)).toEqual([...SHOWN, 'TKEFGH-200'].sort())
  })

  it('품번을 직접 친 검색(품번·목록·계열·품번 번호)은 그대로 보인다', () => {
    expect(codes(q.search({ ...base, text: 'SETG-001' }).value)).toEqual(['SETG-001'])
    expect(codes(q.search({ ...base, text: 'SETG-001 BEST-001' }).value)).toEqual(['BEST-001', 'SETG-001'])
    expect(codes(q.search({ ...base, text: 'IMGV' }).value)).toEqual(['IMGV-001'])
    expect(q.search({ ...base, text: '1' }).value.items.map((i) => i.code)).toContain('MANY-001')
  })

  it('설정: 종류를 끄거나 출연 수를 바꾸면 그만큼 보인다', () => {
    q.setHide({ ...DEFAULT_HIDE, groupCast: 12 })
    expect(codes(q.search(base).value)).toEqual([...SHOWN, 'MANY-001'].sort())
    q.setHide({ ...DEFAULT_HIDE, set: false, image: false })
    expect(codes(q.search(base).value)).toEqual([...SHOWN, 'DISC-001', 'IMGV-001', 'SETG-001'].sort())
    q.setHide({ ...DEFAULT_HIDE, set: false, group: false, image: false })
    expect(q.search(base).value).toMatchObject({ total: 10 })
    q.setHide(null)
    expect(q.search(base).value.total).toBe(10)
    q.setHide(DEFAULT_HIDE)
  })

  it('팔로우 소식·추천·비슷한 작품에서도 가린다 (비슷한 작품은 보는 작품과 같은 종류는 남긴다)', () => {
    const seen = [{ id: 1, seenDate: '2026-08-01', seenCodes: [] }]
    expect([...q.followState(seen)[0].fresh].sort()).toEqual(SHOWN)
    expect(codes(q.followNews(seen).value[0])).toEqual(SHOWN)
    // 시리즈·감독·레이블 팔로우도 같다 (가짜 덤프의 작품은 모두 레이블 3474)
    const label = [{ kind: 'label' as const, id: 3474, seenDate: '2026-08-01', seenCodes: [] }]
    expect([...q.followState(label)[0].fresh].sort()).toEqual(SHOWN)
    expect(codes(q.followNews(label).value[0])).toEqual(SHOWN)
    // 팔로우한 배우의 제목 미리 번역도 가린 작품은 건너뛴다 (가리기를 끄면 다시 들어온다)
    expect(q.followActressCodes([1]).sort()).toEqual(SHOWN)
    q.setHide(null)
    expect(q.followActressCodes([1]).sort()).toEqual([...SHOWN, ...HIDDEN].sort())
    q.setHide(DEFAULT_HIDE)
    const picks = q.taste({
      seeds: [{ code: 'NORM-001', weight: 3 }],
      exclude: [],
      muted: [],
      since: '2026-08-01',
      upcoming: true,
      counts: { rated: 0, played: 0, favorites: 0 },
      scoreAll: true,
    })
    const picked = picks.value.picks.map((p) => p.work.code)
    expect(picked.length).toBeGreaterThan(0)
    expect(picked.filter((c) => HIDDEN.includes(c))).toEqual([])
    const id = (code: string) => q.idsByCodes([code]).get(code)!
    const fromNormal = q.similar(id('NORM-001')).value.map((s) => s.work.code)
    expect(fromNormal.filter((c) => HIDDEN.includes(c))).toEqual([])
    // 총집편을 보는 중이면 다른 총집편·단체작은 보이고, 세트·이미지 비디오는 가린다
    const fromBest = q.similar(id('BEST-001')).value.map((s) => s.work.code)
    expect(fromBest).toEqual(expect.arrayContaining(['EFGH-200', 'MANY-001']))
    expect(fromBest.filter((c) => ['SETG-001', 'IMGV-001', 'DISC-001'].includes(c))).toEqual([])
    // 비슷한 작품 › 발매일순도 같은 가리기 (보는 작품은 늘 넣는다)
    const dated = (code: string) => q.similarDated(id(code), 'actress', 'new').value.items.map((w) => w.code)
    expect(dated('NORM-001').sort()).toEqual(SHOWN)
    expect(dated('BEST-001')).toEqual(expect.arrayContaining(['BEST-001', 'EFGH-200', 'MANY-001']))
    expect(dated('BEST-001').filter((c) => ['SETG-001', 'IMGV-001', 'DISC-001'].includes(c))).toEqual([])
  })
})

describe('같은 작품의 다른 판', () => {
  // 실제 덤프 모양: 원래 품번(배포판) + FANZA 한정판(dvd_id 없음, 계열 앞 D1~D3·TK, 번호 뒤 D)
  const ymdd = 'シロウト観察モニタリング 世界の波多野が神ファンサ！夢の生ハメ中出し大感謝祭'
  const mxgs = '性生活に満足できない若妻が同窓会で裏切り行為 カラダが満たされ本能全開 巴ひかり'
  const snos = '同窓会から始まった裏切りNTR 最低クズ元彼の絶倫ピストンに10年ぶりに滅茶苦茶狂わされ'
  const EDITION_DUMP =
    copy(
      'derived_actress',
      ['id', 'name_romaji', 'image_url', 'name_kanji', 'name_kana'],
      [row(1, 'Yui Hatano', null, '波多野結衣', 'はたのゆい'), row(2, 'Hikari Tomoe', null, '巴ひかり', 'ともえひかり'), row(3, 'Liz', null, 'リズ', 'りず')],
    ) +
    copy('derived_video', VIDEO_COLS, [
      video('ymdd00509', 'YMDD-509', ymdd, '2026-10-03', 2, 'digital'),
      video('d1ymdd509', null, `【FANZA限定】${ymdd} パンティと生写真セット`, '2026-10-07', 2, 'mono'),
      video('d2ymdd509', null, `【FANZA限定】${ymdd} タオルと生写真セット`, '2026-10-07', 2, 'mono'),
      video('d3ymdd509', null, `【FANZA限定】${ymdd} チェキセット`, '2026-10-07', 2, 'mono'),
      video('h_068mxgs1450', 'MXGS-1450', mxgs, '2026-10-04', 2, 'mono'),
      video('h_068mxgs1450d', 'MXGS-1450D', `【FANZA限定】${mxgs} パンティとチェキ付き`, '2026-10-04', 2, 'mono'),
      video('snos00392', 'SNOS-392', snos, '2026-10-02', 2, 'digital'),
      video('tksnos392', null, `【FANZA限定】${snos} チェキ付き`, '2026-10-05', 2, 'mono'),
      // 표시를 뗀 품번이 있어도 제목이 다르면 다른 작품
      video('dw00001', 'DW-001', '和式公衆便所', '2007-12-18', 2, 'digital'),
      video('1872s4dw001', '2S4DW001', 'あなたは集団痴女に耐えられるか！？手コキと顔騎と尻コキと騎乗位', '2010-04-15', 2, 'mono'),
    ]) +
    copy(
      'derived_video_actress',
      ['content_id', 'actress_id', 'ordinality', 'release_date'],
      [
        row('ymdd00509', 1, 1, null),
        row('d1ymdd509', 1, 1, null),
        row('d2ymdd509', 1, 1, null),
        row('d3ymdd509', 1, 1, null),
        // 한정판에만 붙은 배우
        row('d3ymdd509', 3, 2, null),
        row('h_068mxgs1450', 2, 1, null),
        row('h_068mxgs1450d', 2, 1, null),
      ],
    )
  const req: SearchRequest = { ...base, filters: { ...base.filters, upcoming: true } }
  const codes = (r: { items: { code: string }[] }) => r.items.map((i) => i.code).sort()
  let target: string
  let db: DatabaseSync
  let q: CatalogQueries

  beforeAll(async () => {
    target = (await importFixture(EDITION_DUMP, { prefix: 'ed-' })).target
    db = openCatalogDb(target).db
    q = new CatalogQueries(db)
    expect(q.openEditions()).toBeNull() // 가져올 때 만든 표를 읽는다
  })

  afterAll(() => {
    db.close()
    cleanTmp()
  })

  it('가져올 때 다른 판을 원래 품번에 잇는다 (제목이 다르면 잇지 않는다)', () => {
    const pairs = db
      .prepare('SELECT e.code edition, b.code base FROM work_edition x JOIN work e ON e.id = x.work_id JOIN work b ON b.id = x.base_id ORDER BY 1')
      .all()
      .map((r) => `${String(r.edition)}→${String(r.base)}`)
    expect(pairs).toEqual(['D1YMDD-509→YMDD-509', 'D2YMDD-509→YMDD-509', 'D3YMDD-509→YMDD-509', 'MXGS-1450D→MXGS-1450', 'TKSNOS-392→SNOS-392'])
  })

  it('검색은 작품마다 한 장, 개수·쪽도 그에 맞고, 끄면 모든 판을 보인다', () => {
    const grouped = q.search(req).value
    expect(codes(grouped)).toEqual(['DW-001', 'MXGS-1450', 'S4DW-001', 'SNOS-392', 'YMDD-509'])
    expect(grouped.total).toBe(5)
    expect(grouped.items.find((i) => i.code === 'YMDD-509')?.editions).toBe(3)
    expect(grouped.items.find((i) => i.code === 'DW-001')?.editions).toBeUndefined()
    const pages = [1, 2, 3].map((page) => q.search({ ...req, perPage: 2, page }).value)
    expect(pages.map((p) => p.items.length)).toEqual([2, 2, 1])
    expect(pages.every((p) => p.total === 5)).toBe(true)
    const all = q.search({ ...req, filters: { ...req.filters, allEditions: true } }).value
    expect(all.total).toBe(10)
    // 걸리는 작품이 많은 검색(개수를 따로 세어 빼는 쪽)도 같은 수
    const actress = q.search({ ...req, terms: [{ kind: 'actress', id: 1, name: '波多野結衣' }] }).value
    expect(codes(actress)).toEqual(['YMDD-509'])
    expect(actress.total).toBe(1)
  })

  it('품번을 직접 찾거나 붙여 넣으면 그 판이 그대로 나온다', () => {
    expect(codes(q.search({ ...req, text: 'D2YMDD-509' }).value)).toEqual(['D2YMDD-509'])
    expect(codes(q.search({ ...req, text: 'd2ymdd509' }).value)).toEqual(['D2YMDD-509'])
    expect(codes(q.search({ ...req, text: 'MXGS-1450 MXGS-1450D' }).value)).toEqual(['MXGS-1450', 'MXGS-1450D'])
    // 계열로 찾으면 그 계열의 판이 나온다
    expect(codes(q.search({ ...req, text: 'TKSNOS' }).value)).toEqual(['TKSNOS-392'])
  })

  it('원래 품번이 검색 조건에 안 맞으면 판을 보인다 (판에만 있는 배우·제목 낱말)', () => {
    expect(codes(q.search({ ...req, terms: [{ kind: 'actress', id: 3, name: 'リズ' }] }).value)).toEqual(['D3YMDD-509'])
    expect(codes(q.search({ ...req, text: 'チェキセット' }).value)).toEqual(['D3YMDD-509'])
    // 둘 다 맞으면 원래 품번만
    expect(codes(q.search({ ...req, text: '大感謝祭' }).value)).toEqual(['YMDD-509'])
  })

  it('원래 품번을 숨기거나(확인한 작품) 가지고 있으면(없는 작품만) 그 판도 숨는다', () => {
    expect(codes(q.search(req, ['YMDD-509']).value)).toEqual(['DW-001', 'MXGS-1450', 'S4DW-001', 'SNOS-392'])
    q.setOwned(['SNOS-392'])
    expect(codes(q.search({ ...req, filters: { ...req.filters, owned: 'lack' } }).value)).toEqual(['DW-001', 'MXGS-1450', 'S4DW-001', 'YMDD-509'])
    expect(codes(q.search({ ...req, filters: { ...req.filters, owned: 'have' } }).value)).toEqual(['SNOS-392'])
    q.setOwned([])
  })

  it('머리말의 작품 수·보유 수도 검색처럼 판을 한 편으로 센다', () => {
    const hatano = { kind: 'actress' as const, id: 1, name: '波多野結衣' }
    const r = q.search({ ...req, terms: [hatano] }).value
    expect(r.header).toMatchObject({ works: 1, owned: 0 })
    expect(r.header?.works).toBe(r.total)
    // 판에만 나오는 배우는 그 판을 센다
    expect(q.entity('actress', 3)?.works).toBe(1)
    expect(q.entity('actress', 2)?.works).toBe(1)
    // 판과 대표를 둘 다 가졌으면 한 편, 판만 가졌으면 그 판 한 편 ("가진 작품만" 검색과 같다)
    q.setOwned(['YMDD-509', 'D1YMDD-509'])
    const have = q.search({ ...req, terms: [hatano], filters: { ...req.filters, owned: 'have' } }).value
    expect(have.header?.owned).toBe(1)
    expect(have.total).toBe(1)
    q.setOwned(['D1YMDD-509', 'D2YMDD-509'])
    const editionsOnly = q.search({ ...req, terms: [hatano], filters: { ...req.filters, owned: 'have' } }).value
    expect(editionsOnly.header?.owned).toBe(2)
    expect(editionsOnly.total).toBe(2)
    q.setOwned([])
  })

  it('팔로우의 새 작품은 같은 작품의 판을 따로 세지 않는다', () => {
    // 대표와 한정판이 모두 새로 들어옴 → 대표 한 편
    expect(q.followState([{ id: 1, seenDate: '2026-10-01', seenCodes: [] }])[0].fresh).toEqual(['YMDD-509'])
    expect(q.followNews([{ id: 1, seenDate: '2026-10-01', seenCodes: [] }]).value[0].items.map((i) => i.code)).toEqual(['YMDD-509'])
    // 대표는 이미 확인했고 한정판만 나중에 나옴 → 새 작품이 아니다
    expect(q.followState([{ id: 1, seenDate: '2026-10-05', seenCodes: [] }])[0].fresh).toEqual([])
    // 판에만 나오는 배우는 그 판이 새 작품
    expect(q.followState([{ id: 3, seenDate: '2026-10-01', seenCodes: [] }])[0].fresh).toEqual(['D3YMDD-509'])
  })

  it('뷰어의 "다른 판": 원래 품번 먼저, 자기는 빼고', () => {
    const id = (code: string) => q.idsByCodes([code]).get(code)!
    expect(q.detail(id('D1YMDD-509'))!.value.editionList.map((e) => e.code)).toEqual(['YMDD-509', 'D2YMDD-509', 'D3YMDD-509'])
    expect(q.detail(id('YMDD-509'))!.value.editionList.map((e) => e.code)).toEqual(['D1YMDD-509', 'D2YMDD-509', 'D3YMDD-509'])
    expect(q.detail(id('DW-001'))!.value.editionList).toEqual([])
  })

  it('표가 없는 예전 데이터는 열 때 찾아서 같은 결과를 낸다', () => {
    const old = `${target}.old.db`
    fs.copyFileSync(target, old)
    const w = new DatabaseSync(old)
    w.exec('DROP TABLE work_edition')
    w.close()
    const o = openCatalogDb(old).db
    const oq = new CatalogQueries(o)
    const step = oq.openEditions()!
    expect(oq.search(req).value.total).toBe(10) // 다 찾기 전에는 묶지 않는다
    while (!step());
    expect(codes(oq.search(req).value)).toEqual(['DW-001', 'MXGS-1450', 'S4DW-001', 'SNOS-392', 'YMDD-509'])
    expect(oq.detail(oq.idsByCodes(['TKSNOS-392']).get('TKSNOS-392')!)!.value.editionList.map((e) => e.code)).toEqual(['SNOS-392'])
    o.close()
  })
})
