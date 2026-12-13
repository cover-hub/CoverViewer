// 품번 없는 영상을 보기 좋게: 파일 이름을 화면에서만 다듬고(사이트 꼬리·브라우저 사본 번호를 떼고 채널을 가른다),
// 이름 낱말 칩·길이·가로세로 거르기·폴더 카드 묶음을 만든다. 파일 이름은 바꾸지 않는다 (보이는 글만).
// window.api를 읽지 않는 순수 모듈이라 단위 테스트가 직접 부른다.
// 사이트 이름은 코드에 적지 않고, 목록의 이름들에서 "제목 - 어떤사이트.com" 모양으로 배운다 (잘린 꼬리 "- Pornh"도 그것으로 알아본다).
import { splitExt, stripRating } from '@shared/rating'
import type { VideoFile } from '@shared/videoTypes'

type NameFile = Pick<VideoFile, 'name'> & Partial<Pick<VideoFile, 'dvd' | 'info'>>

/** 목록 전체에서 배운 것: 사이트 꼬리(소문자)와 채널(열쇠 → 보일 이름) */
export interface NameHints {
  sites: ReadonlySet<string>
  channels: ReadonlyMap<string, string>
}

export const EMPTY_HINTS: NameHints = { sites: new Set(), channels: new Map() }

/** 사이트 꼬리로 볼 마지막 조각: 영문·숫자 이름 + 흔한 끝 (com·net …) */
const SITE_SEG = /^[a-z0-9][a-z0-9-]{1,30}\.(?:com|net|org|tv|xxx|co|cc|me|io|xyz|to)$/i
/** 채널 앞에 붙는 설명 낱말 ("Amateur Babe NoFaceGirl" → NoFaceGirl) */
const DESCRIPTOR = /^(?:amateur|babe|couple|fit|real|hd|homemade|pov|4k|porn|by)$/i
/** 이름이 잘렸다고 볼 길이 (브라우저·사이트가 100자 안팎에서 자른다) */
const CUT_LENGTH = 90
const SEP = /\s[-–—]\s/

/** 채널 비교 열쇠: 소문자, 글자·숫자만 ("Carry Light" = "CarryLight") */
export const channelKey = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** 이름(확장자 뺀 것)에서 평점 ㅁ과 브라우저 사본 번호 " (1)"을 뗀다 */
function baseOf(f: NameFile): { base: string; copy: number | null } {
  let base = f.dvd ? f.name : stripRating(splitExt(f.name)[0]).trim()
  const c = /\s?\((\d{1,2})\)$/.exec(base)
  if (c) base = base.slice(0, c.index).trimEnd()
  return { base, copy: c ? Number(c[1]) : null }
}

/** 끝의 사이트 꼬리(" - Pornhub.com", 잘린 " - Pornh", " _ Pornhub", 남은 " -")를 뗀다 */
function stripSite(base: string, sites: ReadonlySet<string>): string {
  const m = /\s[-–—_]\s?([^\s]*)$/.exec(base)
  if (!m) return base
  const tail = m[1].toLowerCase()
  if (!tail) return base.slice(0, m.index).trimEnd()
  for (const s of sites) {
    const bare = s.replace(/\.[a-z]+$/, '')
    // 다 쓴 꼬리, 또는 이름이 잘렸으면 사이트 이름의 앞부분
    if (tail === s || tail === bare || (base.length >= CUT_LENGTH && s.startsWith(tail))) return base.slice(0, m.index).trimEnd()
  }
  return base
}

/** 마지막 조각에서 설명 낱말을 뗀 채널 후보 (1~3 낱말, 30자 이하, 아니면 null) */
function channelCandidate(seg: string): string | null {
  const words = seg.trim().split(/\s+/)
  while (words.length > 1 && DESCRIPTOR.test(words[0])) words.shift()
  const s = words.join(' ')
  if (!s || words.length > 3 || s.length > 30 || DESCRIPTOR.test(s) || /^\d+$/.test(s)) return null
  return s
}

/** 목록의 이름들에서 사이트 꼬리와 채널(두 번 넘게 나온 것, 정보 파일의 채널은 한 번이라도)을 배운다 */
export function nameHints(files: readonly NameFile[]): NameHints {
  const sites = new Set<string>()
  for (const f of files) {
    const parts = baseOf(f).base.split(SEP)
    const last = parts.length > 1 ? parts[parts.length - 1].trim() : ''
    if (SITE_SEG.test(last)) sites.add(last.toLowerCase())
  }
  const seen = new Map<string, Map<string, number>>()
  const add = (name: string, n: number) => {
    const k = channelKey(name)
    if (k.length < 3) return
    const forms = seen.get(k) ?? new Map<string, number>()
    forms.set(name, (forms.get(name) ?? 0) + n)
    seen.set(k, forms)
  }
  for (const f of files) {
    if (f.info?.channel) add(f.info.channel, 2)
    const parts = stripSite(baseOf(f).base, sites).split(SEP)
    if (parts.length < 2) continue
    const c = channelCandidate(parts[parts.length - 1])
    if (c) add(c, 1)
  }
  const channels = new Map<string, string>()
  for (const [k, forms] of seen) {
    const total = [...forms.values()].reduce((a, b) => a + b, 0)
    if (total < 2) continue
    // 가장 많이 쓴 모양으로 보인다 (NoFaceGirl / NoFAceGirl / Nofacegirl)
    channels.set(k, [...forms.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0])
  }
  return { sites, channels }
}

export interface TileTitle {
  /** 보일 제목 */
  title: string
  /** 채널·올린 사람 (모르면 null) */
  channel: string | null
  /** 브라우저가 붙인 사본 번호 " (1)" */
  copy: number | null
}

/** 브라우저가 파일 이름에 못 쓰는 글자(: ?)를 _로 바꾼 것을 읽기 좋게 */
function tidy(s: string): string {
  return (
    s
      .replace(/\s_\s/g, ' · ')
      .replace(/_+(?=\s)/g, ':')
      .replace(/_+$/, '')
      // 끝의 화질 표시 (…_Katekuray_1080p)와 낱말 사이 밑줄
      .replace(/[\s_-]+(?:\d{3,4}p|4k|uhd|fhd|hd)$/i, '')
      .replace(/_/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim()
  )
}

/** 화면에 보일 제목·채널. 정보 파일(.info.json)이 있으면 그 제목·채널이 먼저다 */
export function tileTitle(f: NameFile, hints: NameHints = EMPTY_HINTS): TileTitle {
  const { base, copy } = baseOf(f)
  if (f.dvd) return { title: base, channel: null, copy: null }
  const rest = stripSite(base, hints.sites)
  const parts = rest.split(SEP)
  let title = rest
  let channel: string | null = null
  if (parts.length > 1) {
    const c = channelCandidate(parts[parts.length - 1])
    const known = c ? hints.channels.get(channelKey(c)) : undefined
    if (known) {
      channel = known
      title = parts.slice(0, -1).join(' - ')
    }
  }
  if (!channel) {
    // 제목 끝에 붙은 채널: "… Shower! Amateur LeoLulu"
    const words = rest.split(/\s+/)
    for (let k = Math.min(3, words.length - 1); k >= 1 && !channel; k--) {
      const known = hints.channels.get(channelKey(words.slice(-k).join(' ')))
      if (known) channel = known
    }
  }
  const info = f.info
  return { title: tidy(info?.title || title) || base, channel: info?.channel || channel, copy }
}

/** 세로 영상 (해상도를 알 때만) */
export const isPortrait = (f: Pick<VideoFile, 'width' | 'height'>): boolean => !!f.width && !!f.height && f.height > f.width

export type Shape = 'all' | 'landscape' | 'portrait'
export type LengthBucket = 'all' | 'short' | 'mid' | 'long'
export const LENGTH_LABEL: [LengthBucket, string][] = [
  ['all', '길이 전체'],
  ['short', '5분 미만'],
  ['mid', '5~20분'],
  ['long', '20분 이상'],
]

/** 길이 칸에 드는지 (길이를 모르면 "전체"에만) */
export function inLength(f: Pick<VideoFile, 'duration'>, b: LengthBucket): boolean {
  if (b === 'all') return true
  const d = f.duration
  if (!d) return false
  return b === 'short' ? d < 300 : b === 'mid' ? d >= 300 && d < 1200 : d >= 1200
}

/** 가로·세로 칸에 드는지 (해상도를 모르면 "전체"에만) */
export function inShape(f: Pick<VideoFile, 'width' | 'height'>, s: Shape): boolean {
  if (s === 'all') return true
  if (!f.width || !f.height) return false
  return s === 'portrait' ? f.height > f.width : f.height <= f.width
}

/** 낱말 칩에서 빼는 흔한 낱말 (영어 기능어) */
const STOP = new Set(
  'with your that this from after until have gets when then while into they them what more just like very before about their there were will been being over under than also only some make makes made does doing done want wants here where which would could should cant dont didnt couldnt wont isnt arent ever every each other another again still really much many most next first last time times part video videos'.split(
    ' ',
  ),
)

/** 제목의 낱말 (소문자, 한 파일에 한 번씩). 영문은 4글자 이상, 그 밖의 글자(한글 등)는 2글자 이상 */
export function titleWords(title: string): string[] {
  const out = new Set<string>()
  for (const m of title.toLowerCase().matchAll(/[\p{L}\p{N}']+/gu)) {
    const w = m[0].replace(/^'+|'+$/g, '').replace(/'s$/, '')
    const latin = /^[a-z0-9']+$/.test(w)
    if ((latin ? w.length < 4 : w.length < 2) || STOP.has(w.replace(/'/g, '')) || /^\d+$/.test(w) || /^\d{3,4}p$/.test(w)) continue
    out.add(w)
  }
  return [...out]
}

export interface Chip {
  kind: 'word' | 'channel' | 'tag'
  /** 거를 때 쓰는 값 (낱말: 소문자, 채널: channelKey, 태그: 소문자) */
  key: string
  label: string
  count: number
}

/** 파일 하나가 가진 칩 열쇠들 ("word:creampie", "channel:nofacegirl", "tag:pov") */
export function chipKeys(f: NameFile, hints: NameHints): string[] {
  const t = tileTitle(f, hints)
  const keys = titleWords(t.title).map((w) => `word:${w}`)
  if (t.channel) keys.push(`channel:${channelKey(t.channel)}`)
  for (const c of f.info?.cast ?? []) keys.push(`channel:${channelKey(c)}`)
  for (const tag of f.info?.tags ?? []) keys.push(`tag:${tag.toLowerCase()}`)
  return [...new Set(keys)]
}

/**
 * 지금 목록에서 자주 나오는 칩: 채널(2개 이상)을 먼저, 그다음 태그·낱말 (minCount개 이상, 많은 순, 최대 max개).
 * keysOf는 파일의 chipKeys (부르는 쪽이 한 번만 계산해 넘긴다)
 */
export function topChips<T>(files: readonly T[], keysOf: (f: T) => string[], hints: NameHints, labelOf: (key: string) => string | null, max = 30, minCount = 3): Chip[] {
  const count = new Map<string, number>()
  for (const f of files) for (const k of keysOf(f)) count.set(k, (count.get(k) ?? 0) + 1)
  const chips: Chip[] = []
  for (const [k, n] of count) {
    const [kind, key] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)] as [Chip['kind'], string]
    if (n < (kind === 'channel' ? 2 : minCount) || n === files.length) continue
    const label = kind === 'channel' ? (hints.channels.get(key) ?? labelOf(k) ?? key) : (labelOf(k) ?? key)
    chips.push({ kind, key, label, count: n })
  }
  const rank = { channel: 0, tag: 1, word: 2 } as const
  return chips.sort((a, b) => rank[a.kind] - rank[b.kind] || b.count - a.count || a.label.localeCompare(b.label)).slice(0, max)
}

/** 골라 둔 칩(열쇠 "kind:key")을 모두 가진 파일인지 */
export function hasChips(keys: readonly string[], picked: readonly string[]): boolean {
  return picked.every((p) => keys.includes(p))
}

/** 폴더 카드 하나 */
export interface FolderCard {
  /** "영상 폴더 번호|폴더 경로" */
  key: string
  root: string
  dir: string
  count: number
  unplayed: number
  bytes: number
  /** 카드에 보일 썸네일 파일 (썸네일이 있는 것 먼저, 최대 4개) */
  preview: VideoFile[]
  /** 가장 최근 파일 날짜 (ms) */
  latest: number
  /** 그 폴더의 첫 파일 (위치 글을 만들 때) */
  first: VideoFile
}

export const folderKey = (f: Pick<VideoFile, 'root' | 'dir'>): string => `${f.root}|${f.dir}`

/** 실제 폴더(영상 폴더 + 폴더 경로)마다 카드 하나 (keyOf로 다른 묶음을 줄 수 있다). 순서는 부르는 쪽이 정한다 */
export function folderCards(files: readonly VideoFile[], isPlayed: (f: VideoFile) => boolean, keyOf: (f: VideoFile) => string = folderKey): FolderCard[] {
  const m = new Map<string, FolderCard>()
  for (const f of files) {
    const key = keyOf(f)
    const c = m.get(key) ?? { key, root: f.root, dir: f.dir, count: 0, unplayed: 0, bytes: 0, preview: [], latest: 0, first: f }
    c.count++
    if (!isPlayed(f)) c.unplayed++
    c.bytes += f.size
    c.latest = Math.max(c.latest, f.mtime)
    if (c.preview.length < 4 && f.thumb) c.preview.push(f)
    m.set(key, c)
  }
  return [...m.values()]
}
