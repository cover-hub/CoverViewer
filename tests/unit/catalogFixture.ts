// 취향 추천·비슷한 작품 시험의 공용 준비: 작품 데이터와 같은 표 구조의 작은 가짜 작품 데이터를 만들어 연다
// (taste.test.ts·similar.test.ts). 같은 배우·시리즈의 작품, 한정판, 앞 글자 붙은 판, 같은 소재의 다른 배우 작품이 들어 있다.
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { CatalogQueries, openCatalogDb } from '../../src/main/catalog/queries'
import { CREATE_FTS, CREATE_INDEXES, CREATE_TABLES } from '../../src/main/catalog/schema'

/** dir에 catalog.db를 만들고 검색 워커와 같은 방식으로 연다. 끝나면 close()를 부른다. */
export function openFakeCatalog(dir: string): { q: CatalogQueries; close: () => void } {
  const dbFile = path.join(dir, 'catalog.db')
  const db = new DatabaseSync(dbFile)
  db.exec(CREATE_TABLES)
  const work = db.prepare(
    `INSERT INTO work (id, code, prefix, num, cid, cids, services, title_ja, date, maker_id, label_id, series_id) VALUES (?, ?, ?, ?, ?, '', '', ?, ?, ?, ?, ?)`,
  )
  // [번호, 품번, 계열, 번호, 제목, 발매일, 제작사, 레이블, 시리즈, 배우들]
  const works: [number, string, string, number, string, string, number, number, number | null, number[]][] = [
    [1, 'ABC-001', 'ABC', 1, '同窓会で再会した人妻 あい', '2024-01-01', 1, 1, 10, [1]],
    [2, 'ABC-002', 'ABC', 2, '同窓会の夜に あい', '2024-02-01', 1, 1, 10, [1]],
    [3, 'XYZ-003', 'XYZ', 3, '温泉旅行 びい', '2024-03-01', 2, 2, null, [2]],
    // 안 가진 작품
    [4, 'ABC-004', 'ABC', 4, '同窓会のあとで あい', '2025-01-01', 1, 1, 10, [1]],
    [5, 'XYZ-005', 'XYZ', 5, '旅館の夜 びい', '2025-02-01', 2, 2, null, [2]],
    [6, 'QQQ-006', 'QQQ', 6, '無関係 しい', '2025-03-01', 3, 3, null, [3]],
    // 가진 ABC-001의 FANZA 한정판
    [7, 'ABC-001D', 'ABC', 1, '【FANZA限定】同窓会で再会した人妻 あい チェキ付き', '2024-01-01', 1, 1, 10, [1]],
    // 안 가진 ABC-004의 앞 글자 붙은 판
    [8, 'TKABC-004', 'TKABC', 4, '【FANZA限定】同窓会のあとで あい 特典付き', '2025-01-02', 1, 1, 10, [1]],
    // 다른 배우의 같은 소재(주제어)
    [9, 'DEF-009', 'DEF', 9, '同窓会で再会 でい', '2023-05-01', 4, 4, null, [4]],
    [10, 'ABC-010', 'ABC', 10, '人妻の休日 あい', '2019-01-01', 1, 1, null, [1]],
  ]
  const cast = db.prepare('INSERT INTO work_actress (work_id, actress_id, ord) VALUES (?, ?, ?)')
  for (const [id, code, prefix, num, title, date, maker, label, series, actresses] of works) {
    work.run(id, code, prefix, num, code.toLowerCase(), title, date, maker, label, series)
    actresses.forEach((a, i) => cast.run(id, a, i))
  }
  for (const [id, kanji] of [
    [1, 'あい'],
    [2, 'びい'],
    [3, 'しい'],
    [4, 'でい'],
  ] as const)
    db.prepare('INSERT INTO actress (id, kanji, works) VALUES (?, ?, 1)').run(id, kanji)
  for (const id of [1, 2, 3, 4]) {
    db.prepare('INSERT INTO maker (id, ja, works) VALUES (?, ?, 1)').run(id, `メーカー${id}`)
    db.prepare('INSERT INTO label (id, ja, works) VALUES (?, ?, 1)').run(id, `レーベル${id}`)
  }
  db.prepare("INSERT INTO series (id, ja, works) VALUES (10, '同窓会シリーズ', 4)").run()
  db.prepare("INSERT INTO genre (id, ja, works) VALUES (1, 'VR専用', 0)").run()
  db.exec("INSERT INTO meta (key, value) VALUES ('schema', '1')")
  for (const [, sql] of CREATE_INDEXES) db.exec(sql)
  for (const sql of CREATE_FTS) db.exec(sql)
  db.close()
  const opened = openCatalogDb(dbFile)
  return { q: new CatalogQueries(opened.db, false), close: () => opened.db.close() }
}
