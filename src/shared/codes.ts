// 품번 처리. 앱 어디서나 같은 형식(ShowCover와 같은 "SSIS-001")으로 맞춘다.
//  - 숫자는 앞의 0을 떼고 3자리로 채운다: SSIS-0001 → SSIS-001, STARS-1234 → STARS-1234
//  - 앞에 붙은 유통 번호는 뗀다: 300MIUM-001 → MIUM-001, 3DSVR-1056 → DSVR-1056
//  - 같은 작품의 판본 표시는 뗀다: ABF-005BOD(블루레이), BSHD-014DOD → 기본 품번
import { ALL_ITEMS, IS_VR_VIDEO, MGS_COVER_ITEMS, PRESTIGE_ITEMS } from './coverRules'

export interface CodeParts {
  /** SSIS-001 */
  code: string
  /** SSIS */
  prefix: string
  /** 1 */
  num: number
  /** 번호 뒤 영문 (AOZ-301Z의 Z). 판본 표시는 빠진다. */
  suffix: string
}

/** 같은 작품의 다른 판본(DVD 주문 생산, 블루레이, 특전판, 다운로드판)이라 기본 품번으로 합치는 접미사 */
const EDITION_SUFFIX = /^(?:DOD|RDOD|BOD|TK\d?|BTK|DL)$/

export function cleanText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[‐-―−－]/g, '-')
}

function make(prefix: string, digits: string, suffix: string): CodeParts | null {
  const num = Number(digits)
  if (!Number.isSafeInteger(num)) return null
  const p = prefix.toUpperCase()
  let s = suffix.toUpperCase()
  if (EDITION_SUFFIX.test(s)) s = ''
  return { code: `${p}-${String(num).padStart(3, '0')}${s}`, prefix: p, num, suffix: s }
}

/**
 * 품번 하나를 해석한다. 하이픈이 없어도 된다 (ssis001, 4SSIS001).
 * 해석할 수 없으면 null.
 */
export function parseCode(value: unknown): CodeParts | null {
  const s = cleanText(value).trim().toUpperCase()
  if (!s) return null
  const hyphen = /^\d{0,5}([A-Z][A-Z0-9]*?)\s*-\s*(\d{1,7})([A-Z]{0,4}\d?)$/.exec(s)
  if (hyphen) return make(hyphen[1], hyphen[2], hyphen[3])
  const plain = /^\d{0,5}([A-Z]+)(\d{1,7})([A-Z]{0,4}\d?)$/.exec(s)
  if (plain) return make(plain[1], plain[2], plain[3])
  // FANZA 한정판처럼 계열 앞에 "글자+숫자" 표시가 붙은 것: D7YMDD502 → D7YMDD-502 (하이픈이 있으면 위에서 이미 읽는다)
  const marked = EDITION_MARKED.exec(s)
  if (marked) return make(marked[1], marked[2], marked[3])
  // "R-SDMT-115"처럼 앞뒤에 다른 표시가 붙은 경우 안에서 찾는다.
  const inner = new RegExp(CODE_IN_TEXT.source, 'i').exec(s)
  return inner ? make(inner[1], inner[2], inner[3]) : null
}

/** 글 속의 품번. 계열은 두 글자 이상이고 하이픈이 있어야 한다 (일반 단어와 섞이지 않게). */
const CODE_IN_TEXT = /(?<![A-Za-z0-9])\d{0,5}([A-Za-z][A-Za-z0-9]{1,11}?)\s*-\s*(\d{1,7})([A-Za-z]{0,3})(?![A-Za-z0-9])/g

/** 붙여 넣은 글에서 품번을 모두 찾는다 (순서 유지, 중복 제거). */
export function findCodes(value: unknown): string[] {
  const out = new Set<string>()
  for (const m of cleanText(value).matchAll(CODE_IN_TEXT)) {
    const p = make(m[1], m[2], m[3])
    if (p) out.add(p.code)
  }
  return [...out]
}

/**
 * 계열 앞에 한정판 표시(D1~D9, K9, KA9, C9, E1 …)가 붙은 하이픈 없는 품번: D7YMDD502, K9SNOS355.
 * r18.dev의 dvd_id(D2GVH-595, K9SSIS-853)처럼 표시까지 계열로 본다. 표시의 숫자는 두 자리까지.
 */
const EDITION_MARKED = /^\d{0,5}([A-Z]{1,2}\d{1,2}[A-Z]{2,})(\d{1,7})([A-Z]{0,4}|[A-Z]{1,4}\d)$/

/**
 * DMM content_id에서 품번을 만든다: 1stars00100 → STARS-100, h_227jump02175 → JUMP-2175,
 * d7ymdd502 → D7YMDD-502 (한정판 표시), 1ang014tk1 → ANG-014 (특전판 표시 TK1은 뗀다)
 */
export function codeFromCid(cid: string): CodeParts | null {
  let s = cid.toLowerCase().replace(/_m$/, '')
  s = s.replace(/^[hn]_\d+/, '').replace(/^\d+/, '')
  // Prestige 특전판: tktabf356 → abf356
  s = s.replace(/^[fz]?tkt(?=[a-z]{2,}\d)/, '')
  // 끝의 숫자는 글자 뒤에만 (tk1). 숫자만 길게 이어진 것(d70100001)을 번호와 접미사로 쪼개지 않는다.
  const m = /^([a-z]+)(\d{1,7})([a-z]{0,4}|[a-z]{1,4}\d)$/.exec(s) ?? EDITION_MARKED.exec(s.toUpperCase())
  return m ? make(m[1], m[2], m[3]) : null
}

/** 덤프의 dvd_id(없으면 content_id)로 작품 품번을 정한다. */
export function catalogCode(dvdId: string | null, cid: string): CodeParts {
  return (dvdId ? parseCode(dvdId) : null) ?? codeFromCid(cid) ?? { code: cid.toUpperCase(), prefix: cid.toUpperCase().replace(/[^A-Z]/g, '') || 'X', num: 0, suffix: '' }
}

/** SSIS-001~050, SSIS-1~SSIS-50, ssis 1~50 같은 범위. 너무 넓으면 limit에서 자른다. */
export function parseRange(value: unknown, limit = 1000): { prefix: string; from: number; to: number; codes: string[]; truncated: boolean } | null {
  const s = cleanText(value)
    .trim()
    .toUpperCase()
    .replace(/[〜～]/g, '~')
  const m = /^\d{0,5}([A-Z][A-Z0-9]*?)\s*-?\s*(\d{1,7})\s*~\s*(?:\d{0,5}\1\s*-?\s*)?(\d{1,7})$/.exec(s)
  if (!m) return null
  let from = Number(m[2])
  let to = Number(m[3])
  if (from > to) [from, to] = [to, from]
  const truncated = to - from + 1 > limit
  if (truncated) to = from + limit - 1
  const codes: string[] = []
  for (let n = from; n <= to; n++) codes.push(`${m[1]}-${String(n).padStart(3, '0')}`)
  return { prefix: m[1], from, to, codes, truncated }
}

/** 계열만 쓴 검색어: "SSIS", "ssis-", "300MIUM" */
export function parsePrefix(value: unknown): string | null {
  const m = /^\d{0,5}([A-Z][A-Z0-9]{0,11}?)-?$/.exec(cleanText(value).trim().toUpperCase())
  return m && /[A-Z]{2,}/.test(m[1]) ? m[1] : null
}

// ---------- 데이터에 없는 품번의 표지 주소 후보 (ShowCover core.js makeImageURLs 이식) ----------

function exactMatch(pattern: RegExp, maker: string): boolean {
  return new RegExp(`^(?:${pattern.source})$`, pattern.flags.replace(/[gy]/g, '')).test(maker)
}

function matchingPrefixes(maker: string): string[] {
  return Object.keys(ALL_ITEMS).filter((key) => key && exactMatch(ALL_ITEMS[key], maker))
}

function isPrestige(maker: string): boolean {
  return Object.values(PRESTIGE_ITEMS).some((pattern) => exactMatch(pattern, maker))
}

/** 품번으로 만들 수 있는 표지 주소 후보. deep이면 대체 접두어를 더 넓게 넣는다. */
export function makeImageURLs(value: unknown, deep = false): string[] {
  const parsed = parseCode(value)
  if (!parsed) return []
  const maker = parsed.prefix.toLowerCase()
  const suffix = parsed.suffix.toLowerCase()
  const digits = String(parsed.num).padStart(3, '0')
  const num = digits + suffix
  const raw = String(parsed.num) + suffix
  const padded = digits.padStart(5, '0') + suffix
  // 영문 접미사가 있는 옛 주소는 숫자와 접미사를 함께 패딩하기도 한다.
  const numberCases = (n: string) => (suffix ? [n, n.toUpperCase()] : [n])
  const numbers = [...new Set([num, raw, padded, num.padStart(5, '0')].flatMap(numberCases))]
  const prefixes = matchingPrefixes(maker)
  const cids = new Set<string>()
  if (isPrestige(maker)) cids.add(`118${maker}${num}r`)
  // 모든 등록 매핑의 우선 후보를 먼저 둬서 대체 매핑이 묻히지 않게 한다.
  for (const key of prefixes) cids.add(`${key}${maker}${key === 'h_139' ? num + 'r' : key.startsWith('h_') ? padded : num}`)
  if (!prefixes.length && !isPrestige(maker)) cids.add(maker + padded)
  const priority = [...cids]
  if (isPrestige(maker)) {
    for (const n of numbers) {
      cids.add(`118${maker}${n}`)
      cids.add(`118${maker}${n}r`)
    }
  }
  for (const key of prefixes) {
    for (const n of numbers) {
      cids.add(`${key}${maker}${n}`)
      cids.add(`${key}${maker}${n}r`)
    }
  }
  for (const n of [padded, ...numbers]) {
    cids.add(maker + n)
    cids.add(maker + n + 'r')
  }
  if (!prefixes.length || prefixes.some((key) => !key.startsWith('h_'))) {
    for (const key of ['1', '2', '12', '13', '18', '24', '36', '55', '84']) for (const n of numbers) cids.add(`${key}${maker}${n}`)
  }
  if (!prefixes.length) {
    for (const key of ['h_086', 'h_254', 'h_346', 'h_237', 'h_127', 'h_706', 'h_244', 'h_687', 'h_1127']) {
      for (const n of new Set([padded, num.padStart(5, '0')].flatMap(numberCases))) cids.add(`${key}${maker}${n}`)
    }
  }
  const paths = ['mono/movie', 'mono/movie/adult', 'digital/video']
  const urls = new Set<string>()
  const mgs = MGS_COVER_ITEMS[maker]
  if (mgs) urls.add(`https://image.mgstage.com/images/${mgs.studio}/${mgs.series}/${num}/pb_e_${mgs.series}-${num}.jpg`)
  const add = (cid: string, host: string, directory: string) => urls.add(`https://${host}/${directory}/${cid}/${cid}pl.jpg`)
  const hosts = ['pics.dmm.co.jp', 'pics.dmm.com']
  // 한 도메인이 실패해도 다른 도메인의 원본을 먼저 확인한다.
  for (const cid of priority) for (const host of hosts) add(cid, host, 'mono/movie')
  for (const cid of priority) for (const dir of paths.slice(1)) for (const host of hosts) add(cid, host, dir)
  for (const cid of cids) for (const host of hosts) add(cid, host, 'mono/movie')
  for (const cid of cids) for (const dir of paths.slice(1)) for (const host of hosts) add(cid, host, dir)
  if (deep) {
    const fallback = ['1', '2', '12', '13', '18', '24', '36', '55', '84', 'h_086', 'h_254', 'h_346', 'h_237', 'h_127', 'h_706', 'h_244', 'h_687', 'h_1127']
    for (const key of fallback) {
      for (const n of numbers) {
        for (const dir of paths) {
          for (const host of hosts) {
            add(`${key}${maker}${n}`, host, dir)
            add(`${key}${maker}${n}r`, host, dir)
          }
        }
      }
    }
  }
  return [...urls]
}

export function isVR(value: unknown): boolean {
  const parsed = parseCode(value)
  return !!parsed && (IS_VR_VIDEO.includes(parsed.prefix.toLowerCase()) || /vr/i.test(parsed.prefix))
}

/** 저장 파일 이름: SSIS-001_cover_800x538.jpg */
export function coverFileName(code: string, width: number, height: number, ext = 'jpg'): string {
  const safe =
    cleanText(code)
      .toUpperCase()
      .replace(/[^A-Z0-9_-]+/g, '_')
      .replace(/^[_-]+|[_-]+$/g, '')
      .slice(0, 64) || 'cover'
  const size = Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 ? `_${width}x${height}` : ''
  return `${safe}_cover${size}.${ext}`
}
