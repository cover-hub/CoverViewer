// r18.dev 덤프(PostgreSQL pg_dump, gzip)를 읽어 앱용 SQLite 데이터베이스를 만든다.
// Electron 없이 돌아가서 단독으로 테스트할 수 있다.
//
// 덤프에는 DMM.com(일반 영화·음악)과 전자책도 들어 있어서 FANZA의 영상(digital·mono·rental)만 넣는다.
// 같은 작품이 배포판·DVD·렌탈로 여러 번 들어 있으므로 품번으로 하나로 합친다 (배포판 우선).
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import zlib from 'node:zlib'
import { findEditions } from './editions'
import { tableHandler, type ImportCtx, type Stmts, type TableHandler } from './importTables'
import { fillRank } from './rank'
import { CREATE_FTS, CREATE_INDEXES, CREATE_STAGING, CREATE_TABLES, SCHEMA_VERSION } from './schema'

export { copyValue, galleryOf, picUrl } from './importTables'

export interface ImportProgress {
  phase: 'import' | 'index'
  bytes: number
  total: number
  message: string
}

export interface ImportSummary {
  works: number
  actresses: number
  seconds: number
}

export class ImportCanceled extends Error {
  constructor() {
    super('취소했습니다')
  }
}

export async function importDump(
  source: string,
  target: string,
  opts: { dumpDate?: string | null; onProgress?: (p: ImportProgress) => void; signal?: AbortSignal } = {},
): Promise<ImportSummary> {
  const started = Date.now()
  const staging = `${target}.staging`
  for (const f of [target, staging, `${target}-journal`, `${staging}-journal`]) fs.rmSync(f, { force: true })
  const total = fs.statSync(source).size
  // 새로 만드는 파일이라 되돌리기 기록(저널)이 필요 없다. 실패하면 파일을 통째로 버린다.
  // Electron의 Node 24는 기본으로 "방어 모드"라서 journal_mode=OFF가 무시되므로 끈다.
  const db = new DatabaseSync(target, { defensive: false } as ConstructorParameters<typeof DatabaseSync>[1])
  let attached = false
  try {
    db.exec(
      `PRAGMA page_size = 8192; PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -262144; PRAGMA locking_mode = EXCLUSIVE;`,
    )
    const offOr = (schema: string) => {
      const mode = (db.prepare(`PRAGMA ${schema}.journal_mode`).get() as { journal_mode: string }).journal_mode
      // 그래도 안 꺼지면 적어도 디스크에는 쓰지 않게
      if (mode !== 'off') db.exec(`PRAGMA ${schema}.journal_mode = MEMORY`)
    }
    offOr('main')
    db.exec(CREATE_TABLES)
    db.prepare('ATTACH DATABASE ? AS s').run(staging)
    attached = true
    db.exec('PRAGMA s.journal_mode = OFF; PRAGMA s.synchronous = OFF;')
    offOr('s')
    db.exec(CREATE_STAGING)

    const st: Stmts = {
      actress: db.prepare('INSERT OR REPLACE INTO actress(id, kanji, kana, romaji, image, loose) VALUES (?, ?, ?, ?, ?, ?)'),
      actor: db.prepare('INSERT OR REPLACE INTO actor(id, kanji, kana, loose) VALUES (?, ?, ?, ?)'),
      director: db.prepare('INSERT OR REPLACE INTO director(id, kanji, kana, romaji) VALUES (?, ?, ?, ?)'),
      maker: db.prepare('INSERT OR REPLACE INTO maker(id, ja, en) VALUES (?, ?, ?)'),
      label: db.prepare('INSERT OR REPLACE INTO label(id, ja, en) VALUES (?, ?, ?)'),
      series: db.prepare('INSERT OR REPLACE INTO series(id, ja, en) VALUES (?, ?, ?)'),
      genre: db.prepare('INSERT OR REPLACE INTO genre(id, ja, en) VALUES (?, ?, ?)'),
      workCode: db.prepare('INSERT INTO s.work_code(work_id, code, prefix, num) VALUES (?, ?, ?, ?)'),
      rawVideo: db.prepare(
        'INSERT INTO s.raw_video(work_id, rank, cid, service, title_ja, title_en, comment, runtime, date, maker_id, label_id, series_id, jacket, thumb, gallery, trailer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ),
      wa: db.prepare('INSERT INTO s.raw_wa(work_id, actress_id, ord) VALUES (?, ?, ?)'),
      wm: db.prepare('INSERT INTO s.raw_wm(work_id, actor_id, ord) VALUES (?, ?, ?)'),
      wd: db.prepare('INSERT INTO s.raw_wd(work_id, director_id) VALUES (?, ?)'),
      wg: db.prepare('INSERT INTO s.raw_wg(work_id, genre_id) VALUES (?, ?)'),
      trailer: db.prepare('INSERT INTO s.raw_trailer(work_id, cid, url) VALUES (?, ?, ?)'),
      mt: db.prepare('INSERT INTO s.mt(source_ja, target_en) VALUES (?, ?)'),
    }

    const codeToWork = new Map<string, number>()
    const cidToWork = new Map<string, number>()
    /** 원래 장르 번호 → 같은 이름끼리 묶은 장르 번호 */
    const genreGroup = new Map<number, number>()
    /** 덤프 안에서 가장 늦은 기록 시각. 파일 이름에 날짜가 없을 때 데이터 날짜로 쓴다. */
    let latestStamp = ''
    const stamp = (s: string | null) => {
      if (s && s > latestStamp) latestStamp = s
    }
    const rawGenres: { id: number; ja: string | null; en: string | null }[] = []
    const ctx: ImportCtx = { st, codeToWork, cidToWork, genreGroup, stamp, rawGenres }

    // ---------- 1. 덤프 읽기 ----------
    const report = (phase: ImportProgress['phase'], bytes: number, message: string) => opts.onProgress?.({ phase, bytes, total, message })
    const input = fs.createReadStream(source, { highWaterMark: 1 << 20 })
    let bytes = 0
    input.on('data', (chunk) => (bytes += chunk.length))
    const gunzip = zlib.createGunzip({ chunkSize: 1 << 20 })
    input.on('error', (e) => gunzip.destroy(e))
    input.pipe(gunzip)
    gunzip.setEncoding('utf8')

    let current: TableHandler | null = null
    let inCopy = false
    let rows = 0
    let lastReport = 0
    const TABLE_LABEL: Record<string, string> = {
      derived_actress: '배우',
      derived_video: '작품',
      derived_video_actress: '출연 정보',
      derived_video_category: '장르 정보',
      machine_translation: '영어 제목',
      source_dmm_trailer: '샘플 영상',
    }
    let label = '데이터'
    const handleLine = (line: string) => {
      if (!inCopy) {
        if (line.startsWith('COPY ')) {
          const m = /^COPY public\.(\w+) \((.*)\) FROM stdin;$/.exec(line)
          if (m) {
            inCopy = true
            current = tableHandler(
              ctx,
              m[1],
              m[2].split(',').map((x) => x.trim().replace(/^"|"$/g, '')),
            )
            label = TABLE_LABEL[m[1]] ?? label
          }
        }
        return
      }
      if (line === '\\.') {
        inCopy = false
        current?.end?.()
        current = null
        return
      }
      if (current) {
        current.row(line.split('\t'))
        rows++
      }
    }

    db.exec('BEGIN')
    let rest = ''
    for await (const chunk of gunzip as AsyncIterable<string>) {
      if (opts.signal?.aborted) throw new ImportCanceled()
      const text = rest + chunk
      let start = 0
      let nl: number
      while ((nl = text.indexOf('\n', start)) >= 0) {
        handleLine(text.slice(start, nl))
        start = nl + 1
      }
      rest = text.slice(start)
      const now = Date.now()
      if (now - lastReport > 250) {
        lastReport = now
        report('import', bytes, `${label} 읽는 중 · ${rows.toLocaleString()}줄`)
      }
    }
    if (rest) handleLine(rest)
    db.exec('COMMIT')
    if (!codeToWork.size) throw new Error('덤프에서 작품을 찾지 못했습니다. r18.dev 덤프 파일이 맞는지 확인하세요.')
    codeToWork.clear()
    cidToWork.clear()

    // ---------- 2. 작품 정리 ----------
    const steps: [string, () => void][] = [
      ['작품 합치는 중', () => buildWorks(db)],
      [
        '샘플 영상 연결 중',
        () => {
          db.exec('CREATE INDEX s.raw_trailer_w ON raw_trailer(work_id, cid)')
          // 기본 판의 영상을 먼저, 없으면 다른 판의 영상
          db.exec(`UPDATE work SET trailer = t.url FROM s.raw_trailer t
                 WHERE work.trailer IS NULL AND t.work_id = work.id AND t.cid = work.cid`)
          db.exec(`UPDATE work SET trailer = t.url FROM (SELECT work_id, MIN(url) AS url FROM s.raw_trailer GROUP BY work_id) t
                 WHERE work.trailer IS NULL AND t.work_id = work.id`)
        },
      ],
      [
        '영어 제목 채우는 중',
        () => {
          db.exec('CREATE INDEX s.mt_src ON mt(source_ja)')
          db.exec(`UPDATE work SET title_en = m.target_en, title_en_mt = 1
                 FROM (SELECT source_ja, MIN(target_en) AS target_en FROM s.mt GROUP BY source_ja) m
                 WHERE work.title_en IS NULL AND m.source_ja = work.title_ja`)
        },
      ],
      [
        '출연 정보 정리 중',
        () => {
          db.exec('INSERT INTO work_actress(work_id, actress_id, ord) SELECT work_id, actress_id, MIN(ord) FROM s.raw_wa GROUP BY work_id, actress_id')
          db.exec('INSERT INTO work_actor(work_id, actor_id, ord) SELECT work_id, actor_id, MIN(ord) FROM s.raw_wm GROUP BY work_id, actor_id')
          db.exec('INSERT INTO work_director(work_id, director_id) SELECT DISTINCT work_id, director_id FROM s.raw_wd ORDER BY 1, 2')
        },
      ],
      ['장르 정리 중', () => db.exec('INSERT INTO work_genre(work_id, genre_id) SELECT DISTINCT work_id, genre_id FROM s.raw_wg ORDER BY 1, 2')],
      ['작품 수 세는 중', () => countWorks(db)],
      ...CREATE_INDEXES.map(([name, sql]): [string, () => void] => [`${name} 만드는 중`, () => db.exec(sql)]),
      ['다른 판 묶는 중', () => buildEditions(db)],
      // 판 점수를 쓰므로 다른 판을 묶은 뒤에
      ['대작순 점수 매기는 중', () => fillRank(db, 'main', 'work_edition')],
      ['제목 검색 색인 만드는 중', () => CREATE_FTS.forEach((sql) => db.exec(sql))],
      [
        '마무리하는 중',
        () => {
          const meta = db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)')
          const works = (db.prepare('SELECT COUNT(*) n FROM work').get() as { n: number }).n
          const actresses = (db.prepare('SELECT COUNT(*) n FROM actress').get() as { n: number }).n
          meta.run('schema_version', String(SCHEMA_VERSION))
          meta.run('dump_date', opts.dumpDate || (/^\d{4}-\d{2}-\d{2}/.test(latestStamp) ? latestStamp.slice(0, 10) : ''))
          meta.run('imported_at', String(Date.now()))
          meta.run('works', String(works))
          meta.run('actresses', String(actresses))
          db.exec('ANALYZE')
        },
      ],
    ]
    for (let i = 0; i < steps.length; i++) {
      if (opts.signal?.aborted) throw new ImportCanceled()
      report('index', i, `${steps[i][0]} (${i + 1}/${steps.length})`)
      // 진행 표시가 화면에 가도록 한 번 양보한다.
      await new Promise((r) => setImmediate(r))
      steps[i][1]()
    }
    db.exec('DETACH DATABASE s')
    attached = false
    const works = Number((db.prepare("SELECT value FROM meta WHERE key = 'works'").get() as { value: string }).value)
    const actresses = Number((db.prepare("SELECT value FROM meta WHERE key = 'actresses'").get() as { value: string }).value)
    db.close()
    fs.rmSync(staging, { force: true })
    return { works, actresses, seconds: Math.round((Date.now() - started) / 1000) }
  } catch (e) {
    try {
      if (attached) db.exec('DETACH DATABASE s')
    } catch {
      // 이미 닫혔으면 무시
    }
    try {
      db.close()
    } catch {
      // 이미 닫혔으면 무시
    }
    for (const f of [target, staging]) fs.rmSync(f, { force: true })
    throw e
  }
}

/** 같은 품번의 여러 판을 작품 하나로: 첫 판(우선순위 순)을 기본으로 하고 빈 값은 다른 판에서 채운다. */
function buildWorks(db: DatabaseSync): void {
  db.exec('CREATE INDEX s.raw_video_w ON raw_video(work_id, rank)')
  const insert = db.prepare(
    `INSERT INTO work(id, code, prefix, num, cid, cids, services, title_ja, title_en, comment, date, runtime, maker_id, label_id, series_id, jacket, alt, thumb, gallery, trailer)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const rows = db
    .prepare(`SELECT r.*, c.code, c.prefix, c.num FROM s.raw_video r JOIN s.work_code c ON c.work_id = r.work_id ORDER BY r.work_id, r.rank, r.rowid`)
    .iterate() as Iterable<Record<string, string | number | null>>
  db.exec('BEGIN')
  let group: Record<string, string | number | null>[] = []
  const flush = () => {
    if (!group.length) return
    const first = group[0]
    const pick = (k: string) => group.find((r) => r[k] !== null && r[k] !== '')?.[k] ?? null
    const dates = group.map((r) => r.date).filter((d): d is string => typeof d === 'string' && !!d)
    const withJacket = group.find((r) => r.jacket)
    const jacket = (withJacket?.jacket as string | undefined) ?? null
    const alt = [...new Set(group.map((r) => r.jacket as string | null).filter((j): j is string => !!j && j !== jacket))].slice(0, 4)
    const thumbRaw = (withJacket?.thumb as string | undefined) ?? null
    const thumb = thumbRaw && jacket && thumbRaw === jacket.replace(/pl\.jpg$/, 'ps.jpg') ? null : thumbRaw
    insert.run(
      first.work_id,
      first.code,
      first.prefix,
      first.num,
      first.cid,
      [...new Set(group.map((r) => r.cid))].join(','),
      [...new Set(group.map((r) => r.service))].join(','),
      pick('title_ja'),
      pick('title_en'),
      pick('comment'),
      dates.length ? dates.sort()[0] : null,
      pick('runtime'),
      pick('maker_id'),
      pick('label_id'),
      pick('series_id'),
      jacket,
      alt.length ? alt.join('\n') : null,
      thumb,
      pick('gallery'),
      pick('trailer'),
    )
    group = []
  }
  for (const r of rows) {
    if (group.length && group[0].work_id !== r.work_id) flush()
    group.push(r)
  }
  flush()
  db.exec('COMMIT')
}

/** 같은 작품의 다른 판(한정판·렌탈판 …)을 대표 작품에 잇는다. 품번·계열 색인이 있어야 빠르다. */
function buildEditions(db: DatabaseSync): void {
  const insert = db.prepare('INSERT INTO work_edition(work_id, base_id) VALUES (?, ?)')
  db.exec('BEGIN')
  for (const [e, b] of findEditions(db)) insert.run(e, b)
  db.exec('COMMIT')
  db.exec('CREATE INDEX work_edition_b ON work_edition(base_id)')
}

function countWorks(db: DatabaseSync): void {
  const link: [string, string, string][] = [
    ['actress', 'work_actress', 'actress_id'],
    ['actor', 'work_actor', 'actor_id'],
    ['director', 'work_director', 'director_id'],
    ['genre', 'work_genre', 'genre_id'],
  ]
  for (const [table, rel, col] of link) {
    db.exec(`UPDATE ${table} SET works = c.n FROM (SELECT ${col} AS id, COUNT(*) AS n FROM ${rel} GROUP BY ${col}) c WHERE c.id = ${table}.id`)
  }
  for (const table of ['maker', 'label', 'series']) {
    db.exec(
      `UPDATE ${table} SET works = c.n FROM (SELECT ${table}_id AS id, COUNT(*) AS n FROM work WHERE ${table}_id IS NOT NULL GROUP BY ${table}_id) c WHERE c.id = ${table}.id`,
    )
  }
  // FANZA 영상에 나오지 않는 이름(일반 영화·전자책 쪽)은 지운다.
  for (const table of ['actress', 'actor', 'director', 'genre', 'maker', 'label', 'series']) db.exec(`DELETE FROM ${table} WHERE works = 0`)
}
