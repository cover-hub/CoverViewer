// 덤프의 COPY 표마다 줄을 받아 넣는 처리기와 값 풀기. importer.ts가 줄을 나눠 넘긴다.
// 줄마다 불리는 곳이라 처리기는 표마다 한 번만 만들고, 줄 하나에 await나 새 객체를 더하지 않는다.
import type { StatementSync } from 'node:sqlite'
import { catalogCode } from '@shared/codes'
import { personLooseKeys } from '@shared/kana'

const SERVICE_RANK: Record<string, number> = { digital: 0, mono: 1, rental: 2 }
const FANZA_SITE = '2'

/** COPY 텍스트 형식의 값. \N은 null, 백슬래시 이스케이프를 푼다. */
export function copyValue(s: string | undefined): string | null {
  if (s === undefined || s === '\\N') return null
  if (s.indexOf('\\') < 0) return s
  return s.replace(/\\(?:([0-7]{1,3})|x([0-9a-fA-F]{1,2})|(.))/g, (_m, oct?: string, hex?: string, ch?: string) => {
    if (oct) return String.fromCharCode(parseInt(oct, 8))
    if (hex) return String.fromCharCode(parseInt(hex, 16))
    const map: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' }
    return map[ch!] ?? ch!
  })
}

function int(s: string | null): number | null {
  if (s === null) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/** 덤프의 이미지 경로는 "digital/video/ssis00001/ssis00001pl"처럼 서버와 확장자가 빠져 있다. */
export function picUrl(p: string | null): string | null {
  const s = p?.trim()
  if (!s) return null
  if (/^https?:\/\//i.test(s)) return s
  return `https://pics.dmm.co.jp/${s.replace(/^\/+/, '')}${/\.(jpe?g|png|webp|gif)$/i.test(s) ? '' : '.jpg'}`
}

/** 샘플 이미지 주소 첫·끝 장으로 목록 규칙을 만든다: ...jp-1.jpg ~ ...jp-10.jpg → {n:10, f:"...jp-{n}.jpg"} */
export function galleryOf(ffRaw: string | null, flRaw: string | null, tfRaw: string | null, tlRaw: string | null): string | null {
  const [ff, fl, tf, tl] = [ffRaw, flRaw, tfRaw, tlRaw].map(picUrl)
  if (!ff) return null
  const first = /^(.*-)1(\.\w+)$/.exec(ff)
  const last = fl ? /-(\d+)\.\w+$/.exec(fl) : null
  if (first && last && fl === `${first[1]}${last[1]}${first[2]}`) {
    const tfirst = tf ? /^(.*-)1(\.\w+)$/.exec(tf) : null
    return JSON.stringify({ n: Number(last[1]), f: `${first[1]}{n}${first[2]}`, t: tfirst ? `${tfirst[1]}{n}${tfirst[2]}` : null })
  }
  // 규칙을 알 수 없으면 있는 것만 그대로
  const full = [ff, fl].filter((x): x is string => !!x)
  const thumb = [tf, tl].filter((x): x is string => !!x)
  return JSON.stringify({ list: [...new Set(full)], thumbs: [...new Set(thumb)] })
}

/** COPY 줄 하나 (탭으로 나눈 값들) */
export type RowHandler = (v: string[]) => void

/** 가져오기 DB에 미리 만들어 둔 넣기 문장 (importDump가 만든다) */
export interface Stmts {
  actress: StatementSync
  actor: StatementSync
  director: StatementSync
  maker: StatementSync
  label: StatementSync
  series: StatementSync
  genre: StatementSync
  workCode: StatementSync
  rawVideo: StatementSync
  wa: StatementSync
  wm: StatementSync
  wd: StatementSync
  wg: StatementSync
  trailer: StatementSync
  mt: StatementSync
}

/** 표 하나의 처리기: 줄마다 row, 표가 끝나면 end */
export interface TableHandler {
  row: RowHandler
  end?: () => void
}

/** 표 사이에 함께 쓰는 것 (importDump가 만들어 표마다 넘긴다) */
export interface ImportCtx {
  st: Stmts
  /** 품번 → 작품 번호 */
  codeToWork: Map<string, number>
  /** content_id → 작품 번호 */
  cidToWork: Map<string, number>
  /** 원래 장르 번호 → 같은 이름끼리 묶은 장르 번호 */
  genreGroup: Map<number, number>
  /** 덤프 안의 기록 시각을 본다 (가장 늦은 것을 파일 이름에 날짜가 없을 때 데이터 날짜로 쓴다) */
  stamp: (s: string | null) => void
  /** 덤프의 장르 (표가 끝나면 같은 이름끼리 묶어 넣는다) */
  rawGenres: { id: number; ja: string | null; en: string | null }[]
}

/** COPY 표(table, 열 이름 cols)의 처리기. 넣지 않는 표는 null. */
export function tableHandler(ctx: ImportCtx, table: string, cols: string[]): TableHandler | null {
  const { st, codeToWork, cidToWork, genreGroup, stamp, rawGenres } = ctx
  const at = (name: string) => cols.indexOf(name)
  const get = (v: string[], i: number) => (i < 0 ? null : copyValue(v[i]))
  switch (table) {
    case 'derived_actress': {
      const [id, ro, im, kj, kn] = ['id', 'name_romaji', 'image_url', 'name_kanji', 'name_kana'].map(at)
      return {
        row: (v) => {
          const kana = get(v, kn)
          const romaji = get(v, ro)
          st.actress.run(int(get(v, id)), get(v, kj), kana, romaji, get(v, im), personLooseKeys(kana, romaji) || null)
        },
      }
    }
    case 'derived_actor': {
      const [id, kj, kn] = ['id', 'name_kanji', 'name_kana'].map(at)
      return {
        row: (v) => {
          const kana = get(v, kn)
          st.actor.run(int(get(v, id)), get(v, kj), kana, personLooseKeys(kana, null) || null)
        },
      }
    }
    case 'derived_director': {
      const [id, kj, kn, ro] = ['id', 'name_kanji', 'name_kana', 'name_romaji'].map(at)
      return { row: (v) => void st.director.run(int(get(v, id)), get(v, kj), get(v, kn), get(v, ro)) }
    }
    case 'derived_maker':
    case 'derived_label':
    case 'derived_series': {
      const stmt = table === 'derived_maker' ? st.maker : table === 'derived_label' ? st.label : st.series
      const [id, en, ja] = ['id', 'name_en', 'name_ja'].map(at)
      return { row: (v) => void stmt.run(int(get(v, id)), get(v, ja), get(v, en)) }
    }
    case 'derived_category': {
      const [id, en, ja] = ['id', 'name_en', 'name_ja'].map(at)
      return {
        row: (v) => void rawGenres.push({ id: int(get(v, id)) ?? 0, ja: get(v, ja), en: get(v, en) }),
        // 같은 이름의 장르(巨乳가 번호 3개 등)는 가장 작은 번호 하나로 묶는다.
        end: () => {
          const byName = new Map<string, { id: number; ja: string | null; en: string | null }>()
          for (const g of rawGenres.sort((a, b) => a.id - b.id)) {
            const key = (g.ja ?? g.en ?? String(g.id)).trim()
            const first = byName.get(key)
            if (first) {
              genreGroup.set(g.id, first.id)
              if (!first.en && g.en) first.en = g.en
            } else {
              byName.set(key, { ...g })
              genreGroup.set(g.id, g.id)
            }
          }
          for (const g of byName.values()) st.genre.run(g.id, g.ja, g.en)
        },
      }
    }
    case 'derived_video': {
      const c = Object.fromEntries(
        // prettier-ignore
        [
          'content_id', 'dvd_id', 'title_en', 'title_ja', 'comment_en', 'runtime_mins', 'release_date', 'sample_url', 'maker_id',
          'label_id', 'series_id', 'jacket_full_url', 'jacket_thumb_url', 'gallery_full_first', 'gallery_full_last',
          'gallery_thumb_first', 'gallery_thumb_last', 'site_id', 'service_code',
        ].map((n) => [n, at(n)]),
      )
      return {
        row: (v) => {
          const service = get(v, c.service_code) ?? ''
          if (get(v, c.site_id) !== FANZA_SITE || !(service in SERVICE_RANK)) return
          const cid = get(v, c.content_id)
          if (!cid) return
          const dvd = get(v, c.dvd_id)
          const parts = catalogCode(dvd, cid)
          let wid = codeToWork.get(parts.code)
          if (wid === undefined) {
            wid = codeToWork.size + 1
            codeToWork.set(parts.code, wid)
            st.workCode.run(wid, parts.code, parts.prefix, parts.num)
          }
          cidToWork.set(cid, wid)
          // 같은 품번 안에서: 배포판 > DVD > 렌탈, 판본 표시·유통 번호가 없는 것 우선
          // (dvd_id가 없는 특전판 1nhdtc266tk3도 cid 끝의 tk로 알아본다)
          const edition = (dvd && /(?:DOD|BOD|TK\d?|BTK|DL)$/i.test(dvd)) || /^\d*[fz]?tkt/.test(cid) || /\dtk\d?$/.test(cid) ? 1 : 0
          const rank = SERVICE_RANK[service] * 4 + edition * 2 + (dvd && /^\d/.test(dvd) ? 1 : 0)
          const sample = get(v, c.sample_url)
          st.rawVideo.run(
            wid,
            rank,
            cid,
            service,
            get(v, c.title_ja),
            get(v, c.title_en),
            get(v, c.comment_en),
            int(get(v, c.runtime_mins)),
            get(v, c.release_date),
            int(get(v, c.maker_id)),
            int(get(v, c.label_id)),
            int(get(v, c.series_id)),
            picUrl(get(v, c.jacket_full_url)),
            picUrl(get(v, c.jacket_thumb_url)),
            galleryOf(get(v, c.gallery_full_first), get(v, c.gallery_full_last), get(v, c.gallery_thumb_first), get(v, c.gallery_thumb_last)),
            sample && /\.mp4$/i.test(sample) ? sample : null,
          )
        },
      }
    }
    case 'derived_video_actress':
    case 'derived_video_actor': {
      const actress = table === 'derived_video_actress'
      const [cid, pid, ord] = ['content_id', actress ? 'actress_id' : 'actor_id', 'ordinality'].map(at)
      const stmt = actress ? st.wa : st.wm
      return {
        row: (v) => {
          const wid = cidToWork.get(get(v, cid) ?? '')
          if (wid !== undefined) stmt.run(wid, int(get(v, pid)), int(get(v, ord)))
        },
      }
    }
    case 'derived_video_director': {
      const [cid, did] = ['content_id', 'director_id'].map(at)
      return {
        row: (v) => {
          const wid = cidToWork.get(get(v, cid) ?? '')
          if (wid !== undefined) st.wd.run(wid, int(get(v, did)))
        },
      }
    }
    case 'derived_video_category': {
      const [cid, gid] = ['content_id', 'category_id'].map(at)
      return {
        row: (v) => {
          const wid = cidToWork.get(get(v, cid) ?? '')
          if (wid === undefined) return
          const id = int(get(v, gid)) ?? 0
          st.wg.run(wid, genreGroup.get(id) ?? id)
        },
      }
    }
    case 'machine_translation': {
      const [src, dst, ts] = ['source_ja', 'target_en', 'timestamp'].map(at)
      return {
        row: (v) => {
          stamp(get(v, ts))
          st.mt.run(get(v, src), get(v, dst))
        },
      }
    }
    case 'source_dmm_trailer': {
      const [cid, url, ts] = ['content_id', 'url', 'timestamp'].map(at)
      return {
        row: (v) => {
          stamp(get(v, ts))
          const u = get(v, url)
          const c = get(v, cid) ?? ''
          const wid = cidToWork.get(c)
          if (u && wid !== undefined && /\.mp4$/i.test(u)) st.trailer.run(wid, c, u)
        },
      }
    }
    default:
      return null
  }
}
