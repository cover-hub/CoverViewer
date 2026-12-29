// 검색창 자동완성: 품번·범위·계열, 배우(한글·고친 이름 포함), 남배우·감독, 장르, 제작사·레이블·시리즈.
import type { DatabaseSync } from 'node:sqlite'
import { cleanText, parseCode, parseRange } from '@shared/codes'
import { genreKo } from '@shared/genreKo'
import { looseKey, personLooseKeys } from '@shared/kana'
import { mainName } from '@shared/nameKo'
import type { PersonKind, Suggestion, SuggestResult } from '@shared/types'
import { looseVariants, type PersonNames } from './names'
import { actressImage, likeArg, looseLikeArg, MAX_CODES, personName, type Row } from './sql'
import type { Works } from './works'

export class Suggest {
  private genres: { id: number; ja: string | null; en: string | null; ko: string | null; works: number }[] | null = null

  constructor(
    private db: DatabaseSync,
    private names: PersonNames,
    private works: Works,
  ) {}

  /** 남배우·감독 이름 찾기용 (수가 적어 메모리에 두고 훑는다) */
  private people: Partial<Record<'actor' | 'director', { id: number; loose: string; text: string; works: number }[]>> = {}
  private peopleIndex(kind: 'actor' | 'director') {
    let list = this.people[kind]
    if (!list) {
      const rows = this.db.prepare(`SELECT * FROM ${kind}`).all() as Row[]
      list = rows.map((r) => ({
        id: Number(r.id),
        loose: (r.loose as string | null) ?? personLooseKeys((r.kana as string | null) ?? null, (r.romaji as string | null) ?? null),
        text: cleanText(`${r.kanji ?? ''}|${r.kana ?? ''}`),
        works: Number(r.works),
      }))
      this.people[kind] = list
    }
    return list
  }

  private genreList() {
    if (!this.genres) {
      this.genres = (this.db.prepare('SELECT id, ja, en, works FROM genre ORDER BY works DESC').all() as Row[]).map((g) => ({
        id: Number(g.id),
        ja: g.ja as string | null,
        en: g.en as string | null,
        ko: genreKo(String(g.ja ?? g.en ?? '')),
        works: Number(g.works),
      }))
    }
    return this.genres
  }

  suggest(input: string): SuggestResult {
    const t = cleanText(input).trim()
    if (!t) return { items: [], best: -1 }
    const items: Suggestion[] = []
    let best = -1
    const lower = t.toLowerCase()
    // 저장된 이름은 원문 그대로라 전각 글자·부호가 있다. 부호는 너비를 가리지 않고, 붙여 넣은 원문 그대로도 찾는다
    const likes = [...new Set([looseLikeArg(t), likeArg(input.trim())])]
    const same = (n: string | null) => !!n && cleanText(n).toLowerCase() === lower
    const includes = (n: string | null) => !!n && cleanText(n).toLowerCase().includes(lower)

    // 품번·범위·계열
    const range = parseRange(t, MAX_CODES)
    if (/^\d{1,7}$/.test(t)) {
      items.push({
        kind: 'code',
        label: `품번 번호 ${Number(t)}`,
        sub: `번호에 ${Number(t)} 포함 · 번호가 같은 품번 먼저 (SSIS-${String(Number(t)).padStart(3, '0')} …)`,
        value: t,
      })
      best = 0
    } else if (range) {
      items.push({
        kind: 'code',
        label: `${range.prefix}-${String(range.from).padStart(3, '0')} ~ ${String(range.to).padStart(3, '0')}`,
        sub: `품번 ${range.codes.length.toLocaleString()}개 표지 보기`,
        value: t,
      })
      best = 0
    } else {
      const code = /\d/.test(t) ? parseCode(t) : null
      if (code) {
        const id = this.works.idsByCodes([code.code]).get(code.code)
        const r = id === undefined ? undefined : (this.db.prepare('SELECT title_ja FROM work WHERE id = ?').get(id) as Row | undefined)
        items.push({ kind: 'code', label: code.code, sub: (r?.title_ja as string | undefined) ?? '작품 데이터에 없음 · 표지만 찾기', value: code.code })
        best = 0
      }
    }
    const prefixInput = /^\d{0,5}([A-Za-z][A-Za-z0-9]{0,11})-?$/.exec(t)?.[1]?.toUpperCase()
    if (prefixInput && prefixInput.length >= 2) {
      const rows = this.db
        .prepare('SELECT prefix, COUNT(*) n FROM work WHERE prefix >= ? AND prefix < ? GROUP BY prefix ORDER BY (prefix = ?) DESC, n DESC LIMIT 4')
        .all(prefixInput, prefixInput + '￿', prefixInput) as Row[]
      for (const r of rows) {
        if (r.prefix === prefixInput && best < 0) best = items.length
        items.push({ kind: 'prefix', label: `${r.prefix} 계열`, count: Number(r.n), value: String(r.prefix) })
      }
    }

    // 배우
    const key = looseKey(t)
    const keys = looseVariants(key)
    const hasCjk = /[぀-ヿ㐀-鿿]/.test(t)
    const compact = t.replace(/\s+/g, '').toLowerCase()
    const mine = this.names.overrideIds(compact, key)
    const conds: string[] = []
    const params: string[] = []
    if (key.length >= 2) {
      for (const k of keys) {
        conds.push('loose LIKE ?')
        params.push(likeArg(k))
      }
    }
    if (hasCjk) {
      for (const like of likes) {
        conds.push("kanji LIKE ? ESCAPE '\\'", "kana LIKE ? ESCAPE '\\'")
        params.push(like, like)
      }
    }
    if (/^[A-Za-z][A-Za-z\s.'-]*$/.test(t) && t.length >= 2) {
      conds.push("romaji LIKE ? ESCAPE '\\'")
      params.push(likeArg(t))
    }
    /** 한글 이름(사용자가 고친 것 포함)이 입력과 같음 */
    const koExact = (kind: PersonKind, r: Row) => {
      const ko = this.names.koShown(kind, r)
      return !!ko && compact.length >= 2 && mainName(ko).replace(/\s+/g, '').toLowerCase() === compact
    }
    if (conds.length || mine.actress.length) {
      // 사용자가 이름을 고친 배우는 그 이름으로도 찾고, 맞으면 맨 앞에 둔다.
      const where = [...conds, 'id IN (SELECT value FROM json_each(?))'].join(' OR ')
      const rows = this.db
        .prepare(`SELECT * FROM actress WHERE ${where} ORDER BY (id IN (SELECT value FROM json_each(?))) DESC, works DESC LIMIT 8`)
        .all(...params, JSON.stringify(mine.actress), JSON.stringify(mine.actress)) as Row[]
      for (const r of rows) {
        const exact =
          koExact('actress', r) ||
          (r.kanji && cleanText(r.kanji).replace(/\s+/g, '').toLowerCase() === compact) ||
          (r.romaji && String(r.romaji).toLowerCase().replace(/\s+/g, '') === lower.replace(/\s+/g, '')) ||
          (key.length >= 4 &&
            keys.some((k) =>
              String(r.loose ?? '')
                .split('|')
                .includes(k),
            ))
        if (exact && best < 0) best = items.length
        items.push({
          kind: 'actress',
          id: Number(r.id),
          label: personName(r),
          ko: this.names.personKo('actress', r),
          sub: [r.kana, r.romaji].filter(Boolean).join(' · ') || null,
          count: Number(r.works),
          image: actressImage(r.image as string | null),
        })
      }
    }
    // 남배우·감독은 이름이 꽤 맞을 때만 몇 개
    for (const kind of ['actor', 'director'] as const) {
      const ids = this.peopleIndex(kind)
        .filter((p) => mine[kind].includes(p.id) || (key.length >= 4 && keys.some((k) => p.loose.includes(k))) || (hasCjk && p.text.includes(t)))
        .sort((a, b) => Number(mine[kind].includes(b.id)) - Number(mine[kind].includes(a.id)) || b.works - a.works)
        .slice(0, 3)
        .map((p) => p.id)
      if (!ids.length) continue
      const rows = this.db.prepare(`SELECT * FROM ${kind} WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(ids)) as Row[]
      for (const id of ids) {
        const r = rows.find((x) => Number(x.id) === id)
        if (!r) continue
        if (koExact(kind, r) && best < 0) best = items.length
        items.push({ kind, id, label: personName(r), ko: this.names.personKo(kind, r), sub: (r.kana as string | null) ?? null, count: Number(r.works) })
      }
    }

    // 장르 (한국어 이름 포함)
    const genres = this.genreList()
      .filter((g) => [g.ja, g.en, g.ko].some(includes))
      .slice(0, 6)
    for (const g of genres) {
      const name = g.ja ?? g.en ?? `#${g.id}`
      if (best < 0 && [g.ja, g.en, g.ko].some(same)) best = items.length
      items.push({ kind: 'genre', id: g.id, label: name, sub: g.ko ?? (g.ja ? g.en : null), count: g.works })
    }

    // 제작사·레이블·시리즈
    if ([...t].length >= 2) {
      for (const kind of ['maker', 'label', 'series'] as const) {
        const rows = this.db
          .prepare(
            `SELECT * FROM ${kind} WHERE ${likes.map(() => "ja LIKE ? ESCAPE '\\' OR en LIKE ? ESCAPE '\\'").join(' OR ')} ORDER BY works DESC LIMIT ${kind === 'series' ? 4 : 3}`,
          )
          .all(...likes.flatMap((like) => [like, like])) as Row[]
        for (const r of rows) {
          const ja = r.ja as string | null
          const en = r.en as string | null
          if (best < 0 && [ja, en].some(same)) best = items.length
          items.push({ kind, id: Number(r.id), label: ja ?? en ?? `#${r.id}`, sub: ja && en && ja !== en ? en : null, count: Number(r.works) })
        }
      }
    }

    // 따옴표로 감싸 보내야 숫자·품번 모양 글자도 제목에서만 찾는다.
    const bare = t.replace(/^"(.*)"$/, '$1')
    items.push({ kind: 'text', label: `제목에서 "${bare}" 찾기`, value: `"${bare}"` })
    if (best < 0) best = items.length - 1
    return { items, best }
  }
}
