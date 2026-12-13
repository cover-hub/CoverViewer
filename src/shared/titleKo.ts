// 작품 제목 한국어 번역의 앞뒤 처리. 번역은 PC 안의 로컬 모델(llama-server)이 한다.
//   - 제목 속 출연 배우 이름은 한글 이름으로 바꿔 넣는다 (모델이 이름을 낱말로 번역하거나 엉뚱하게 읽기 때문)
//   - 모델이 자주 틀리는 업계 용어도 한국어로 바꿔 넣는다 (中出し → "중출시" 대신 질내사정)
//   - 히라가나로만 된 짧은 제목은 대개 이름이라 모델에 보내지 않고 소리대로 옮긴다 (けいこ → "연습" 대신 케이코)
//   - 결과에 한글이 없으면 버린다
import { kanaWordToHangul } from './nameKo'

export const TRANSLATE_PROMPT = 'Translate the following text into Korean. Note that you should only output the translated result without any additional explanation:'

/** 모델 설정 (Hy-MT 권장값) */
export const SAMPLING = { temperature: 0.7, top_p: 0.6, top_k: 20, repeat_penalty: 1.05, min_p: 0 }

/** 원문에서 한국어로 바꿔 넣을 용어. 긴 것 먼저. 美熟女→미숙녀는 "미숙한"으로, ソープ→소프는 "소프트"로 읽혀서 넣지 않았다. */
export const TERMS: [string, string][] = [
  ['生中出し', '생 질내사정'],
  ['中出し', '질내사정'],
  ['人妻', '유부녀'],
  ['痴女', '치녀'],
  ['潮吹き', '시오후키'],
  ['ナンパ', '헌팅'],
  ['軟派', '헌팅'],
  ['ギャル', '갸루'],
  ['美乳', '미유'],
  ['イラマチオ', '이라마치오'],
  ['イラマ', '이라마'],
  ['パイズリ', '파이즈리'],
  ['ハメ撮り', '하메도리'],
  ['素人', '아마추어'],
  ['パンスト', '팬티스타킹'],
  ['チクビ', '유두'],
  ['顔面騎乗', '안면기승'],
  ['顔騎', '안면기승'],
]

/** 결과에서 고칠 것: [틀린 말, 고칠 말, 원문에 있어야 하는 말] */
const FIXES: [RegExp, string, RegExp?][] = [
  [/솝/g, '소프', /ソープ/],
  [/중출시/g, '질내사정'],
  [/인아내/g, '유부녀'],
]

/** 일본어 글자(가나·한자)가 있는 제목만 번역한다. 영어·숫자뿐이면 원제를 그대로 쓴다. */
export function needsTranslation(title: string): boolean {
  return /[ぁ-ヿ一-鿿㐀-䶿々]/.test(title)
}

const HONORIFIC: Record<string, string> = { さん: ' 씨', ちゃん: ' 짱', くん: ' 군', さま: ' 님' }

/**
 * 히라가나 이름뿐인 짧은 제목은 소리대로 옮긴다: "けいこ" → 케이코, "ゆいちゃん" → 유이 짱, "みく 2" → 미쿠 2, "ゆい（20）" → 유이(20).
 * 해당하지 않으면 null.
 */
export function kanaTitle(title: string): string | null {
  const t = title.normalize('NFKC').trim()
  const m = /^([ぁ-ゖー]{2,}?)(さん|ちゃん|くん|さま)?\s*(\(\d{1,2}\)|\d{1,3})?$/.exec(t)
  if (!m || [...m[1]].length > 6) return null
  const name = kanaWordToHangul(m[1])
  return `${name}${m[2] ? HONORIFIC[m[2]] : ''}${m[3] ? (m[3].startsWith('(') ? m[3] : ` ${m[3]}`) : ''}`
}

export interface CastName {
  /** 원래 이름 (한자·가나) */
  ja: string
  /** 한글 이름 */
  ko: string
}

const KANA_NAME = /^[ぁ-ゖァ-ヺー]+$/

/** 모델에 보낼 원문: 출연 배우 이름과 업계 용어를 한국어로 바꿔 넣는다. terms는 고정 표에 내 용어집(userTerms.ts의 mergeTerms)을 합친 것. */
export function prepareTitle(title: string, names: CastName[] = [], terms: readonly (readonly [string, string])[] = TERMS): string {
  let t = title
  for (const n of [...names].sort((a, b) => b.ja.length - a.ja.length)) {
    if ([...n.ja].length < 2 || !n.ko) continue
    if (KANA_NAME.test(n.ja) && [...n.ja].length <= 3) {
      // 가나 세 글자 이하 이름(めぐり·つぼみ)은 낱말일 수도 있어 앞뒤가 띄어져 있을 때만 바꾼다.
      const esc = n.ja.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      t = t.replace(new RegExp(`(^|[\\s　、。・/／（(「『【]|[!！?？])${esc}(?=$|[\\s　、。・/／）)」』】!！?？0-9０-９])`, 'g'), `$1${n.ko}`)
    } else t = t.split(n.ja).join(n.ko)
  }
  for (const [ja, ko] of terms) if (t.includes(ja)) t = t.split(ja).join(ko)
  return t
}

export interface Cleaned {
  /** 쓸 수 있는 결과 (한글이 없으면 null) */
  text: string | null
  /** 한 번 더 번역해 볼 만함 (가나가 남음, 너무 김, 한글 없음) */
  retry: boolean
}

/** 모델 출력 정리: 한 줄로 합치고, 자주 틀리는 말을 고치고, 한글이 있는지 본다. */
export function cleanTranslation(source: string, output: string, cut = false): Cleaned {
  let t = output
    .replace(/\r/g, '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .join(' ')
    .trim()
  // 원문은 따옴표로 감싸지 않았는데 결과 전체를 감싼 경우
  const q = /^["“'‘「](.*)["”'’」]$/.exec(t)
  if (q && !/^["“'‘「]/.test(source.trim())) t = q[1].trim()
  for (const [bad, good, need] of FIXES) if (!need || need.test(source)) t = t.replace(bad, good)
  if (!/[가-힣]/.test(t)) return { text: null, retry: true }
  const tooLong = [...t].length > [...source].length * 3 + 30
  if (tooLong) return { text: null, retry: true }
  return { text: t, retry: cut || /[ぁ-ゖァ-ヺ]/.test(t) }
}

/** 시리즈 이름 번역을 제목 번역과 같은 곳(ko_title)에 둘 때 쓰는 열쇠 */
export const SERIES_KEY = 'series:'
export const seriesKey = (id: number) => `${SERIES_KEY}${id}`

/** 원제 해시 (53비트). 원제가 바뀌면 다시 번역하려고 번역과 함께 저장한다. */
export function titleHash(s: string): number {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507)
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507)
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return 4294967296 * (2097151 & h2) + (h1 >>> 0)
}

/** 한글 제목 검색어 → FTS5 질의 (낱말마다 앞부분 일치: "아내" → 아내가·아내의) */
export function koTitleQuery(words: string[]): string {
  return words.map((w) => `"${w.replace(/"/g, '""')}"*`).join(' AND ')
}
