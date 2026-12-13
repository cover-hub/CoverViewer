// 가리기 규칙: 검색·추천·팔로우 소식·비슷한 작품에서 기본으로 숨기는 작품 (설정 › 검색 › 가리기, 소유자 요청 2026-10-11).
// 내 영상에는 쓰지 않고, 품번을 직접 친 검색(품번·범위·목록·계열·품번 번호)은 그대로 보인다.
// 판단은 이 파일 하나에 둔다. 작품 데이터 쪽(main의 catalog/query/hide.ts)이 이 규칙으로 가릴 작품 표를 만들고,
// 추천의 세부 조정(VR·총집편 켜고 끄기 등)처럼 나중에 더하는 곳도 이 규칙을 같이 쓴다.
//
// 장르는 번호가 아니라 이름으로 적는다. 번호는 r18.dev(DMM)의 장르 번호이고 가져올 때 이름이 같은 것을 가장 작은 번호로 묶는데
// (2026-10-06 덤프: 이름이 같은 장르 218개, ベスト・総集編 6003·6013), 같은 이름의 더 작은 번호가 새로 생기면 묶음 번호가 바뀐다.
// 이름은 작품 데이터를 열 때 그 데이터의 번호로 찾는다 (DMM이 장르 이름을 바꾸면 여기를 고친다).

/** set: 패키지·세트, group: 단체작(출연이 많은 작품)·총집편, image: 이미지 비디오 */
export type HideKind = 'set' | 'group' | 'image'
export const HIDE_KINDS: readonly HideKind[] = ['set', 'group', 'image']

export const HIDE_LABEL: Readonly<Record<HideKind, string>> = { set: '패키지·세트', group: '단체작·총집편', image: '이미지 비디오' }

export interface HideOptions {
  set: boolean
  group: boolean
  image: boolean
  /** 단체작: 출연 배우가 이 수 이상이면 가린다 */
  groupCast: number
}

/** 단체작의 출연 수. 기본 10명: 4~6명은 하렘·드라마 같은 보통 작품이 많고, 10명 이상은 거의 모음집이다 (2026-10-06 데이터 표본) */
export const GROUP_CAST = { min: 3, max: 50, default: 10 } as const

/** 기본은 모두 켬 (소유자 요청) */
export const DEFAULT_HIDE: HideOptions = { set: true, group: true, image: true, groupCast: GROUP_CAST.default }

/**
 * 종류마다 가리는 장르 이름. 特典付き・セット商品(3.3만 편)은 한정판 특전까지 걸려 너무 넓어 넣지 않는다.
 * アイドル・芸能人은 이미지 비디오가 아니다 (아이돌 출신 배우의 보통 작품).
 */
export const HIDE_GENRES: Readonly<Record<HideKind, readonly string[]>> = {
  set: ['セット商品', '福袋', '10枚組'],
  group: ['ベスト・総集編', '女優ベスト・総集編'],
  image: ['イメージビデオ'],
}

/** 신인·데뷔는 작품에 붙은 표시만 쓴다. 출연자의 실제 데뷔 날짜를 짐작하지 않는다 */
export const NEWCOMER_GENRES: readonly string[] = ['デビュー作品', '新人ちゃん続々デビュー']

/** VR 종류 표시는 해상도와 관계없이 같은 규칙으로 본다 */
export const isVrGenre = (name: string): boolean => /VR/.test(name)

/** 추천에서만 단체작·총집편 포함 여부를 바꾼다. 패키지·이미지 비디오 가리기는 유지한다 */
export function recommendationHide(o: HideOptions | null, includeOmnibus?: boolean): HideOptions | null {
  if (includeOmnibus === undefined) return o
  const base = o ?? { set: false, group: false, image: false, groupCast: GROUP_CAST.default }
  return { ...base, group: !includeOmnibus }
}

/** 종류의 비트 (작품 데이터 쪽 표에 작품마다 함께 적는다) */
export const HIDE_BIT: Readonly<Record<HideKind, number>> = { set: 1, group: 2, image: 4 }

/**
 * 제목 낱말로 패키지·세트로 볼 때 필요한 수록 시간(분). 4시간 미만에서는 같은 낱말이 보통 작품 제목에 많다
 * (カラオケBOX·ビデオBOX, 애니 "コンプリート版", 시리즈 이름 "素人まとめ", 1~2시간짜리 2枚組 등).
 */
export const SET_TITLE_MIN_RUNTIME = 240

/**
 * 제목 낱말 (4시간 이상일 때만): BOX(대문자만. Boin「…」Box는 보통 작품, カラオケ·ビデオ·脱ぎキャン BOX는 장소), セット販売,
 * コンプリート, まとめ("まとめて"·"まとめ買い"는 아님)
 */
const SET_WORDS: readonly RegExp[] = [/(?<!カラオケ|ビデオ|キャン)BOX/, /セット販売/, /コンプリート/, /まとめ(?!て|買)/]

/** "N枚組"의 N (반각·전각 숫자) */
const DISCS = /(?:^|[^0-9０-９])([0-9０-９]{1,3})\s*枚組/g

/**
 * 작품 데이터 쪽이 제목 색인(3글자 trigram, 대소문자 무시)으로 후보를 모을 낱말. 모은 뒤 isSetTitle로 다시 본다.
 * "N枚組"는 숫자 한 자리 + 枚組로 찾는다 (12枚組도 "2枚組"로 걸린다).
 */
export const SET_TITLE_PROBES: readonly string[] = ['BOX', 'セット販売', 'コンプリート', 'まとめ', ...[...'0123456789０１２３４５６７８９'].map((d) => `${d}枚組`)]

/** 제목 속 "N枚組"의 가장 큰 N (없으면 0) */
export function discCount(title: string): number {
  let n = 0
  for (const m of title.matchAll(DISCS)) {
    const digits = [...m[1]].map((c) => (c >= '０' && c <= '９' ? String.fromCharCode(c.charCodeAt(0) - 0xfee0) : c)).join('')
    n = Math.max(n, Number(digits))
  }
  return n
}

/**
 * 제목으로 보는 패키지·세트. 3枚組 이상은 늘 (2026-10-06 데이터: 장르 밖 582편이 모두 4시간 이상이거나 시간 모름),
 * 2枚組와 낱말은 4시간 이상일 때만 (2枚組 장르 밖 4,861편 중 4,608편이 4시간 이상, 중간 480분, 81%는 출연 배우가 없는 모음집).
 */
export function isSetTitle(title: string | null | undefined, runtime: number | null | undefined): boolean {
  if (!title) return false
  const discs = discCount(title)
  if (discs >= 3) return true
  if ((runtime ?? 0) < SET_TITLE_MIN_RUNTIME) return false
  return discs === 2 || SET_WORDS.some((re) => re.test(title))
}

/** 작품 하나를 판단할 때 쓰는 것 */
export interface HideFacts {
  /** 장르 이름 (일본어) */
  genres: readonly string[]
  title: string | null
  /** 수록 시간(분) */
  runtime: number | null
  /** 출연 배우 수 */
  cast: number
}

/** 출연 수를 뺀 종류 비트: 장르와 제목만 본다 (설정과 상관없이 정해진다) */
export function kindBits(f: Pick<HideFacts, 'genres' | 'title' | 'runtime'>): number {
  let bits = 0
  for (const k of HIDE_KINDS) if (f.genres.some((g) => HIDE_GENRES[k].includes(g))) bits |= HIDE_BIT[k]
  if (isSetTitle(f.title, f.runtime)) bits |= HIDE_BIT.set
  return bits
}

/** 이 설정에서 그 작품을 가리는 종류 (가리지 않으면 빈 목록) */
export function hiddenBy(f: HideFacts, o: HideOptions): HideKind[] {
  const bits = kindBits(f)
  return HIDE_KINDS.filter((k) => o[k] && ((bits & HIDE_BIT[k]) !== 0 || (k === 'group' && f.cast >= o.groupCast)))
}

/** 켠 종류의 비트 (출연 수는 따로) */
export function hideMask(o: HideOptions): number {
  return HIDE_KINDS.reduce((m, k) => (o[k] ? m | HIDE_BIT[k] : m), 0)
}

/** 무엇이든 가리는가 */
export function hidesAny(o: HideOptions | null | undefined): o is HideOptions {
  return !!o && (o.set || o.group || o.image)
}

/**
 * 기준 작품이 이미 그 종류면 그 종류는 가리지 않는다 (비슷한 작품: 총집편을 보고 있으면 같은 시리즈의 총집편은 보인다).
 * own: 기준 작품의 종류 비트, cast: 기준 작품의 출연 수
 */
export function exceptOwn(o: HideOptions, own: number, cast: number): HideOptions {
  return {
    set: o.set && !(own & HIDE_BIT.set),
    group: o.group && !(own & HIDE_BIT.group) && cast < o.groupCast,
    image: o.image && !(own & HIDE_BIT.image),
    groupCast: o.groupCast,
  }
}

/** 저장된 설정 값 바로잡기 */
export function cleanHide(v: unknown, d: HideOptions = DEFAULT_HIDE): HideOptions {
  const r = (v && typeof v === 'object' ? v : {}) as Partial<Record<keyof HideOptions, unknown>>
  const bool = (x: unknown, f: boolean) => (typeof x === 'boolean' ? x : f)
  const n = Math.round(Number(r.groupCast))
  return {
    set: bool(r.set, d.set),
    group: bool(r.group, d.group),
    image: bool(r.image, d.image),
    groupCast: Number.isFinite(n) ? Math.min(GROUP_CAST.max, Math.max(GROUP_CAST.min, n)) : d.groupCast,
  }
}
