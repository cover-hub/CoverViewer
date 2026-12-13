/**
 * 작품 데이터베이스 구조. 바꾸면 SCHEMA_VERSION을 올린다 (예전 파일은 다시 가져오라고 안내).
 * 표를 더하기만 하고 예전 파일에서도 대신할 길이 있으면 올리지 않는다 (work_edition·work_rank: 없으면 검색 워커가 만든다).
 */
export const SCHEMA_VERSION = 1

/** 대작순 점수 표의 열 (rank.ts). 예전 데이터의 임시 표도 같은 열로 만든다. date는 정렬 색인에 쓰려고 work에서 옮긴 것 */
export const WORK_RANK_COLUMNS = '(work_id INTEGER PRIMARY KEY, score INTEGER NOT NULL, date TEXT)'

export const CREATE_TABLES = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID;

CREATE TABLE work (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL,
  prefix TEXT NOT NULL,
  num INTEGER NOT NULL,
  cid TEXT NOT NULL,
  cids TEXT NOT NULL,
  services TEXT NOT NULL,
  title_ja TEXT,
  title_en TEXT,
  title_en_mt INTEGER NOT NULL DEFAULT 0,
  comment TEXT,
  date TEXT,
  runtime INTEGER,
  maker_id INTEGER,
  label_id INTEGER,
  series_id INTEGER,
  jacket TEXT,
  alt TEXT,
  thumb TEXT,
  gallery TEXT,
  trailer TEXT
);

CREATE TABLE actress (id INTEGER PRIMARY KEY, kanji TEXT, kana TEXT, romaji TEXT, image TEXT, loose TEXT, works INTEGER NOT NULL DEFAULT 0);
CREATE TABLE actor (id INTEGER PRIMARY KEY, kanji TEXT, kana TEXT, loose TEXT, works INTEGER NOT NULL DEFAULT 0);
CREATE TABLE director (id INTEGER PRIMARY KEY, kanji TEXT, kana TEXT, romaji TEXT, works INTEGER NOT NULL DEFAULT 0);
CREATE TABLE maker (id INTEGER PRIMARY KEY, ja TEXT, en TEXT, works INTEGER NOT NULL DEFAULT 0);
CREATE TABLE label (id INTEGER PRIMARY KEY, ja TEXT, en TEXT, works INTEGER NOT NULL DEFAULT 0);
CREATE TABLE series (id INTEGER PRIMARY KEY, ja TEXT, en TEXT, works INTEGER NOT NULL DEFAULT 0);
CREATE TABLE genre (id INTEGER PRIMARY KEY, ja TEXT, en TEXT, works INTEGER NOT NULL DEFAULT 0);

CREATE TABLE work_actress (work_id INTEGER NOT NULL, actress_id INTEGER NOT NULL, ord INTEGER, PRIMARY KEY (work_id, actress_id)) WITHOUT ROWID;
CREATE TABLE work_actor (work_id INTEGER NOT NULL, actor_id INTEGER NOT NULL, ord INTEGER, PRIMARY KEY (work_id, actor_id)) WITHOUT ROWID;
CREATE TABLE work_director (work_id INTEGER NOT NULL, director_id INTEGER NOT NULL, PRIMARY KEY (work_id, director_id)) WITHOUT ROWID;
CREATE TABLE work_genre (work_id INTEGER NOT NULL, genre_id INTEGER NOT NULL, PRIMARY KEY (work_id, genre_id)) WITHOUT ROWID;

-- 같은 작품의 다른 판(한정판·렌탈판 …) → 대표 작품 (editions.ts)
CREATE TABLE work_edition (work_id INTEGER PRIMARY KEY, base_id INTEGER NOT NULL);

-- 대작순 점수 (rank.ts, 다른 판을 묶은 뒤에 매긴다)
CREATE TABLE work_rank ${WORK_RANK_COLUMNS};
`

/** 가져오는 동안만 쓰는 임시 표 (별도 파일에 둬서 끝나면 통째로 지운다) */
export const CREATE_STAGING = `
CREATE TABLE s.work_code (work_id INTEGER PRIMARY KEY, code TEXT, prefix TEXT, num INTEGER);
CREATE TABLE s.raw_video (
  work_id INTEGER, rank INTEGER, cid TEXT, service TEXT, title_ja TEXT, title_en TEXT, comment TEXT,
  runtime INTEGER, date TEXT, maker_id INTEGER, label_id INTEGER, series_id INTEGER,
  jacket TEXT, thumb TEXT, gallery TEXT, trailer TEXT
);
CREATE TABLE s.raw_wa (work_id INTEGER, actress_id INTEGER, ord INTEGER);
CREATE TABLE s.raw_wm (work_id INTEGER, actor_id INTEGER, ord INTEGER);
CREATE TABLE s.raw_wd (work_id INTEGER, director_id INTEGER);
CREATE TABLE s.raw_wg (work_id INTEGER, genre_id INTEGER);
CREATE TABLE s.raw_trailer (work_id INTEGER, cid TEXT, url TEXT);
CREATE TABLE s.mt (source_ja TEXT, target_en TEXT);
`

export const CREATE_INDEXES: [string, string][] = [
  ['품번 색인', 'CREATE UNIQUE INDEX work_code ON work(code)'],
  ['계열 색인', 'CREATE INDEX work_prefix ON work(prefix, num)'],
  ['발매일 색인', 'CREATE INDEX work_date ON work(date)'],
  ['제작사 색인', 'CREATE INDEX work_maker ON work(maker_id, date)'],
  ['레이블 색인', 'CREATE INDEX work_label ON work(label_id, date)'],
  ['시리즈 색인', 'CREATE INDEX work_series ON work(series_id, date)'],
  ['배우 색인', 'CREATE INDEX work_actress_a ON work_actress(actress_id, work_id)'],
  ['남배우 색인', 'CREATE INDEX work_actor_a ON work_actor(actor_id, work_id)'],
  ['감독 색인', 'CREATE INDEX work_director_d ON work_director(director_id, work_id)'],
  ['장르 색인', 'CREATE INDEX work_genre_g ON work_genre(genre_id, work_id)'],
]

export const CREATE_FTS = [
  "CREATE VIRTUAL TABLE work_fts USING fts5(title_ja, title_en, content='work', content_rowid='id', tokenize='trigram')",
  "INSERT INTO work_fts(work_fts) VALUES('rebuild')",
]
