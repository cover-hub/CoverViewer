// 옛 CID 품번 별칭: 읽기 전용 DB의 검색·요약·내 영상 연결과 정상 행 우선 규칙.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { titleHash } from '@shared/titleKo'
import type { SearchRequest } from '@shared/types'
import { CatalogQueries, openCatalogDb } from '../../src/main/catalog/queries'
import { CREATE_FTS, CREATE_INDEXES, CREATE_TABLES } from '../../src/main/catalog/schema'
import { CatalogReader } from '../../src/main/videos/catalogReader'
import { matchFile } from '../../src/main/videos/scan'
import { cleanTmp, tmpDir } from './tmp'

const req: SearchRequest = {
  text: '',
  terms: [],
  sort: 'date',
  page: 1,
  perPage: 20,
  filters: { yearFrom: null, yearTo: null, hideChecked: false, hideViewed: false, upcoming: false },
}

describe('옛 표기 품번의 메모리 별칭', () => {
  const dir = tmpDir('code-alias-')
  const file = path.join(dir, 'catalog.db')
  const titlesFile = path.join(dir, 'titles.db')
  let db: DatabaseSync
  let q: CatalogQueries
  let reader: CatalogReader
  let original: Buffer

  beforeAll(() => {
    const write = new DatabaseSync(file)
    write.exec(CREATE_TABLES)
    const insert = write.prepare('INSERT INTO work (id, code, prefix, num, cid, cids, services, title_ja, date, runtime) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    const rows: [number, string, string, number, string][] = [
      [1, 'D7YMDD502', 'DYMDD', 0, 'd7ymdd502'],
      [2, 'H_346REBDB1000TK1', 'HREBDBTK', 0, 'h_346rebdb1000tk1'],
      [3, '1NHDTC144TK2', 'NHDTCTK', 0, '1nhdtc144tk2'],
      [4, 'K9SNOS104', 'KSNOS', 0, 'k9snos104'],
      // 정상 행이 있으면 그 행을 우선하고 옛 행의 표시·직접 조회는 그대로 둔다.
      [5, 'K9SNOS-104', 'K9SNOS', 104, 'k9snos00104'],
      [6, 'D8YMDD502', 'DYMDD', 0, 'd8ymdd502'],
      [7, 'MYSTERY', 'MYSTERY', 0, 'd9ymdd502'],
      [8, 'UNPARSEABLE', 'UNPARSEABLE', 0, 'unparseable'],
      [9, 'D6YMDD502', 'D6YMDD', 7, 'd6ymdd502'],
      // 같은 정상 품번으로 풀리는 옛 행 둘은 임의로 하나를 고르지 않는다.
      [10, '1ANG014TK1', 'ANGTK', 0, '1ang014tk1'],
      [11, '1ANG014TK2', 'ANGTK', 0, '1ang014tk2'],
    ]
    for (const [id, code, prefix, num, cid] of rows) insert.run(id, code, prefix, num, cid, cid, 'digital', `作品 ${id}`, '2024-01-01', 120)
    write.exec("INSERT INTO actress (id, kanji, romaji, works) VALUES (1, 'テスト', 'Test', 1); INSERT INTO work_actress VALUES (1, 1, 0)")
    for (const [, sql] of CREATE_INDEXES) write.exec(sql)
    for (const sql of CREATE_FTS) write.exec(sql)
    write.close()
    original = fs.readFileSync(file)
    const titles = new DatabaseSync(titlesFile)
    titles.exec('CREATE TABLE ko_title (id INTEGER PRIMARY KEY, code TEXT UNIQUE, h TEXT, ko TEXT)')
    const title = titles.prepare('INSERT INTO ko_title (code, h, ko) VALUES (?, ?, ?)')
    title.run('D7YMDD502', titleHash('作品 1'), '옛 번역')
    title.run('REBDB-1000', titleHash('作品 2'), '정상 품번 번역')
    title.run('D8YMDD502', titleHash('作品 6'), '옛 번역')
    title.run('D8YMDD-502', titleHash('作品 6'), null)
    titles.exec("CREATE VIRTUAL TABLE ko_fts USING fts5(ko, content='ko_title', content_rowid='id'); INSERT INTO ko_fts(ko_fts) VALUES ('rebuild')")
    titles.close()
    db = openCatalogDb(file, titlesFile).db
    q = new CatalogQueries(db, true)
    reader = new CatalogReader(file)
  })

  afterAll(() => {
    reader.close()
    db.close()
    expect(fs.readFileSync(file)).toEqual(original)
    cleanTmp()
  })

  it('판 표시·유통 숫자·h_ 접두를 현재 CID 규칙으로 찾는다', () => {
    const result = q.search({ ...req, text: 'D7YMDD-502 REBDB-1000 NHDTC-144' }).value
    expect(result.missing).toBe(0)
    expect(result.items.map(({ id, code }) => [id, code])).toEqual([
      [1, 'D7YMDD-502'],
      [2, 'REBDB-1000'],
      [3, 'NHDTC-144'],
    ])
    expect(q.search({ ...req, text: 'd7ymdd502' }).value.items[0]).toMatchObject({ id: 1, code: 'D7YMDD-502' })
  })

  it('범위의 쪽 나누기·없는 품번 수를 유지한다', () => {
    const result = q.search({ ...req, text: 'D7YMDD-501~503', sort: 'code', page: 2, perPage: 1 }).value
    expect(result).toMatchObject({ total: 3, missing: 2, page: 2 })
    expect(result.items[0]).toMatchObject({ id: 1, code: 'D7YMDD-502' })
  })

  it('정상 행 우선, 옛 품번 직접 조회와 알 수 없는 품번은 보존한다', () => {
    expect(q.idsByCodes(['K9SNOS-104', 'K9SNOS104'])).toEqual(
      new Map([
        ['K9SNOS104', 4],
        ['K9SNOS-104', 5],
      ]),
    )
    expect(q.summaries([4, 5]).value.map((w) => w.code)).toEqual(['K9SNOS104', 'K9SNOS-104'])
    expect(reader.work('K9SNOS-104')?.id).toBe(5)
    expect(reader.work('K9SNOS104')?.id).toBe(4)
    for (const code of ['D9YMDD-502', 'D6YMDD-502', 'ANG-014', 'UNKNOWN-001']) expect(reader.work(code)).toBeNull()
  })

  it('요약·상세·표지·수록 시간·같은 판 조회가 같은 정상 품번을 쓴다', () => {
    expect(q.byCodes(['D7YMDD-502', 'D7YMDD502']).value).toHaveLength(1)
    expect(q.detail(1)?.value.code).toBe('D7YMDD-502')
    expect(q.covers([1])[0][1]).toBe('D7YMDD-502')
    expect(q.runtimes(['D7YMDD-502'])).toEqual([{ code: 'D7YMDD-502', runtime: 120, compilation: false }])
    expect(q.relatedCodes(['D7YMDD-502'])).toEqual({ 'D7YMDD-502': ['D7YMDD-502'] })
  })

  it('번역할 원제를 정상 품번으로 보내고 옛 번역도 읽는다', () => {
    expect(q.summaries([1, 2]).value.map((w) => w.titleKo)).toEqual(['옛 번역', '정상 품번 번역'])
    expect(q.titleSources(['D7YMDD-502', 'REBDB-1000']).done).toEqual([
      { code: 'D7YMDD-502', ko: '옛 번역' },
      { code: 'REBDB-1000', ko: '정상 품번 번역' },
    ])
    expect(q.titleSources(['D7YMDD-502'], true).todo[0]).toMatchObject({ code: 'D7YMDD-502', title: '作品 1' })
    expect(q.titleSources(['NHDTC-144']).todo[0]).toMatchObject({ code: 'NHDTC-144', title: '作品 3' })
    expect(q.titleSources(['H_346REBDB1000TK1', 'D7YMDD-502'], true).todo.map((t) => t.code)).toEqual(['REBDB-1000', 'D7YMDD-502'])
    expect(q.summaries([6]).value[0].titleKo).toBeNull()
    expect(q.titleSources(['D8YMDD-502']).done).toEqual([{ code: 'D8YMDD-502', ko: null }])
  })

  it('정상 품번으로 저장한 번역 제목 검색과 확인한 작품 제외도 옛 행에 적용된다', () => {
    expect(q.search({ ...req, text: '"정상"' }).value.items.map((w) => w.id)).toEqual([2])
    expect(q.search({ ...req }, ['D7YMDD-502']).value.items.some((w) => w.id === 1)).toBe(false)
  })

  it('품번 자동완성에 데이터 없음 대신 작품 제목을 보인다', () => {
    expect(q.suggest('D7YMDD-502').items[0]).toMatchObject({ kind: 'code', value: 'D7YMDD-502', sub: '作品 1' })
  })

  it('내 영상 보유 조건도 별칭의 작품 번호로 찾는다', () => {
    q.setOwned(['D7YMDD-502'])
    expect(q.search({ ...req, filters: { ...req.filters, owned: 'have' } }).value.items.map((w) => w.id)).toEqual([1])
    expect(q.search({ ...req, text: 'D7YMDD-502', filters: { ...req.filters, owned: 'have' } }).value.items[0].id).toBe(1)
    expect(q.search({ ...req, text: 'D7YMDD-502', filters: { ...req.filters, owned: 'lack' } }).value.items).toEqual([])
  })

  it('영상 이름 연결·검수·계열 확인은 같은 별칭을 쓰고 품번 없음 규칙은 유지한다', () => {
    const input = { rel: 'D7YMDD-502.mp4', dir: '', name: 'D7YMDD-502.mp4', rule: null, dvd: false } as const
    const match = (f: typeof input | { rel: string; dir: string; name: string; rule: 'nocode' | null; dvd: boolean }) =>
      matchFile(f, 'root', reader, { assigned: {}, skipDirs: [] }, new Map())
    expect(match(input)).toMatchObject({ kind: 'catalog', code: 'D7YMDD-502', how: 'name' })
    expect(match({ ...input, rel: 'rebdb1000.mp4', name: 'rebdb1000.mp4' })).toMatchObject({ kind: 'none', review: { code: 'REBDB-1000', workId: 2 } })
    expect(match({ ...input, rule: 'nocode' })).toMatchObject({ kind: 'none', code: null, how: 'nocode' })
    expect(reader.hasPrefix('D7YMDD')).toBe(true)
    expect(reader.hasPrefix('UNKNOWN')).toBe(false)
    expect(reader.actresses(1)).toEqual(['Test', 'テスト'])
  })

  it('연결을 다시 열어도 별칭이 다시 만들어지고 원본 표는 읽기 전용이다', () => {
    const next = new CatalogReader(file)
    try {
      expect(next.work('D7YMDD-502')?.id).toBe(1)
    } finally {
      next.close()
    }
    expect(() => db.exec("UPDATE work SET code = 'D7YMDD-502' WHERE id = 1")).toThrow()
    expect(db.prepare('SELECT code, num FROM work WHERE id = 1').get()).toMatchObject({ code: 'D7YMDD502', num: 0 })
  })
})
