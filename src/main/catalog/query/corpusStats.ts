// 작품 데이터 전체에서 세는 값(총집편·VR 장르, 전체 작품 수, 주제어가 나오는 작품 수)과 제목 주제어 뽑기.
// 비슷한 작품(similar.ts)과 취향 추천(taste.ts)이 함께 쓴다. 센 값은 기억해 두므로 조회마다 따로 만들어 기억도 따로 둔다
// (데이터를 다시 열면 조회와 함께 새로 만든다).
import type { DatabaseSync } from 'node:sqlite'
import { isVrGenre } from '@shared/hideRules'
import { ftsPhrase, type Row } from './sql'

/** 이보다 많은 작품에 나오는 낱말은 주제어로 치지 않는다 (흔한 말) */
export const THEME_MAX_WORKS = 20_000

/** 원제에서만 찾는 FTS 구절 */
export const titlePhrase = (w: string): string => `title_ja : ${ftsPhrase(w)}`

/** 제목에서 주제어 후보: 한자 3~8자, 가타카나 3~10자. 배우 이름(names)은 먼저 뺀다. */
export function titleKeywords(title: string, names: string[]): string[] {
  let t = title
  for (const n of names) if (n.length >= 2) t = t.split(n).join(' ')
  const words = t.match(/[\u4E00-\u9FFF\u3005]{3,8}|[\u30A1-\u30FA\u30FC]{3,10}/g) ?? []
  return [...new Set(words.map((w) => w.replace(/^\u30FC+|\u30FC+$/g, '')).filter((w) => w.length >= 3))]
}

/** 출연 배우의 한자 이름을 낱말로 나눈다 (titleKeywords에서 뺄 이름) */
export function castNames(cast: Row[]): string[] {
  return cast.flatMap((a) => String(a.kanji ?? '').split(/[（）()、,\s]+/))
}

export interface GenreFlags {
  omnibus: Set<number>
  vr: Set<number>
}

export class CorpusStats {
  private flags: GenreFlags | null = null
  private works = 0
  /** 주제어가 나오는 작품 수 */
  private themeCounts = new Map<string, number>()

  constructor(private db: DatabaseSync) {}

  /** 총집편·VR 장르 번호와 전체 작품 수 (처음 한 번만 센다) */
  genreFlags(): GenreFlags {
    if (!this.flags) {
      const pick = (like: string) => new Set((this.db.prepare('SELECT id FROM genre WHERE ja LIKE ?').all(like) as Row[]).map((r) => Number(r.id)))
      const genres = this.db.prepare('SELECT id, ja FROM genre').all() as Row[]
      this.flags = { omnibus: pick('%総集編%'), vr: new Set(genres.filter((r) => isVrGenre(String(r.ja ?? ''))).map((r) => Number(r.id))) }
      this.works = Number((this.db.prepare('SELECT COUNT(*) n FROM work').get() as { n: number }).n)
    }
    return this.flags
  }

  /** 전체 작품 수 (genreFlags()를 부르기 전에는 0) */
  get total(): number {
    return this.works
  }

  themeCount(word: string): number {
    let n = this.themeCounts.get(word)
    if (n === undefined) {
      n = Number((this.db.prepare('SELECT COUNT(*) n FROM work_fts WHERE work_fts MATCH ?').get(titlePhrase(word)) as { n: number }).n)
      if (this.themeCounts.size > 5000) this.themeCounts.clear()
      this.themeCounts.set(word, n)
    }
    return n
  }
}
