// 품번 이름으로 바꾸기의 새 이름 (순수 함수, 파일을 읽지 않는다). 소유자 결정 2026-10-17:
// 새 이름 = 정식 품번 + 분할 표시(" cd2") + 판본 꼬리표 + 평점 ㅁ(원래 자리·띄어쓰기 그대로) + 확장자. 그 밖의 글자는 모두 뺀다.
//   site.com@miae092fhd ㅁㅁ.mp4 → MIAE-092 ㅁㅁ.mp4, SSIS-001-C_cd2.mkv → SSIS-001 cd2-C.mkv, ㅁㅁsite800.com@SSIS-001.mp4 → ㅁㅁSSIS-001.mp4
// 판본 꼬리표 (소유자 결정 2026-10-17): 중국어 자막 -C → "-C" (분할이 있으면 " cd2-C"), 무수정·유출(uncensored·Uncen·leaked·無修正·流出·Mosaic Removed …,
// 품번 바로 뒤 -U·-UC) → " UC", LTX(-LTX·[LTX模型破解], 소유자 결정 2026-11-04) → " LTX", 4K(화질 표시만, 4k999.com@ 같은 사이트 이름은 아님) → " 4K",
// 한글 자막판(자막) → " 자막". 이 순서로 붙인다. AI·nyap2p·쏘걸 표시는 남기지 않는다 (소유자 결정 2026-12-26).
// 분할 표시는 훑기가 다시 알아보는 모양 하나(" cd2", @shared/videoNames의 PART_MARK)로 맞춘다. 꼬리표는 분할 표시 뒤에 둔다
// (" UC cd2"처럼 앞에 두면 훑기가 cd2를 숫자 바로 뒤로 보지 못해 분할을 잃는다). 바꾼 이름은 훑기(nameHits)가 같은 품번·같은 분할 번호로 다시 읽고
// 다른 품번 모양이 없어야 하며 (sameCodeAgain·otherCodes), 못 읽으면 부르는 쪽(codeNames.ts)이 바꾸지 않는다.
// 검수·직접 지정의 이름 바꾸기는 지금처럼 품번 부분만 고친다 (@shared/videoNames의 fixCodeInName). 이 파일은 그 길에 쓰지 않는다.
import { cleanText, parseCode } from '@shared/codes'
import { ratingParts, splitExt, stripRating } from '@shared/rating'
import { nameHits, SITE_PREFIX } from '@shared/videoNames'

/**
 * 품번과 떨어진 분할 표시: SSIS-001-C_cd2, 위 폴더가 품번인 폴더의 cd1.mp4, 작품 이름 part2.
 * 훑기의 분할 표시(PART_MARK)는 숫자 바로 뒤만 보므로 그것으로 못 찾은 것을 여기서 찾는다. 앞이 영문이면 아니다 (Apartment2, IPT-123).
 */
const LOOSE_PART = /(?<![A-Za-z])(?:cd|part|pt|disc|disk)[\s_.-]?(\d{1,2})(?![0-9])/i

/** 무수정·유출 표시 (품번 자리를 지운 나머지에서). 새 이름의 " UC"도 다시 읽는다 */
const UNCENSORED = /(?<![A-Za-z])(?:uncen(?:sored)?|leak(?:ed|ing)?|UC)(?![A-Za-z])|無修正|無碼|无码|流出|破解|mosaic[\s_-]*(?:removed|reduc\w*)|reduc(?:ing|ed)[\s_-]*mosaic/i
/** LTX 판 (자막을 입힌 파일, 소유자 결정 2026-11-04): SSIS-181-LTX, [LTX模型破解]SGKI-108-UC. 앞뒤가 영문·숫자면 아니다 */
const LTX = /(?<![A-Za-z0-9])LTX(?![A-Za-z0-9])/i
/** 화질 4K (사이트 이름은 미리 뗀다) */
const K4 = /(?<![A-Za-z0-9])(?:4K|2160p)(?![A-Za-z0-9])/i
/** 한글 자막판 */
const KO_SUB = /자막/
/** 새 이름의 분할 뒤 중국어 자막 표시 (" cd2-C") */
const PART_C = /(?<![A-Za-z])cd\d{1,2}-C(?![A-Za-z0-9])/i

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 이름 속의 그 품번 자리 (앞자리 0·하이픈·빈칸이 달라도) */
function codeSource(code: string): string | null {
  const p = parseCode(code)
  if (!p) return null
  return `(?<![A-Za-z])${escapeRe(p.prefix)}[\\s_-]*0*${p.num}${escapeRe(p.suffix)}`
}

/** 판본 꼬리표 */
export interface CodeTags {
  /** 중국어 자막 (-C) */
  c: boolean
  /** 무수정·유출 */
  uc: boolean
  /** LTX 판 */
  ltx: boolean
  k4: boolean
  /** 한글 자막판 */
  ko: boolean
}

export interface CodeNameParts {
  /** 분할 번호 (없으면 null) */
  part: number | null
  /** 분할 번호가 끝의 A·B 글자에서 왔다 (같은 폴더에 짝이 다 있을 때만 쓴다: codeNames.ts) */
  letter: boolean
  tags: CodeTags
}

/** 명시적으로 알아보는 판본·화질·A/B 분할 표시만 뺀 열쇠. AOZ-301Z의 Z 같은 정식 품번 접미사는 남긴다. */
function family(code: string): string {
  const p = parseCode(code)
  if (!p) return code.toUpperCase()
  const suffix = /^(?:UC|U|CH|C|A|B|FHD|HD|SD|HHB)$/.test(p.suffix) ? '' : p.suffix
  return `${p.prefix}-${p.num}${suffix}`
}

/** 이름에서 분할·꼬리표를 찾을 때 함께 쓰는 것 (code가 ''이면 품번 자리 없이 이름 전체를 본다) */
function readName(base: string, code: string) {
  const plain = cleanText(stripRating(base))
  const text = plain.replace(SITE_PREFIX, ' ')
  const src = codeSource(code)
  const rest = src ? text.replace(new RegExp(src, 'gi'), ' ') : text
  // 품번 바로 뒤의 표시: -C·_C·C(붙음), -U, -UC, -CH
  const after = src ? new RegExp(`${src}(?:[-_]?(UC|U|CH|C))(?![A-Za-z0-9])`, 'i').exec(text) : null
  const mark = after?.[1]?.toUpperCase() ?? ''
  const tags: CodeTags = {
    c: mark === 'C' || mark === 'CH' || mark === 'UC' || PART_C.test(text),
    uc: mark === 'U' || mark === 'UC' || UNCENSORED.test(rest),
    ltx: LTX.test(rest),
    k4: K4.test(rest),
    ko: KO_SUB.test(rest),
  }
  return { plain, text, src, rest, tags }
}

/** 이름(확장자 뺀 것)의 판본 꼬리표. 중복 탭의 "판 다름"(dups.ts의 editionOf)이 품번 이름으로 바꾸기와 같은 규칙으로 읽게 한다 */
export function codeTags(base: string, code: string): CodeTags {
  return readName(base, code).tags
}

/**
 * 이름(확장자 뺀 것)에서 그 품번의 분할 번호와 꼬리표.
 * scanned: 훑기가 이름에서 찾은 분할 번호 (정한 품번은 훑기가 분할을 보지 않아 null).
 * 분할은 cd·part·pt·disc 표시, 품번 뒤의 _2·-2, 끝의 A·B(letter) 차례로 본다. -C·-UC는 자막·무수정 표시라 분할이 아니다.
 */
export function nameParts(base: string, code: string, scanned: number | null): CodeNameParts {
  const { plain, text, src, rest, tags } = readName(base, code)
  const p = parseCode(code)
  // 숫자 분할: 떨어진 cd·part 표시, 품번 바로 뒤의 _2·-2 (자막 표시 -C 다음도)
  const loose = LOOSE_PART.exec(rest)
  let numeric = loose ? Number(loose[1]) : null
  if (numeric === null && src) {
    const tail = new RegExp(`${src}(?:-?(?:UC|U|C|CH))?[-_]([1-9])(?![A-Za-z0-9])`, 'i').exec(text)
    if (tail) numeric = Number(tail[1])
  }
  // 끝의 A·B: 붙은 것(SSIS-001A)과 떨어진 것(SSIS-001-A)
  let letter: number | null = null
  if (p && !p.suffix && src) {
    const ab = new RegExp(`${src}[\\s_-]?([AB])(?![A-Za-z0-9])`, 'i').exec(text)
    if (ab) letter = ab[1].toUpperCase() === 'A' ? 1 : 2
  }
  if (numeric !== null) return { part: numeric, letter: false, tags }
  if (letter !== null && (scanned === null || scanned === letter)) return { part: letter, letter: true, tags }
  if (scanned !== null) return { part: scanned, letter: false, tags }
  // FC2의 _1처럼 훑기의 후보가 가진 분할
  const hit = nameHits(plain).find((h) => h.code === code && h.part !== null)
  return { part: hit?.part ?? null, letter: false, tags }
}

/** 예전 모양: 분할 번호만 (시험·다른 곳에서) */
export function codePart(base: string, code: string, scanned: number | null): number | null {
  return nameParts(base, code, scanned).part
}

const NO_TAGS: CodeTags = { c: false, uc: false, ltx: false, k4: false, ko: false }

/** 새 이름 (확장자 포함). name: 지금 이름(확장자 포함), code: 정식 품번, part: 분할 번호, tags: 판본 꼬리표 */
export function codeName(name: string, code: string, part: number | null, tags: CodeTags = NO_TAGS): string {
  const [base, ext] = splitExt(name)
  let core = part === null ? code + (tags.c ? '-C' : '') : `${code} cd${part}${tags.c ? '-C' : ''}`
  if (tags.uc) core += ' UC'
  if (tags.ltx) core += ' LTX'
  if (tags.k4) core += ' 4K'
  if (tags.ko) core += ' 자막'
  const r = ratingParts(base)
  const named = !r ? core : r.side === 'end' ? core + r.gap + r.marks : r.marks + r.gap + core
  return named + ext
}

/** 새 이름을 훑기가 같은 품번·같은 분할 번호로 다시 읽는지 (훑기의 첫 후보가 그 품번이어야 한다) */
export function sameCodeAgain(name: string, code: string, part: number | null): boolean {
  const hit = nameHits(splitExt(name)[0])[0]
  return !!hit && hit.code === code && hit.part === part
}

/** 이름(확장자 뺀 것)에 그 품번과 다른 품번 모양이 있는지 (작품 데이터에 없는 계열·FC2·무수정 날짜 포함). 있으면 이름을 바꿔 지우지 않는다 */
export function otherCodes(base: string, code: string): boolean {
  const own = family(code)
  return nameHits(base).some((h) => family(h.code) !== own)
}

/** 평점 자리(앞·끝)가 아닌 이름 가운데에 ㅁ이 있는지 (그 ㅁ을 지우지 않게 바꾸지 않는다) */
export function midMark(base: string): boolean {
  return stripRating(base).includes('ㅁ')
}
