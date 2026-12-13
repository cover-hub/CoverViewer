// 영상 파일 이름에서 품번 후보 찾기. 후보가 작품 데이터에 있는지는 부르는 쪽이 확인한다.
// 실제 이름 모양 (2026-10-11 바탕 화면·외장하드 3,375개 확인):
//   site800.com@SSIS-001, SSNI-674(1080P)@18P2P, [Abc.la]abp-721cd1, ssis001, YMDD935A,
//   EPORNER.COM - [..] I.P.X-997 - …, FC2-PPV-1234567, 3xplanet_Caribbeancom_010124-001
import { cleanText, findCodes, parseCode } from './codes'
import { stripRating } from './rating'

/**
 * code: 하이픈 있는 보통 품번, plain: 하이픈 없음 (검수), dotted: 글자 사이 점 (검수),
 * fc2: FC2 (데이터 밖), uncensored: 무수정 계열 (데이터 밖)
 */
export type NameHow = 'code' | 'plain' | 'dotted' | 'fc2' | 'uncensored'

export interface NameHit {
  code: string
  how: NameHow
  /** 분할 번호 (cd1, part2, 끝의 A·B) */
  part: number | null
}

export const VIDEO_EXT = /\.(mp4|mkv|avi|wmv|mov|ts|m4v|webm|flv|rmvb|rm|mpg|mpeg|m2ts|mts|vob|asf|divx|3gp|ogv)$/i
export const SUBTITLE_EXT = /\.(srt|smi|ass|ssa|vtt|sub|idx|sup)$/i
/** 받는 중인 파일 (토렌트·브라우저) */
export const PARTIAL_EXT = /\.(!qb|part|parts|crdownload|bc!|!ut|tmp|download|opdownload)$/i

/** 품번 앞뒤의 화질 표시. 품번과 붙어 있으면 찾기를 방해한다: SSNI-674(1080P)@18P2P */
const QUALITY = /[([]\s*(?:FHD|HD|SD|4K|UHD|2160P|1080P|720P|480P|60FPS|H\.?26[45]|HEVC|X26[45])\s*[)\]]/gi
/** 분할 표시: abp-721cd1, SSIS-001-part2, SSIS-001 pt.1 */
const PART_MARK = /(?<=\d)[\s_-]?(?:cd|part|pt|disc|disk)[\s_.-]?(\d{1,2})(?![0-9])/gi
const FC2 = /FC2[\s_-]*(?:PPV)?[\s_-]*(\d{5,8})(?![0-9])/i
const UNCENSORED_STUDIO: [RegExp, string][] = [
  [/carib(?:bean)?(?:com)?pr/i, 'CARIBPR'],
  [/carib/i, 'CARIB'],
  [/1pondo|ippondo/i, '1PONDO'],
  [/10musume/i, '10MUSUME'],
  [/pacopacomama|paco/i, 'PACO'],
]
const UNCENSORED_DATE = /(?<![0-9])(\d{6})[-_](\d{2,3})(?![0-9])/

/** 앞의 사이트 주소 (site800.com@, site2048.com-, 4k999.com@). 주소에는 영문·숫자·점만 (품번 찾기와 품번 이름으로 바꾸기의 꼬리표 찾기가 함께 쓴다) */
export const SITE_PREFIX = /^[a-z0-9]+(?:\.[a-z0-9]+)*\.(?:com|net|org|cc|tv|xyz|la|me|vip|club|info|top|io|co)[@_\-\s]/i

function prepare(base: string): { text: string; part: number | null } {
  let part: number | null = null
  const text = cleanText(base)
    // 앞의 사이트 주소 (site800.com@, site2048.com-): 그 안의 글자(hhd800, com-0202)를 품번으로 읽지 않게
    // (주소에는 영문·숫자·점만: IPX-487_site000.com_ 처럼 품번이 앞에 오면 지우지 않는다)
    .replace(SITE_PREFIX, ' ')
    .replace(QUALITY, ' ')
    .replace(PART_MARK, (_m, n: string) => {
      part ??= Number(n)
      return ' '
    })
  return { text, part }
}

/** 품번 바로 뒤의 분할 표시: SSIS-001-1, SSIS-001_2 (자막 표시 -C 다음도) */
function trailingPart(text: string, code: string): number | null {
  const p = parseCode(code)
  if (!p) return null
  const re = new RegExp(`${p.prefix}[\\s_-]*0*${p.num}(?:-?(?:UC|U|C|CH))?[-_]([1-9])(?![A-Za-z0-9])`, 'i')
  const m = re.exec(text)
  return m ? Number(m[1]) : null
}

/**
 * 이름에서 품번 후보를 찾는다 (믿을 만한 순서).
 * 보통 품번은 접미사 C·UC(자막 표시)와 끝 글자 A·B(분할)를 뗀 것도 함께 내놓는다.
 */
export function nameHits(base: string): NameHit[] {
  // 평점 표시(ㅁㅁ)는 빼고 본다: ㅁㅁsite800.com@SSIS-001의 사이트 주소를 떼고, 평점을 바꿔도 같은 품번이 나오게
  const { text, part } = prepare(stripRating(base))
  const out: NameHit[] = []
  const seen = new Set<string>()
  const add = (code: string, how: NameHow, p: number | null) => {
    if (seen.has(code)) return
    seen.add(code)
    out.push({ code, how, part: p })
  }

  const fc2 = FC2.exec(text)
  if (fc2) {
    // 번호 바로 뒤의 _1·-02는 분할 번호다 (FC2-PPV-1520624_1, [xyz.la]FC2-ppv-437689_01). _1080p처럼 숫자가 이어지면 아니다
    const tail = /^[-_](0?[1-9]|[1-9]\d)(?![0-9])/.exec(text.slice(fc2.index + fc2[0].length))
    add(`FC2-PPV-${fc2[1]}`, 'fc2', part ?? (tail ? Number(tail[1]) : null))
  }

  // 무수정 계열 (작품 데이터에 없다): Carib 010124-001, 1Pondo 021724_001, HEYZO-1234
  const heyzo = /HEYZO[\s_-]*(\d{4})(?![0-9])/i.exec(text)
  if (heyzo) add(`HEYZO-${heyzo[1]}`, 'uncensored', part)
  const studio = UNCENSORED_STUDIO.find(([re]) => re.test(text))
  const date = studio && UNCENSORED_DATE.exec(text)
  if (studio && date) add(`${studio[1]}-${date[1]}-${date[2].padStart(3, '0')}`, 'uncensored', part)

  for (const code of findCodes(text)) {
    const p = part ?? trailingPart(text, code)
    add(code, 'code', p)
    const bare = code.replace(/(?<=\d)(?:UC|U|C|CH)$/, '')
    if (bare !== code) add(bare, 'code', p)
    const ab = /(?<=\d)([AB])$/.exec(code)
    if (ab) add(code.slice(0, -1), 'code', p ?? (ab[1] === 'A' ? 1 : 2))
    // 붙어 있는 화질 표시: miae-092FHD, pppd-00543hhb
    const q = code.replace(/(?<=\d)(?:FHD|HD|SD|HHB)$/, '')
    if (q !== code) add(q, 'code', p)
  }

  // 글자 사이에 점: I.P.X-997, I.P X-762, I.P.Z.Z 244 (일부러 바꿔 쓴 이름)
  for (const m of text.matchAll(/(?<![A-Za-z0-9])([A-Za-z](?:[.\s]{1,2}[A-Za-z]){1,5})\s*[-.\s]?\s*(\d{2,5})(?![0-9])/g)) {
    if (!m[1].includes('.')) continue
    const c = parseCode(`${m[1].replace(/[.\s]/g, '')}-${m[2]}`)
    if (c) add(c.code, 'dotted', part)
  }

  // 하이픈 없음: ssis001, 4ssis001, SSIS00001, YMDD935A, 0719miae092FHD(날짜+품번+화질), pppd00543hhb
  for (const m of text.matchAll(/(?<![A-Za-z0-9])\d{0,4}([A-Za-z]{2,8})[\s_]?(\d{2,5})(?:F?HD|SD|4K|HHB\d?|([AB]))?(?![A-Za-z0-9])/gi)) {
    const c = parseCode(`${m[1]}-${m[2]}`)
    if (c) add(c.code, 'plain', part ?? (m[3] ? (m[3].toUpperCase() === 'A' ? 1 : 2) : null))
  }

  return out
}

/** MGS에서만 파는 아마추어 계열 (259LUXU, SIRO 등). DMM 작품 데이터에 없거나 번호가 빠져 있다. */
const MGS_SERIES = /^(LUXU|SIRO|GANA|ARA|MAAN|NTK|DCV|ENDX|KIRAY|SCUTE|STCV|JAC|HMDN)$/

export function isMgsSeries(prefix: string): boolean {
  return MGS_SERIES.test(prefix.toUpperCase())
}

/**
 * DMM 밖 품번 (FC2·무수정·MGS 아마추어). 작품 데이터에 없으면 표지를 DMM에서 찾지 않고
 * (헛된 요청을 줄인다) 장면 썸네일을 쓴다.
 */
export function isNonDmmCode(code: string | null): boolean {
  return !!code && (/^(FC2-PPV|HEYZO|CARIBPR|CARIB|1PONDO|10MUSUME|PACO)-/.test(code) || isMgsSeries(code.split('-')[0]))
}

/** 파일 이름에 배우 이름이 들어 있는지 (로마자는 4글자 이상 단어, 한자는 2글자 이상) */
export function mentionsName(base: string, names: string[]): boolean {
  const text = cleanText(base).toLowerCase()
  const words = new Set(text.split(/[^a-z]+/).filter(Boolean))
  for (const name of names) {
    const n = cleanText(name).trim()
    if (!n) continue
    if (/[a-z]/i.test(n)) {
      if (
        n
          .toLowerCase()
          .split(/[^a-z]+/)
          .some((w) => w.length >= 4 && words.has(w))
      )
        return true
    } else if (n.replace(/\s/g, '').length >= 2 && text.replace(/\s/g, '').includes(n.replace(/\s/g, ''))) return true
  }
  return false
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * 이름 속 품번 부분만 바르게 고친다. 앞뒤 글자·대소문자·앞자리 0은 그대로 둔다.
 *   0719miae092FHD → 0719miae-092FHD, abp408.Uncen → abp-408.Uncen,
 *   EPORNER.COM - I.P.X-997 - 이름 → EPORNER.COM - IPX-997 - 이름, I.P.Z.Z 244 → IPZZ-244
 * 이름에서 그 품번을 찾지 못했거나 이미 맞으면 null.
 */
export function fixCodeInName(base: string, code: string): string | null {
  const p = parseCode(code)
  if (!p || !/^[A-Z]+$/.test(p.prefix)) return null
  const num = `0*${p.num}`
  const patterns: [RegExp, (m: RegExpExecArray) => string][] = [
    // 하이픈 없음 (사이에 공백·밑줄이 있어도): miae092, ABP 462, abp_408
    [new RegExp(`(?<![A-Za-z])(${escapeRe(p.prefix)})[\\s_]?(${num})(?![0-9])`, 'i'), (m) => `${m[1]}-${m[2]}`],
    // 글자 사이에 점·공백: I.P.X-997, I.P X-762, I.P.Z.Z 244
    [new RegExp(`(?<![A-Za-z0-9])(${[...p.prefix].map(escapeRe).join('[.\\s]{1,2}')})\\s*[-.\\s]?\\s*(${num})(?![0-9])`, 'i'), (m) => `${m[1].replace(/[.\s]/g, '')}-${m[2]}`],
  ]
  for (const [re, fix] of patterns) {
    const m = re.exec(base)
    if (!m) continue
    const fixed = base.slice(0, m.index) + fix(m) + base.slice(m.index + m[0].length)
    if (fixed !== base) return fixed
  }
  return null
}

/**
 * 폴더의 파일 이름들(names) 가운데 영상 videoName(확장자 포함)의 자막.
 * 이름이 더 긴 다른 영상의 자막은 뺀다: SSIS-001.FHD.srt는 SSIS-001.mp4가 아니라 SSIS-001.FHD.mp4의 것이다.
 */
export function ownSubtitles(videoName: string, names: readonly string[]): string[] {
  const stem = (n: string) => n.replace(/\.[^.]+$/, '')
  const base = stem(videoName)
  const lower = base.toLowerCase()
  const longer = names
    .filter((n) => VIDEO_EXT.test(n) && n !== videoName)
    .map(stem)
    .filter((b) => b.length > base.length && b.toLowerCase().startsWith(lower))
  return names.filter((n) => isCompanion(base, n) && !longer.some((b) => isCompanion(b, n)))
}

/** 영상 이름(확장자 뺀 것)에 딸린 자막인지: 이름.srt, 이름.ko.srt, 이름.chs.ass */
export function isCompanion(videoBase: string, file: string): boolean {
  if (!SUBTITLE_EXT.test(file)) return false
  const lower = file.toLowerCase()
  const base = videoBase.toLowerCase()
  if (!lower.startsWith(base)) return false
  const rest = lower.slice(base.length)
  return /^(?:\.[a-z0-9_-]{1,12})?\.[a-z0-9]{2,4}$/.test(rest)
}
