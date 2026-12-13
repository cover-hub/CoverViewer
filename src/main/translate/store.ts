// 번역한 한국어 제목 저장소 (data\translate\titles.db). 작품 데이터(catalog.db)는 매주 통째로 바뀌므로 따로 둔다.
// 품번을 열쇠로 쓰고, 원제 해시를 함께 저장해 원제가 바뀐 작품만 다시 번역한다.
// 검색 워커가 이 파일을 읽기 전용으로 붙여(ATTACH) 한글 제목 검색과 카드 제목에 쓴다.
// 번역은 다시 만들 수 있지만 사용자가 직접 고친 제목(how 4)은 그럴 수 없으므로, 그것만 JSON 사본(manual-titles.json, 하루 백업 대상)을
// 따로 둔다. titles.db가 지워지거나 깨져 새로 만들어져도 켤 때 사본에서 되살린다.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { logError } from '../appLog'
import { FailureLog } from '../failureLog'
import { JsonStore } from '../jsonStore'

/** 번역 방법: 1 모델, 2 가나를 소리대로, 3 번역할 필요 없음(일본어 글자 없음), 4 사용자가 직접 고침, 9 실패(결과에 한글 없음) */
export type TitleHow = 1 | 2 | 3 | 4 | 9

export interface TitleRow {
  code: string
  h: number
  ko: string | null
  how: TitleHow
}

/** 직접 고친 제목의 사본. h(원제 해시)는 작품 데이터 없이는 다시 계산할 수 없어 함께 둔다. at은 ko_title.at과 같은 값이다. */
export interface ManualTitle {
  ko: string
  h: number
  at: number
}

/** 품번 → 직접 고친 제목 */
export type ManualTitles = Record<string, ManualTitle>

/** 사본 파일을 읽을 때: 모양이 맞는 항목만 (제목은 500자까지). 손으로 고쳐 망가진 항목은 버린다. */
export function cleanManualTitles(loaded: unknown): ManualTitles {
  const out: ManualTitles = {}
  if (loaded && typeof loaded === 'object')
    for (const [code, v] of Object.entries(loaded as Record<string, unknown>)) {
      const e = v as Partial<ManualTitle> | null
      if (!code || !e || typeof e.ko !== 'string' || !e.ko.trim()) continue
      if (!Number.isSafeInteger(e.h) || !Number.isFinite(e.at)) continue
      out[code] = { ko: e.ko.trim().slice(0, 500), h: e.h as number, at: e.at as number }
    }
  return out
}

const sameManual = (a: ManualTitles, b: ManualTitles): boolean => {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((k) => b[k] && a[k].ko === b[k].ko && a[k].h === b[k].h && a[k].at === b[k].at)
}

// 고칠 때(UPDATE)의 색인 갱신은 트리거 하나에서 "옛 글 빼기 → 새 글 넣기" 순서로 한다. 예전에는 둘로 나눠 두었는데, 실행 순서가
// 정해져 있지 않아 새 글을 넣은 뒤에 옛 글을 빼면 둘이 같은 낱말을 가졌을 때 그 낱말이 색인에서 사라졌다 (고친 제목이 그 낱말로 안 찾아짐).
export const TITLES_SCHEMA = `
CREATE TABLE IF NOT EXISTS ko_title (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  h INTEGER NOT NULL,
  ko TEXT,
  how INTEGER NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ko_title_h ON ko_title(h);
CREATE VIRTUAL TABLE IF NOT EXISTS ko_fts USING fts5(ko, content='ko_title', content_rowid='id', tokenize='unicode61');
CREATE TRIGGER IF NOT EXISTS ko_title_ai AFTER INSERT ON ko_title WHEN new.ko IS NOT NULL BEGIN
  INSERT INTO ko_fts(rowid, ko) VALUES (new.id, new.ko);
END;
CREATE TRIGGER IF NOT EXISTS ko_title_ad AFTER DELETE ON ko_title WHEN old.ko IS NOT NULL BEGIN
  INSERT INTO ko_fts(ko_fts, rowid, ko) VALUES ('delete', old.id, old.ko);
END;
CREATE TRIGGER IF NOT EXISTS ko_title_au AFTER UPDATE OF ko ON ko_title BEGIN
  INSERT INTO ko_fts(ko_fts, rowid, ko) SELECT 'delete', old.id, old.ko WHERE old.ko IS NOT NULL;
  INSERT INTO ko_fts(rowid, ko) SELECT new.id, new.ko WHERE new.ko IS NOT NULL;
END;
`

/** 파일을 열고 구조를 맞춘다. 깨진 파일이면 첫 문장에서 예외가 나므로 연 것을 닫고 다시 던진다. */
function openTitles(file: string): DatabaseSync {
  const db = new DatabaseSync(file)
  try {
    // 검색 워커가 읽는 동안에도 쓸 수 있게 WAL
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 3000;')
    db.exec(TITLES_SCHEMA)
    // 예전 판은 고칠 때의 트리거가 둘이었다: 하나로 바꾸고, 그동안 어긋났을 수 있는 색인을 한 번 다시 만든다.
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'ko_title_au_new'").get()) {
      db.exec("BEGIN; DROP TRIGGER IF EXISTS ko_title_au_old; DROP TRIGGER IF EXISTS ko_title_au_new; INSERT INTO ko_fts(ko_fts) VALUES ('rebuild'); COMMIT")
    }
    return db
  } catch (e) {
    try {
      db.close()
    } catch {
      // 이미 닫힘
    }
    throw e
  }
}

/** SQLite가 아닌 파일·망가진 파일 (SQLITE_NOTADB 26, SQLITE_CORRUPT 11). 잠김·권한 같은 다른 오류는 파일을 옮기지 않는다. */
function isCorrupt(e: unknown): boolean {
  const code = Number((e as { errcode?: unknown })?.errcode) & 0xff
  return code === 26 || code === 11 || /not a database|malformed|corrupt/i.test(String((e as Error)?.message ?? e))
}

export class TitleStore {
  private db: DatabaseSync
  private upsert: StatementSync
  private byHashStmt: StatementSync
  private byCodeStmt: StatementSync
  private pending: TitleRow[] = []
  private timer: NodeJS.Timeout | null = null
  /** DB 저장 실패가 이어질 때 app.log에 남기는 제한 (연속 실패는 첫 번과 10번마다. 성공하면 처음부터) */
  private flushFailures = new FailureLog()
  /** 직접 고친 제목의 사본 (manualFile이 없으면 null: 사본을 만들지 않는다) */
  private manual: JsonStore<ManualTitles> | null

  /** manualFile: 직접 고친 제목의 사본 (data\translate\manual-titles.json) */
  constructor(
    readonly file: string,
    manualFile: string | null = null,
  ) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    try {
      this.db = openTitles(file)
    } catch (e) {
      if (!isCorrupt(e)) throw e
      // 깨진 파일(SQLite가 아니거나 망가짐)은 옆에 남기고 새로 만든다. 번역은 다시 하면 되지만 앱이 켜지지 않으면 안 된다.
      const broken = `${file}.broken-${Date.now()}`
      logError('titles', new Error(`번역 제목 DB가 깨져 ${path.basename(broken)}로 옮기고 새로 만듭니다: ${(e as Error).message}`))
      for (const ext of ['', '-wal', '-shm']) {
        try {
          if (fs.existsSync(file + ext)) fs.renameSync(file + ext, broken + ext)
        } catch (err) {
          logError('titles', err)
        }
      }
      this.db = openTitles(file)
    }
    this.upsert = this.db.prepare(
      `INSERT INTO ko_title(code, h, ko, how, at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(code) DO UPDATE SET h = excluded.h, ko = excluded.ko, how = excluded.how, at = excluded.at`,
    )
    // 같은 원제를 사용자가 고친 것이 있으면 그것을 먼저 쓴다
    this.byHashStmt = this.db.prepare('SELECT ko, how FROM ko_title WHERE h = ? AND how IN (1, 2, 4) ORDER BY how = 4 DESC LIMIT 1')
    this.byCodeStmt = this.db.prepare('SELECT code, h, ko, how FROM ko_title WHERE code = ?')
    this.manual = manualFile ? new JsonStore<ManualTitles>(manualFile, {}, cleanManualTitles) : null
    this.reconcileManual()
  }

  /**
   * 사본을 읽지 못해 기본값으로 시작했으면 그 파일 이름 (data 기준: translate\manual-titles.json. VideoStore.readFailures와 같은 모양). 켤 때 화면 알림에 쓴다.
   * 데이터 폴더 바로 아래만 보는 stores.readFailures()에는 잡히지 않는다. 진짜 사본을 덮어쓰지 않도록 이 저장소는 끝까지 파일을 쓰지 않는다 (JsonStore).
   */
  readFailures(): string[] {
    const m = this.manual
    return m?.readFailed ? [path.join(path.basename(path.dirname(m.path)), path.basename(m.path))] : []
  }

  /**
   * 켤 때 DB의 직접 고친 제목(how 4)과 사본을 맞춘다. 같으면 DB가 이기고, 다르면 at이 새것이 이긴다.
   * - 사본에만 있는 것(DB가 새로 만들어짐): DB에 넣는다.
   * - DB에만 있는 것(사본이 생기기 전에 고친 것): 사본에 적는다.
   * - 사본이 DB의 번역(how 4 아님)보다 오래됐으면 그 뒤에 다시 번역한 것이니 사본에서 뺀다.
   */
  private reconcileManual(): void {
    const m = this.manual
    if (!m) return
    const saved = m.get()
    const next: ManualTitles = {}
    const inDb = this.db.prepare('SELECT code, h, ko, at FROM ko_title WHERE how = 4 AND ko IS NOT NULL').all() as unknown as (ManualTitle & { code: string })[]
    for (const r of inDb) next[r.code] = { ko: r.ko, h: Number(r.h), at: Number(r.at) }
    const restore: [string, ManualTitle][] = []
    const atStmt = this.db.prepare('SELECT at FROM ko_title WHERE code = ?')
    for (const [code, e] of Object.entries(saved)) {
      const d = next[code]
      if (d) {
        if (d.ko !== e.ko && e.at > d.at) restore.push([code, e])
        continue
      }
      // how 4가 아닌 번역이 있으면 사본이 더 새것일 때만 되살린다
      const other = atStmt.get(code) as { at: number } | undefined
      if (!other || e.at > Number(other.at)) restore.push([code, e])
    }
    if (restore.length) {
      try {
        this.db.exec('BEGIN')
        for (const [code, e] of restore) {
          this.upsert.run(code, e.h, e.ko, 4, e.at)
          next[code] = e
        }
        this.db.exec('COMMIT')
      } catch (e) {
        try {
          this.db.exec('ROLLBACK')
        } catch {
          // 이미 끝남
        }
        // 사본은 그대로 두고 다음에 켤 때 다시 해 본다
        logError('titles', e)
        return
      }
    }
    if (!sameManual(saved, next)) {
      m.set(next)
      m.flush()
    }
  }

  /** put한 제목이 직접 고친 것이면 사본에 적고, 사본에 있던 것을 다른 번역이 덮으면 사본에서 뺀다. */
  private mirror(row: TitleRow): void {
    const m = this.manual
    if (!m) return
    const cur = m.get()[row.code]
    if (row.how === 4 && row.ko) {
      if (cur && cur.ko === row.ko && cur.h === row.h) return
      m.set({ ...m.get(), [row.code]: { ko: row.ko, h: row.h, at: Date.now() } })
    } else if (cur) {
      const rest = { ...m.get() }
      delete rest[row.code]
      m.set(rest)
    }
  }

  /** 품번 하나의 번역 (아직 쓰지 않은 것 포함) */
  get(code: string): TitleRow | null {
    for (let i = this.pending.length - 1; i >= 0; i--) if (this.pending[i].code === code) return this.pending[i]
    const r = this.byCodeStmt.get(code) as TitleRow | undefined
    return r ? { code: r.code, h: Number(r.h), ko: r.ko, how: Number(r.how) as TitleHow } : null
  }

  /** 같은 원제를 이미 번역한 작품이 있으면 그 결과 (같은 제목은 한 번만 번역한다) */
  byHash(h: number): { ko: string; how: TitleHow } | null {
    const pend = this.pending.find((r) => r.h === h && r.ko && r.how === 4) ?? this.pending.find((r) => r.h === h && r.ko && (r.how === 1 || r.how === 2))
    if (pend) return { ko: pend.ko!, how: pend.how }
    const r = this.byHashStmt.get(h) as { ko: string; how: TitleHow } | undefined
    return r ?? null
  }

  /** 모아서 1초마다 한 번에 쓴다. */
  put(row: TitleRow): void {
    this.pending.push(row)
    this.mirror(row)
    if (this.pending.length >= 500) this.flush()
    else if (!this.timer) this.timer = setTimeout(() => this.flush(), 1000)
  }

  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    // 사본을 먼저 내린다: DB 쓰기가 실패하거나 끊겨도 직접 고친 제목은 남는다
    this.manual?.flush()
    if (!this.pending.length) return
    const rows = this.pending.splice(0)
    const now = Date.now()
    try {
      this.db.exec('BEGIN')
      // 직접 고친 제목은 사본과 같은 at로 쓴다 (켤 때 둘 중 새것을 가리는 기준)
      for (const r of rows) this.upsert.run(r.code, r.h, r.ko, r.how, (r.how === 4 ? this.manual?.get()[r.code]?.at : undefined) ?? now)
      this.db.exec('COMMIT')
      this.flushFailures.ok()
    } catch (e) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // 이미 끝남
      }
      // 배포판은 콘솔이 안 보이므로 app.log에 남긴다. 쓰려던 행은 남겨 두고 다음 저장 때 다시 쓴다.
      this.flushFailures.fail('titles 저장 실패', e)
      this.pending.unshift(...rows)
    }
  }

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) n FROM ko_title').get() as { n: number }).n
  }

  bytes(): number {
    let n = 0
    for (const f of [this.file, `${this.file}-wal`]) {
      try {
        n += fs.statSync(f).size
      } catch {
        // 없음
      }
    }
    return n
  }

  /** 번역을 지운다 (설정의 "번역 지우기"). 사용자가 직접 고친 제목(how 4)은 남긴다. */
  clear(): void {
    // 쓰지 않은 것까지 반영한 뒤 지운다 (직접 고친 제목이 쓰기 대기 중이어도 남게)
    this.flush()
    // 한 줄씩 지우는 트리거를 잠시 빼고 한 번에 지운다. ko_fts는 ko_title을 내용으로 삼는 색인이라, 남은 줄로 통째로 다시 만든다.
    try {
      this.db.exec(`BEGIN;
        DROP TRIGGER IF EXISTS ko_title_ad; DROP TRIGGER IF EXISTS ko_title_au;
        DELETE FROM ko_title WHERE how <> 4; INSERT INTO ko_fts(ko_fts) VALUES ('rebuild');
        COMMIT;`)
    } catch (e) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // 이미 끝남
      }
      throw e
    }
    this.db.exec(TITLES_SCHEMA)
  }

  close(): void {
    this.flush()
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      this.db.close()
    } catch {
      // 이미 닫힘
    }
  }
}
