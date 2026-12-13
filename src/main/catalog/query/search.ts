// 검색: 품번 목록·범위, 계열, 조건(배우·장르 등)과 제목 낱말, 발매일·내 영상 필터와 정렬.
import type { DatabaseSync } from 'node:sqlite'
import { SEARCH_ALERT_MATCH_LIMIT } from '@shared/searchAlerts'
import { cleanText, findCodes, parseCode, parsePrefix, parseRange } from '@shared/codes'
import { koTitleQuery } from '@shared/titleKo'
import { HANGUL_WORD } from '@shared/titleSearch'
import type { SearchMode, SearchRequest, SearchResult, SortKey, TermKind, WorkSummary } from '@shared/types'
import type { Editions } from './editions'
import type { Entities } from './entities'
import type { HideIndex } from './hide'
import type { OwnedWorks } from './owned'
import type { WorkRank } from './rank'
import { BIG_TERM, ftsPhrase, jpToday, likeArg, MAX_CODES, REL, type Paged, type Row } from './sql'
import type { Works } from './works'
import { SCORE_ALL_MAX, type TasteQueries, type TasteRequest } from './taste'

/** 걸리는 작품이 이보다 많으면 다른 판 수를 따로 세어 뺀다 */
const MANY_WORKS = 150_000
/** 대작순: 걸리는 작품이 전체의 1/이것 이상이면 점수 표의 정렬 색인 순서로 훑는다 */
const RANK_SCAN = 40

export class Search {
  private matchOutput: string[] | null = null

  /** 알림은 정렬·쪽 제한 앞에서 같은 검색 조건에 맞는 품번만 읽는다. 너무 넓은 검색은 조용히 자르지 않고 거절한다. */
  matchingCodes(req: SearchRequest, exclude: string[], japanese: string | null): string[] {
    this.matchOutput = []
    try {
      this.search({ ...req, sort: 'date', page: 1, perPage: 1 }, exclude, japanese)
      return this.matchOutput
    } finally {
      this.matchOutput = null
    }
  }
  /** titles: 번역 제목 파일(t)이 붙어 있음 */
  constructor(
    private db: DatabaseSync,
    private titles: boolean,
    private works: Works,
    private owned: OwnedWorks,
    private entities: Entities,
    private editions: Editions,
    private hide: HideIndex,
    private tastes: TasteQueries,
    private rank: WorkRank,
  ) {}

  search(req: SearchRequest, exclude: string[] = [], japanese: string | null = null, taste?: TasteRequest): Paged<SearchResult> {
    // 각 검색 분기에서 같은 취향 입력을 쓴다 (화면이 점수 입력을 보내지는 않는다).
    this.tasteInput = taste
    const text = cleanText(req.text).trim()
    const perPage = Math.min(200, Math.max(1, req.perPage))
    const page = Math.max(1, req.page)
    // "따옴표"로 감싸면 품번으로 해석하지 않고 제목에서만 찾는다 ("500", "SSIS").
    const quoted = /^"(.+)"$/.exec(text)
    if (quoted) return this.catalog({ ...req, text: quoted[1] }, exclude, null, `"${quoted[1]}"`, page, perPage, true, japanese)
    // 품번·범위·목록·계열은 포함 조건이 없을 때만 본다. 늘 빼는 장르 같은 제외 칩만 있어도 품번으로 본다
    // (품번·범위·목록은 제외 칩을 쓰지 않고 친 품번 그대로, 계열은 제외 칩을 쓴다).
    if (!req.terms.some((t) => !t.exclude) && text) {
      const range = parseRange(text, MAX_CODES)
      if (range) {
        const label = `${range.prefix}-${String(range.from).padStart(3, '0')} ~ ${String(range.to).padStart(3, '0')}`
        return this.codeList(range.codes, req, page, perPage, 'range', label, range.truncated ? `범위가 넓어 ${MAX_CODES.toLocaleString()}개까지만 보여줍니다` : null)
      }
      const codes = findCodes(text)
      const single = codes.length ? null : parseCode(text)
      if (single && /\d/.test(text) && !/\s/.test(text)) codes.push(single.code)
      if (codes.length) {
        const truncated = codes.length > MAX_CODES
        const list = codes.slice(0, MAX_CODES)
        return this.codeList(
          list,
          req,
          page,
          perPage,
          'codes',
          list.length === 1 ? list[0] : `품번 ${list.length.toLocaleString()}개`,
          truncated ? `품번이 많아 ${MAX_CODES.toLocaleString()}개까지만 보여줍니다` : null,
        )
      }
      const prefix = parsePrefix(text)
      if (prefix && this.prefixCount(prefix) > 0) return this.catalog(req, exclude, prefix, `${prefix} 계열`, page, perPage)
    }
    return this.catalog(req, exclude, null, text ? `"${text}"` : '', page, perPage, false, japanese)
  }

  private tasteInput: TasteRequest | undefined

  private tasteOrder(ids: number[], priority: (id: number) => number = () => 0): number[] {
    const req = this.tasteInput ?? { seeds: [], exclude: [], muted: [], since: null, upcoming: true, counts: { rated: 0, played: 0, favorites: 0 } }
    const scores = this.tastes.scores(req, ids)
    return [...ids].sort((a, b) => priority(a) - priority(b) || (scores.get(b) ?? 0) - (scores.get(a) ?? 0))
  }

  private prefixCount(prefix: string): number {
    return (this.db.prepare('SELECT COUNT(*) n FROM work WHERE prefix = ?').get(prefix) as { n: number }).n
  }

  /** 품번 목록·범위. 내 영상 필터만 따른다 (연도·확인 숨기기는 고른 품번을 그대로 보이려고 쓰지 않는다). */
  private codeList(all: string[], req: SearchRequest, page: number, perPage: number, mode: SearchMode, label: string, notice: string | null): Paged<SearchResult> {
    const owned = req.filters?.owned
    const codes = owned ? all.filter((c) => this.owned.codes.has(c) === (owned === 'have')) : all
    const sort = req.sort
    const ids = this.works.idsByCodes(codes)
    if (this.matchOutput !== null) this.matchOutput = [...ids.keys()]
    const known = () => codes.map((code) => ids.get(code)).filter((id): id is number => id !== undefined)
    // 취향순·대작순은 데이터에 있는 품번을 점수 순으로, 없는 품번은 친 순서대로 뒤에
    const ordered = sort === 'taste' ? this.tasteOrder(known()) : sort === 'scale' ? this.rank.order(known()) : []
    const codeById = new Map([...ids].map(([code, id]) => [id, code]))
    const list =
      sort === 'taste' || sort === 'scale'
        ? [...ordered.map((id) => codeById.get(id)!), ...codes.filter((code) => !ids.has(code))]
        : mode === 'range' && (sort === 'date' || sort === 'code-desc')
          ? [...codes].reverse()
          : codes
    const slice = list.slice((page - 1) * perPage, page * perPage)
    const found = this.works.summaries(slice.map((c) => ids.get(c)).filter((x): x is number => x !== undefined))
    const byId = new Map(found.value.map((s) => [s.id, s]))
    const items: WorkSummary[] = slice.map(
      (code) => byId.get(ids.get(code)!) ?? { id: null, code, cid: null, titleJa: null, titleEn: null, titleKo: null, date: null, actresses: [] },
    )
    return {
      value: { mode, items, total: list.length, page, perPage, missing: codes.length - ids.size, header: null, label, notice, catalogReady: true },
      covers: found.covers,
    }
  }

  /** 조건 하나에 걸린 작품 수 (어떤 조건으로 먼저 좁힐지 고를 때 쓴다) */
  private termWorks(kind: TermKind, id: number): number {
    const key = `${kind}:${id}`
    let n = this.worksCache.get(key)
    if (n === undefined) {
      n = Number((this.db.prepare(`SELECT works FROM ${kind} WHERE id = ?`).get(id) as { works: number } | undefined)?.works ?? 0)
      this.worksCache.set(key, n)
    }
    return n
  }
  private worksCache = new Map<string, number>()

  /** 데이터 전체 작품 수 (가져올 때 meta에 적은 값, 없으면 Infinity: 대작순은 늘 모아서 정렬) */
  private allWorks(): number {
    if (this.allWorksN === undefined) {
      const n = Number((this.db.prepare("SELECT value FROM meta WHERE key = 'works'").get() as { value: string } | undefined)?.value)
      this.allWorksN = n > 0 ? n : Infinity
    }
    return this.allWorksN
  }
  private allWorksN: number | undefined

  private catalog(
    req: SearchRequest,
    exclude: string[],
    prefix: string | null,
    label: string,
    page: number,
    perPage: number,
    titleOnly = false,
    japanese: string | null = null,
  ): Paged<SearchResult> {
    /** 목록용 조건. 개수를 셀 때는 countWhere를 쓴다 (정렬이 없으니 목록으로 모아 세는 편이 빠르다). */
    const where: string[] = []
    const countWhere: string[] = []
    const params: (string | number)[] = []
    const push = where.push.bind(where)
    where.push = (...sql: string[]) => {
      countWhere.push(...sql)
      return push(...sql)
    }
    // 작품이 적은 조건(배우 등)은 그 목록으로 먼저 좁히고, 많은 조건(인기 장르)은 발매일 순으로 훑으며 하나씩 확인한다.
    // 장르 "巨乳"(21만 편)를 목록으로 먼저 모으면 정렬에 0.4초가 걸리지만 훑으면 1ms 안에 한 쪽이 찬다.
    // "가진 작품만"이면 가진 작품(수천 편)이 가장 좁으므로 그 목록에서 출발하고 다른 조건은 하나씩 확인한다.
    const f = req.filters
    const haveOnly = f.owned === 'have'
    const relTerms = req.terms.filter((t) => REL[t.kind] && !t.exclude)
    const driver = relTerms.length ? relTerms.reduce((a, b) => (this.termWorks(a.kind, a.id) <= this.termWorks(b.kind, b.id) ? a : b)) : null
    const useDriver = !haveOnly && driver && this.termWorks(driver.kind, driver.id) < BIG_TERM ? driver : null
    // 같은 작품의 다른 판(한정판·렌탈판 …)을 묶을 때: 대표 작품(별칭 b)이 같은 조건을 만족하는지 볼 조건.
    // 확인·본 작품 숨기기와 "없는 작품만"은 넣지 않는다 (대표를 숨겼으면 그 판도 숨긴다).
    const baseWhere: string[] = []
    const baseParams: (string | number)[] = []
    const onBase = (sql: string, ...p: (string | number)[]) => {
      baseWhere.push(sql)
      baseParams.push(...p)
    }
    for (const t of req.terms) {
      const r = REL[t.kind]
      if (r) {
        const inList = `w.id IN (SELECT work_id FROM ${r[0]} WHERE ${r[1]} = ?)`
        const exists = (a: string) => `${t.exclude ? 'NOT ' : ''}EXISTS (SELECT 1 FROM ${r[0]} x WHERE x.work_id = ${a}.id AND x.${r[1]} = ?)`
        push(t === useDriver ? inList : exists('w'))
        // 작품이 적은 조건이 있으면 그 목록에서 세고, 모두 많은 조건이면 목록끼리 겹쳐 센다.
        countWhere.push(t.exclude || haveOnly || (useDriver && t !== useDriver) ? exists('w') : inList)
        onBase(exists('b'), t.id)
      } else {
        const col = (a: string) => (t.exclude ? `(${a}.${t.kind}_id IS NULL OR ${a}.${t.kind}_id <> ?)` : `${a}.${t.kind}_id = ?`)
        where.push(col('w'))
        onBase(col('b'), t.id)
      }
      params.push(t.id)
    }
    const text = prefix ? '' : cleanText(req.text).trim()
    // 숫자만 넣으면 품번 번호에서 찾는다: 500 → SSIS-500, ABP-500 (번호가 같은 것 먼저), 그다음 1500, 5001 …
    const numQuery = !titleOnly && /^\d{1,7}$/.test(text) ? Number(text) : null
    const words = numQuery === null ? text.split(/\s+/).filter(Boolean) : []
    // 한글 낱말은 번역해 둔 한국어 제목에서 찾는다 (낱말 앞부분 일치: 아내 → 아내가).
    const koWords = words.filter((w) => HANGUL_WORD.test(w))
    const jaWords = words.filter((w) => !HANGUL_WORD.test(w))
    const translated = koWords.length && japanese ? japanese.split(/\s+/).filter(Boolean) : []
    const translatedLong = translated.filter((w) => [...w].length >= 3)
    const long = jaWords.filter((w) => [...w].length >= 3)
    const short = jaWords.filter((w) => [...w].length < 3)
    // 두 글자 이하는 제목 색인(3글자 단위)을 못 써서 표 전체를 한 번 훑는다. 품번 번호도 마찬가지.
    // 이때 발매일 색인 순서로 훑으면 작품마다 표를 이리저리 읽어 몇 초가 걸리므로 색인을 끄고 모아서 정렬한다.
    const scanAll =
      (short.length > 0 && !long.length && !koWords.length && !useDriver) || (translated.length > 0 && !translatedLong.length && !useDriver && !haveOnly) || numQuery !== null
    const dateCol = scanAll ? '+w.date' : 'w.date'
    if (numQuery !== null) {
      // 하위 질의는 번호와 작품 번호만 쓰므로 표(1GB) 대신 작은 계열 색인(prefix, num)만 훑는다.
      where.push('w.id IN (SELECT id FROM work WHERE CAST(num AS TEXT) LIKE ?)')
      params.push(`%${numQuery}%`)
      onBase('CAST(b.num AS TEXT) LIKE ?', `%${numQuery}%`)
    }
    if (long.length) {
      const match = long.map(ftsPhrase).join(' AND ')
      where.push('w.id IN (SELECT rowid FROM work_fts WHERE work_fts MATCH ?)')
      params.push(match)
      // 대표 쪽은 제목 색인을 한 번 더 찾지 않고 그 작품의 제목에서 바로 본다 (색인은 3글자 단위 부분 일치라 같다)
      for (const w of long) onBase("(b.title_ja LIKE ? ESCAPE '\\' OR b.title_en LIKE ? ESCAPE '\\')", likeArg(w), likeArg(w))
    }
    if (koWords.length) {
      const choices: string[] = []
      const baseChoices: string[] = []
      const titleParams: string[] = []
      const baseTitleParams: string[] = []
      if (this.titles) {
        const ko = (a: string) =>
          `${a}.id IN (SELECT w2.id FROM t.ko_title k JOIN work w2 ON w2.code = catalog_stored(k.code) WHERE k.id IN (SELECT rowid FROM t.ko_fts WHERE ko_fts MATCH ?))`
        choices.push(ko('w'))
        baseChoices.push(ko('b'))
        titleParams.push(koTitleQuery(koWords))
        baseTitleParams.push(koTitleQuery(koWords))
      }
      if (translated.length) {
        // 일본어 답은 원제에서만 찾는다. 긴 낱말은 색인, 짧은 낱말은 LIKE. 대표 작품도 같은 조건을 쓴다.
        const ja: string[] = []
        if (translatedLong.length) {
          ja.push('w.id IN (SELECT rowid FROM work_fts WHERE work_fts MATCH ?)')
          titleParams.push(`title_ja : (${translatedLong.map(ftsPhrase).join(' AND ')})`)
        }
        for (const w of translated.filter((w) => [...w].length < 3)) {
          ja.push("w.title_ja LIKE ? ESCAPE '\\'")
          titleParams.push(likeArg(w))
        }
        choices.push(`(${ja.join(' AND ')})`)
        baseChoices.push(`(${translated.map(() => "b.title_ja LIKE ? ESCAPE '\\'").join(' AND ')})`)
        baseTitleParams.push(...translated.map(likeArg))
      }
      where.push(choices.length ? `(${choices.join(' OR ')})` : '0')
      params.push(...titleParams)
      onBase(baseChoices.length ? `(${baseChoices.join(' OR ')})` : '0', ...baseTitleParams)
    }
    for (const w of short) {
      // 따옴표로 감싼 검색은 제목에서만, 아니면 품번 글자도 (예: "VR")
      if (titleOnly) {
        const like = (a: string) => `(${a}.title_ja LIKE ? ESCAPE '\\' OR ${a}.title_en LIKE ? ESCAPE '\\')`
        where.push(like('w'))
        params.push(likeArg(w), likeArg(w))
        onBase(like('b'), likeArg(w), likeArg(w))
      } else {
        const like = (a: string) => `(${a}.title_ja LIKE ? ESCAPE '\\' OR ${a}.title_en LIKE ? ESCAPE '\\' OR ${a}.code LIKE ? ESCAPE '\\')`
        where.push(like('w'))
        params.push(likeArg(w), likeArg(w), likeArg(w))
        onBase(like('b'), likeArg(w), likeArg(w), likeArg(w))
      }
    }
    if (prefix) {
      where.push('w.prefix = ?')
      params.push(prefix)
      onBase('b.prefix = ?', prefix)
    }
    if (f.yearFrom) {
      where.push(`${dateCol} >= ?`)
      params.push(`${f.yearFrom}-01-01`)
      onBase('b.date >= ?', `${f.yearFrom}-01-01`)
    }
    const today = jpToday()
    const yearTo = f.yearTo ? `${f.yearTo}-12-31` : null
    const upper = f.upcoming ? yearTo : yearTo && yearTo < today ? yearTo : today
    if (upper) {
      where.push(`${dateCol} <= ?`)
      params.push(upper)
      onBase('b.date <= ?', upper)
    }
    if (exclude.length) {
      where.push('w.code NOT IN (SELECT value FROM json_each(?))')
      params.push(JSON.stringify(this.works.storedCodes(exclude)))
    }
    if (f.owned === 'have' || f.owned === 'lack') {
      where.push(`w.id ${f.owned === 'lack' ? 'NOT ' : ''}IN (SELECT value FROM json_each(?))`)
      params.push(this.owned.ids)
      if (f.owned === 'have') onBase('b.id IN (SELECT value FROM json_each(?))', this.owned.ids)
    }
    // 다른 판 묶기 (기본): 대표 작품도 이 검색에 나오면 그 판은 뺀다. 개수·쪽 나누기도 SQL 안에서 같이 맞는다.
    const hide = f.allEditions ? null : this.editions.hideClause(baseWhere)
    /** 판을 빼기 전의 목록 조건 (배우·장르는 작품마다 확인하는 꼴이라 판에서 출발해 셀 때 쓴다) */
    const ownWhere = [...where]
    if (hide) push(hide)
    const listParams = hide ? [...params, ...baseParams] : params
    // 대작순: 점수 → 발매일(최신) → 번호. 점수 표를 아직 못 만들었으면 최신순과 같다.
    // 판을 묶으면 카드는 대표 작품이라 대표의 점수(판 점수 포함)로 정렬된다.
    const score = req.sort === 'scale' ? this.rank.scoreOf('w') : null
    const order: Record<SortKey, string> = {
      date: 'w.date DESC, w.id DESC',
      'date-asc': 'w.date ASC, w.id ASC',
      code: 'w.prefix ASC, w.num ASC, w.code ASC',
      'code-desc': 'w.prefix DESC, w.num DESC, w.code DESC',
      taste: 'w.date DESC, w.id DESC',
      scale: score ? `${score} DESC, w.date DESC, w.id DESC` : 'w.date DESC, w.id DESC',
    }
    const sql = where.length ? `WHERE ${where.join(' AND ')}` : ''
    // 가리기 (패키지·세트, 단체작·총집편, 이미지 비디오): 품번을 직접 친 검색(계열·품번 번호)과 "가린 것 보기"에서는 쓰지 않는다.
    // 확인한 작품 숨기기처럼 onBase에는 넣지 않는다: 대표를 가렸으면 그 판도 가린다 (가린 것 보기를 켜면 대표 한 장).
    const rule = !prefix && numQuery === null && !f.showHidden ? this.hide.active : null
    const ruleParams = rule ? this.hide.params(rule) : []
    if (this.matchOutput !== null) {
      const matchSql = rule ? `WHERE ${[...where, `NOT ${this.hide.hidden('w')}`].join(' AND ')}` : sql
      const rows = this.db.prepare(`SELECT w.id, w.code FROM work w ${matchSql} LIMIT ?`).all(...listParams, ...ruleParams, SEARCH_ALERT_MATCH_LIMIT + 1) as {
        id: number
        code: string
      }[]
      this.matchOutput = rows.map((r) => this.works.code(r.id, r.code))
      return { value: { mode: 'catalog', items: [], total: rows.length, page: 1, perPage: 1, missing: 0, header: null, label: '', notice: null, catalogReady: true }, covers: [] }
    }
    /** 가린 작품 수 ("가린 것 보기"를 켜면 늘어나는 수) */
    let hiddenN = 0
    let total: number
    let ids: number[]
    if (scanAll) {
      const hid = rule ? this.hide.hidden('w') : '0'
      let rows = this.db.prepare(`SELECT w.id, w.date, w.prefix, w.num, w.code, ${hid} AS hid, ${score ?? '0'} AS sc FROM work w ${sql}`).all(...ruleParams, ...listParams) as Row[]
      if (rule) {
        const shown = rows.filter((r) => !r.hid)
        hiddenN = rows.length - shown.length
        rows = shown
      }
      const cmpCode = (a: Row, b: Row) => String(a.prefix).localeCompare(String(b.prefix)) || Number(a.num) - Number(b.num) || String(a.code).localeCompare(String(b.code))
      const cmpDate = (a: Row, b: Row) => String(a.date ?? '').localeCompare(String(b.date ?? '')) || Number(a.id) - Number(b.id)
      const cmp =
        req.sort === 'code'
          ? cmpCode
          : req.sort === 'code-desc'
            ? (a: Row, b: Row) => cmpCode(b, a)
            : req.sort === 'date-asc'
              ? cmpDate
              : score
                ? (a: Row, b: Row) => Number(b.sc ?? -Infinity) - Number(a.sc ?? -Infinity) || cmpDate(b, a)
                : (a: Row, b: Row) => cmpDate(b, a)
      // 품번 번호 검색은 번호가 정확히 같은 것을 먼저
      const exact = (r: Row) => (numQuery !== null && Number(r.num) === numQuery ? 0 : 1)
      rows.sort((a, b) => exact(a) - exact(b) || cmp(a, b))
      total = rows.length
      const exactById = new Map(rows.map((r) => [Number(r.id), exact(r)]))
      const ordered =
        req.sort === 'taste'
          ? this.tasteOrder(
              rows.slice(0, SCORE_ALL_MAX).map((r) => Number(r.id)),
              (id) => exactById.get(id) ?? 1,
            )
          : rows.map((r) => Number(r.id))
      ids = ordered.slice((page - 1) * perPage, page * perPage)
    } else {
      const count = (sql: string, p: (string | number)[]) => (this.db.prepare(sql).get(...p) as { n: number }).n
      const csql = (extra: string[]) => (countWhere.length + extra.length ? `WHERE ${[...countWhere, ...extra].join(' AND ')}` : '')
      // 걸리는 작품이 아주 많은 검색(최신 작품·연도·인기 장르)은 작품마다 판·가리기를 확인하면 0.1~0.2초가 더 걸려서,
      // 묶지 않은 수에서 숨는 판(7만 개 남짓에서 센다)과 가린 작품(가릴 수 있는 작품 표 16만 개 남짓에서 센다)의 수를 뺀다.
      const kept = req.terms.filter((t) => !t.exclude)
      const many = !text && !prefix && (kept.length ? Math.min(...kept.map((t) => this.termWorks(t.kind, t.id))) : Infinity) > MANY_WORKS
      if (many && (hide || rule)) {
        total = count(`SELECT COUNT(*) n FROM work w ${csql([])}`, params)
        if (hide) total -= count(this.editions.hiddenCount(ownWhere, baseWhere), [...params, ...baseParams])
        if (rule) {
          hiddenN = count(this.hide.countSql(hide ? [...ownWhere, hide] : ownWhere), [...ruleParams, ...listParams])
          total -= hiddenN
        }
      } else if (rule) {
        // 한 번 훑으며 모두 센 수와 그중 가린 수를 함께 센다
        const r = this.db.prepare(`SELECT COUNT(*) n, TOTAL(${this.hide.hidden('w')}) h FROM work w ${csql(hide ? [hide] : [])}`).get(...ruleParams, ...listParams) as {
          n: number
          h: number
        }
        hiddenN = Number(r.h)
        total = Number(r.n) - hiddenN
      } else total = count(`SELECT COUNT(*) n FROM work w ${csql(hide ? [hide] : [])}`, listParams)
      const listSql = rule ? `WHERE ${[...where, `NOT ${this.hide.hidden('w')}`].join(' AND ')}` : sql
      // 걸리는 작품이 많은 대작순(전체의 1/40 이상, 실제 데이터 2만 편 남짓)은 점수 표(별칭 r)의 정렬 색인 순서로 훑으며 작품을 확인한다
      // (CROSS JOIN: 그 순서 그대로). 모아서 정렬하면 2015년부터(37만 편) 0.4초, 훑으면 한 쪽이 금방 찬다. 걸리는 작품이 적으면
      // 맞는 작품을 찾을 때까지 색인을 오래 훑으므로 그 작품들만 모아 정렬한다. 순서는 위 scale과 같다 (점수 표의 date는 작품의 발매일 그대로).
      const rankFrom = score && total * RANK_SCAN >= this.allWorks() ? this.rank.source : null
      const from = rankFrom ? `${rankFrom} r CROSS JOIN work w ON w.id = r.work_id` : 'work w'
      const orderBy = rankFrom ? 'r.score DESC, r.date DESC, r.work_id DESC' : (order[req.sort] ?? order.date)
      ids = (
        this.db
          .prepare(`SELECT w.id FROM ${from} ${listSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
          .all(...listParams, ...ruleParams, req.sort === 'taste' ? SCORE_ALL_MAX : perPage, req.sort === 'taste' ? 0 : (page - 1) * perPage) as Row[]
      ).map((r) => Number(r.id))
      if (req.sort === 'taste') ids = this.tasteOrder(ids).slice((page - 1) * perPage, page * perPage)
    }
    const found = this.works.summaries(ids)
    const include = req.terms.filter((t) => !t.exclude)
    const header = include.length === 1 && !text && !prefix ? this.entities.entity(include[0].kind, include[0].id) : null
    return {
      value: {
        mode: prefix ? 'prefix' : 'catalog',
        items: found.value,
        total: req.sort === 'taste' ? Math.min(total, SCORE_ALL_MAX) : total,
        ...(hiddenN ? { hidden: hiddenN } : {}),
        page,
        perPage,
        missing: 0,
        header,
        label: numQuery !== null ? [...include.map((t) => t.name), `품번 번호 ${text}`].join(' · ') : label || (include.length ? include.map((t) => t.name).join(' · ') : ''),
        notice: req.sort === 'taste' && total > SCORE_ALL_MAX ? `취향순은 검색 결과 ${total.toLocaleString()}편 중 최근 ${SCORE_ALL_MAX.toLocaleString()}편에서 고릅니다` : null,
        catalogReady: true,
      },
      covers: found.covers,
    }
  }
}
