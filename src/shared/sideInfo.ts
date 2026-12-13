// 영상 옆 정보 파일(이름.info.json). VideoCatcher가 받을 때 함께 쓰고, yt-dlp의 --write-info-json도 같은 이름·필드다.
// 훑기가 파일을 읽어 여기서 화면에 쓸 값만 골라 자른다 (영상 파일은 열지 않는다. 앱은 이 파일을 쓰거나 고치지 않는다).
import { splitExt, stripRating } from './rating'
import type { VideoSideInfo } from './videoTypes'

/** 이보다 큰 정보 파일은 읽지 않는다 (yt-dlp 파일은 화질 목록 때문에 수백 KB일 수 있다) */
export const SIDE_INFO_MAX_BYTES = 2 * 1024 * 1024
const MAX_TEXT = 200
const MAX_TAGS = 40
const MAX_CAST = 20

/** 영상 이름(확장자 포함) → 짝 정보 파일 이름 (소문자, 평점 ㅁ은 뺀다: 평점을 바꿔도 이어지게) */
export function sideInfoKey(videoName: string): string {
  return `${stripRating(splitExt(videoName)[0]).trim().toLowerCase()}.info.json`
}

/** 정보 파일 이름이면 그 열쇠 (아니면 null) */
export function sideInfoFileKey(fileName: string): string | null {
  if (!/\.info\.json$/i.test(fileName)) return null
  return `${stripRating(fileName.slice(0, -'.info.json'.length)).trim().toLowerCase()}.info.json`
}

const text = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  const s = v.replace(/\s+/g, ' ').trim()
  return s ? s.slice(0, MAX_TEXT) : null
}

const list = (v: unknown, max: number): string[] => {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const x of v) {
    const s = text(typeof x === 'object' && x && 'name' in x ? (x as { name: unknown }).name : x)
    if (!s || s.length > 60 || seen.has(s.toLowerCase())) continue
    seen.add(s.toLowerCase())
    out.push(s)
    if (out.length >= max) break
  }
  return out
}

/** 정보 파일 글 → 화면 값. 알아볼 값이 하나도 없거나 JSON이 아니면 null */
export function parseSideInfo(raw: string): VideoSideInfo | null {
  let j: unknown
  try {
    j = JSON.parse(raw)
  } catch {
    return null
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null
  const o = j as Record<string, unknown>
  const info: VideoSideInfo = {
    title: text(o.title) ?? text(o.fulltitle),
    channel: text(o.uploader) ?? text(o.channel) ?? text(o.creator),
    cast: list(o.cast, MAX_CAST),
    tags: list([...(Array.isArray(o.tags) ? o.tags : []), ...(Array.isArray(o.categories) ? o.categories : [])], MAX_TAGS),
  }
  return info.title || info.channel || info.cast.length || info.tags.length ? info : null
}
