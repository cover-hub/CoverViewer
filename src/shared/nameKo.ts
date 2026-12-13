// 일본 사람 이름을 한국 커뮤니티에서 쓰는 한글 표기로 바꾼다. 작품 데이터의 가나(없으면 로마자)로 만든다.
//   はたのゆい + "Yui Hatano" → 하타노 유이
// 표기 규칙
//   - つ=츠, か·た는 어두에서도 카·타, ん=ㄴ 받침, っ=ㅅ 받침, 장음 기호 ー는 뺀다
//   - 장음은 "오우"만 줄인다: さとう→사토, しょうだ→쇼다, ほうじょう→호조
//     おお=오오, ゆう=유우, えい=에이, いい=이이는 그대로 둔다
//   - 성·이름 띄어쓰기는 로마자("이름 성" 순서)로 정한다. 장음은 앞 낱말에 붙인다 (さとう|はるき → 사토 하루키)
//   - 괄호 속 다른 이름은 따로 바꾼다: かわかみゆう（もりのしずく）→ 카와카미 유우 (모리노 시즈쿠)
import { kanaToLoose, romajiToLoose } from './kana'

// prettier-ignore
const BASE: Record<string, string> = {
  あ: '아', い: '이', う: '우', え: '에', お: '오',
  か: '카', き: '키', く: '쿠', け: '케', こ: '코',
  が: '가', ぎ: '기', ぐ: '구', げ: '게', ご: '고',
  さ: '사', し: '시', す: '스', せ: '세', そ: '소',
  ざ: '자', じ: '지', ず: '즈', ぜ: '제', ぞ: '조',
  た: '타', ち: '치', つ: '츠', て: '테', と: '토',
  だ: '다', ぢ: '지', づ: '즈', で: '데', ど: '도',
  な: '나', に: '니', ぬ: '누', ね: '네', の: '노',
  は: '하', ひ: '히', ふ: '후', へ: '헤', ほ: '호',
  ば: '바', び: '비', ぶ: '부', べ: '베', ぼ: '보',
  ぱ: '파', ぴ: '피', ぷ: '푸', ぺ: '페', ぽ: '포',
  ま: '마', み: '미', む: '무', め: '메', も: '모',
  や: '야', ゆ: '유', よ: '요',
  ら: '라', り: '리', る: '루', れ: '레', ろ: '로',
  わ: '와', ゐ: '이', ゑ: '에', を: '오', ゔ: '부',
  ぁ: '아', ぃ: '이', ぅ: '우', ぇ: '에', ぉ: '오', ゃ: '야', ゅ: '유', ょ: '요', ゎ: '와', ゕ: '카', ゖ: '케',
}

/** い단 + ゃ·ゅ·ょ */
const YOON: Record<string, [string, string, string]> = {
  き: ['캬', '큐', '쿄'],
  ぎ: ['갸', '규', '교'],
  し: ['샤', '슈', '쇼'],
  じ: ['자', '주', '조'],
  ち: ['차', '추', '초'],
  ぢ: ['자', '주', '조'],
  に: ['냐', '뉴', '뇨'],
  ひ: ['햐', '휴', '효'],
  び: ['뱌', '뷰', '뵤'],
  ぴ: ['퍄', '퓨', '표'],
  み: ['먀', '뮤', '묘'],
  り: ['랴', '류', '료'],
  ゔ: ['뱌', '뷰', '뵤'],
  て: ['탸', '튜', '툐'],
  で: ['댜', '듀', '됴'],
  ふ: ['퍄', '퓨', '표'],
}
const SMALL_Y = 'ゃゅょ'

/** 작은 모음이 붙는 외래어 소리 */
// prettier-ignore
const COMBO: Record<string, string> = {
  いぇ: '예', うぃ: '위', うぇ: '웨', うぉ: '워',
  ゔぁ: '바', ゔぃ: '비', ゔぇ: '베', ゔぉ: '보',
  くぁ: '콰', くぃ: '퀴', くぇ: '퀘', くぉ: '쿼', くゎ: '콰', ぐぁ: '과',
  きぇ: '케', ぎぇ: '게', しぇ: '셰', じぇ: '제', ちぇ: '체', にぇ: '녜', ひぇ: '혜', みぇ: '몌', りぇ: '례',
  つぁ: '차', つぃ: '치', つぇ: '체', つぉ: '초',
  てぃ: '티', でぃ: '디', とぅ: '투', どぅ: '두', すぃ: '시', ずぃ: '지',
  ふぁ: '파', ふぃ: '피', ふぇ: '페', ふぉ: '포',
}

const FIN_N = 4 // ㄴ
const FIN_S = 19 // ㅅ

const isSyllable = (s: string) => s.length === 1 && s >= '가' && s <= '힣'

/** 모음이 ㅗ·ㅛ인 글자 (뒤의 う를 장음으로 본다) */
function isORow(s: string): boolean {
  if (!isSyllable(s)) return false
  const code = s.charCodeAt(0) - 0xac00
  if (code % 28) return false
  const med = Math.floor((code % 588) / 28)
  return med === 8 || med === 12
}

/** 가타카나·반각·따로 쓴 탁점까지 히라가나로 */
export function toHiragana(s: string): string {
  return s
    .replace(/[゛ﾞ]/g, '゙')
    .replace(/[゜ﾟ]/g, '゚')
    .normalize('NFKC')
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[ヷヸヹヺ]/g, (c) => ({ ヷ: 'ゔぁ', ヸ: 'ゔぃ', ヹ: 'ゔぇ', ヺ: 'ゔぉ' })[c] ?? c)
    .replace(/[ヽヾ]/g, (c) => (c === 'ヽ' ? 'ゝ' : 'ゞ'))
}

/** 가나 낱말 하나를 한글로. 가나가 아닌 글자는 그대로 둔다. */
export function kanaWordToHangul(word: string): string {
  const out: { s: string; fin: number }[] = []
  const chars = [...toHiragana(word)]
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]
    const last = out[out.length - 1]
    const open = !!last && isSyllable(last.s) && !last.fin
    if (/[ー〜～。？?！!♪☆★＊*]/.test(c)) continue
    if (c === 'ん') {
      if (open) last.fin = FIN_N
      else out.push({ s: '으', fin: FIN_N })
      continue
    }
    if (c === 'っ') {
      if (open) last.fin = FIN_S
      continue
    }
    if (c === 'ゝ' || c === 'ゞ') {
      if (last) out.push({ s: last.s, fin: 0 })
      continue
    }
    const pair = COMBO[c + (chars[i + 1] ?? '')]
    if (pair) {
      out.push({ s: pair, fin: 0 })
      i++
      continue
    }
    const y = i + 1 < chars.length ? SMALL_Y.indexOf(chars[i + 1]) : -1
    if (y >= 0 && YOON[c]) {
      out.push({ s: YOON[c][y], fin: 0 })
      i++
      continue
    }
    // 오우 장음: こう→코, しょう→쇼. 뒤에 모음이 오면 장음이 아니다 (いのうえ→이노우에).
    if (c === 'う' && open && isORow(last.s) && !(i + 1 < chars.length && 'あいうえお'.includes(chars[i + 1]))) continue
    out.push({ s: BASE[c] ?? c, fin: 0 })
  }
  return out.map((x) => (x.fin ? String.fromCharCode(x.s.charCodeAt(0) + x.fin) : x.s)).join('')
}

// ---------- 이름 나누기 ----------

/**
 * "川上ゆう（森野雫、…）" → { main: "川上ゆう", aliases: ["森野雫", …] }
 * 닫는 괄호가 빠졌거나 괄호 없이 "、"로 나열한 것도 받는다.
 */
export function splitAliases(s: string): { main: string; aliases: string[] } {
  const aliases: string[] = []
  const rest = s
    .replace(/[（(]([^）)]*)(?:[）)]|$)/g, (_m, inner: string) => {
      for (const a of inner.split(/[、,，／/]/)) if (a.trim()) aliases.push(a.trim())
      return ' '
    })
    .replace(/[\s　]+/g, ' ')
    .trim()
  const [main = '', ...more] = rest.split(/[、，]/).map((x) => x.trim())
  return { main, aliases: [...more.filter(Boolean), ...aliases] }
}

const HIRA = '\\u3041-\\u3096\\u309d\\u309eー'
const KANJI = '\\u4e00-\\u9fff\\u3400-\\u4dbf々〆'
const KANA_ONLY = new RegExp(`^[${HIRA}・ 　]+$`)
/** 두 번째 낱말의 첫 글자가 될 수 없는 가나 */
const NO_START = /[ぁぃぅぇぉゃゅょゎんっーゝゞ]/

/** 한자 이름이 "한자+가나" 또는 "가나+한자"면 그 경계로 읽기를 나눈다 (森沢かな → もりさわ|かな). */
function scriptSplit(chars: string[], kanji: string): number {
  const k = toHiragana(kanji.replace(/[\s　]+/g, ''))
  // 한자 사이의 の는 성의 일부로 본다 (鈴の家りん → すずのや|りん)
  let m = new RegExp(`^[${KANJI}](?:[${KANJI}]|の(?=[${KANJI}]))*([${HIRA}]+)$`).exec(k)
  if (m) {
    const tail = [...m[1]]
    if (tail.length < chars.length && chars.slice(-tail.length).join('') === m[1]) return chars.length - tail.length
  }
  m = new RegExp(`^([${HIRA}]+)[${KANJI}]+$`).exec(k)
  if (m) {
    const head = [...m[1]]
    if (head.length < chars.length && chars.slice(0, head.length).join('') === m[1]) return head.length
  }
  return 0
}

/** 두 글자열의 편집 거리 (짧은 이름 키끼리만 비교한다) */
function editDistance(a: string, b: string): number {
  if (a === b) return 0
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]
}

/**
 * 붙여 쓴 가나 이름에서 성과 이름 사이 위치(글자 수)를 찾는다. 못 찾으면 0.
 * romaji는 "이름 성" 순서의 낱말 목록들 (본이름과 다른 이름들).
 *  1. 로마자 성·이름과 소리가 그대로 맞는 곳
 *  2. 한자 이름의 한자·가나 경계 (森沢かな → もりさわ|かな)
 *  3. 성이나 이름 한쪽만 그대로 맞는 곳 (音羽文子 おとわあやこ "Fumiko Otowa"처럼 다른 쪽 읽기가 틀린 데이터)
 *  4. 로마자 철자가 조금 다른 것 (Hatzuki, Akuda 같은 오타)
 */
export function findSplit(kana: string, romaji: string[][], kanji: string | null): number {
  const chars = [...kana]
  if (chars.length < 3) return 0
  let best = 0
  let bestCost = Infinity
  let oneSide = 0
  for (const words of romaji) {
    if (words.length < 2) continue
    const given = romajiToLoose(words.slice(0, -1).join(''))
    const family = romajiToLoose(words[words.length - 1])
    if (!given || !family) continue
    // 나머지 쪽 길이가 로마자의 그 낱말과 너무 다르면 한쪽만 맞은 것으로 치지 않는다.
    const near = (x: string, y: string) => x.length * 2 >= y.length && x.length <= y.length * 2
    for (let p = 1; p < chars.length; p++) {
      if (NO_START.test(chars[p])) continue
      const a = kanaToLoose(chars.slice(0, p).join(''))
      const b = kanaToLoose(chars.slice(p).join(''))
      // 성 이름 순서가 보통이고, 예명(ドラゴン西川)은 로마자와 같은 순서다. 같은 값이면 보통 순서를 고른다.
      const cost = Math.min(editDistance(a, family) + editDistance(b, given), editDistance(a, given) + editDistance(b, family) + 0.5)
      // 같으면 뒤쪽: 장음을 앞 낱말에 붙인다 (さと|う… 보다 さとう|…)
      if (cost < bestCost || (cost === bestCost && p > best)) {
        best = p
        bestCost = cost
      }
      if ((a === family && family.length >= 3 && near(b, given)) || (b === given && given.length >= 3 && near(a, family))) oneSide = Math.max(oneSide, p)
    }
  }
  if (bestCost <= 0.5) return best
  const byScript = kanji ? scriptSplit(chars, kanji) : 0
  if (byScript) return byScript
  if (oneSide) return oneSide
  // 철자가 조금 다른 것은 이름 길이의 4분의 1까지 봐준다.
  return bestCost <= Math.max(1, Math.floor(kanaToLoose(kana).length / 4)) ? best : 0
}

/** 로마자로 나눈 이름들에서 모은 성·이름 (가나 → 나온 횟수). 로마자가 없는 이름을 나눌 때 쓴다. */
export interface KnownParts {
  family: Map<string, number>
  given: Map<string, number>
}

/** 로마자와 소리가 그대로 맞게 나뉘는 이름에서 성·이름을 모은다. */
export function learnParts(rows: Iterable<{ kana: string | null; romaji: string | null }>, into: KnownParts = { family: new Map(), given: new Map() }): KnownParts {
  for (const r of rows) {
    if (!r.kana || !r.romaji) continue
    const kana = toHiragana(splitAliases(r.kana).main)
    const words = romajiWords(splitAliases(r.romaji).main)
    if (words.length !== 2 || !KANA_ONLY.test(kana) || /[・\s]/.test(kana)) continue
    const given = romajiToLoose(words[0])
    const family = romajiToLoose(words[1])
    const chars = [...kana]
    for (let p = chars.length - 1; p >= 1; p--) {
      if (NO_START.test(chars[p])) continue
      const a = chars.slice(0, p).join('')
      const b = chars.slice(p).join('')
      if (kanaToLoose(a) === family && kanaToLoose(b) === given) {
        into.family.set(a, (into.family.get(a) ?? 0) + 1)
        into.given.set(b, (into.given.get(b) ?? 0) + 1)
        break
      }
    }
  }
  return into
}

/**
 * 모아 둔 성·이름으로 나눈다.
 *  1. 성과 이름을 둘 다 아는 곳 중 둘 다 흔한 곳 (みた|まりん이 みたま|りん보다 낫다)
 *  2. 흔한 성(5번 이상) + 2~4글자 이름
 *  3. 성은 모르지만 아는 이름이 붙을 자리가 한 곳뿐일 때 (かねまつ|きほ). 여러 곳이면 나누지 않는다.
 */
function knownSplit(chars: string[], known: KnownParts): number {
  let best = 0
  let bestScore = 0
  let fallback = 0
  const byGiven: number[] = []
  for (let p = chars.length - 2; p >= 2; p--) {
    if (NO_START.test(chars[p])) continue
    const a = chars.slice(0, p).join('')
    const b = chars.slice(p).join('')
    const f = known.family.get(a) ?? 0
    const g = known.given.get(b) ?? 0
    if ((f >= 2 && g >= 2) || (f >= 1 && g >= 5)) {
      const score = Math.log(f + 1) + Math.log(g + 1)
      if (score > bestScore) {
        best = p
        bestScore = score
      }
    }
    if (!fallback && f >= 5 && chars.length - p <= 4) fallback = p
    if (g >= 2) byGiven.push(p)
  }
  return best || fallback || (byGiven.length === 1 ? byGiven[0] : 0)
}

/** 외국 이름처럼 한자 칸에 "・"나 빈칸으로 낱말을 나눠 두었으면 그대로 따른다 (ジューン・ラブジョイ). */
function separatorSplit(kana: string, kanji: string | null): string[] | null {
  if (!kanji || !/[・\s　]/.test(kanji)) return null
  const words = toHiragana(kanji)
    .split(/[・\s　]+/)
    .filter(Boolean)
  return words.length > 1 && words.join('') === kana ? words : null
}

function romajiWords(s: string): string[] {
  return s
    .replace(/[^A-Za-zÀ-ɏ\s'-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
}

/** 가나 이름 하나(괄호 없는 것)를 한글로 */
function kanaNameToHangul(kana: string, romaji: string[][], kanji: string | null, known?: KnownParts): string {
  const k = toHiragana(kana)
    .replace(/[・\s　]+/g, ' ')
    .trim()
  // 이미 띄어 쓴 이름은 그대로 나눈다.
  const words = k.includes(' ') ? k.split(' ') : separatorSplit(k, kanji)
  if (words) return words.map(kanaWordToHangul).join(' ')
  const p = findSplit(k, romaji, kanji) || (known && KANA_ONLY.test(k) ? knownSplit([...k], known) : 0)
  if (!p) return kanaWordToHangul(k)
  const chars = [...k]
  return `${kanaWordToHangul(chars.slice(0, p).join(''))} ${kanaWordToHangul(chars.slice(p).join(''))}`
}

// ---------- 로마자 ----------

const ROMAJI: Record<string, string> = { a: 'あ', i: 'い', u: 'う', e: 'え', o: 'お' }
// prettier-ignore
const ROMAJI_ROWS: [string, string][] = [
  ['k', 'かきくけこ'], ['g', 'がぎぐげご'], ['s', 'さしすせそ'], ['z', 'ざじずぜぞ'], ['t', 'たちつてと'], ['d', 'だぢづでど'],
  ['n', 'なにぬねの'], ['h', 'はひふへほ'], ['b', 'ばびぶべぼ'], ['p', 'ぱぴぷぺぽ'], ['m', 'まみむめも'], ['r', 'らりるれろ'], ['l', 'らりるれろ'],
]
for (const [c, row] of ROMAJI_ROWS) {
  const kana = [...row]
  kana.forEach((k, j) => (ROMAJI[c + 'aiueo'[j]] = k))
  ROMAJI[`${c}ya`] = `${kana[1]}ゃ`
  ROMAJI[`${c}yu`] = `${kana[1]}ゅ`
  ROMAJI[`${c}yo`] = `${kana[1]}ょ`
}
// prettier-ignore
Object.assign(ROMAJI, {
  shi: 'し', sha: 'しゃ', shu: 'しゅ', sho: 'しょ', she: 'しぇ',
  chi: 'ち', cha: 'ちゃ', chu: 'ちゅ', cho: 'ちょ', che: 'ちぇ',
  tsu: 'つ', fu: 'ふ', dzu: 'づ', tzu: 'づ',
  ji: 'じ', ja: 'じゃ', ju: 'じゅ', jo: 'じょ', je: 'じぇ', jya: 'じゃ', jyu: 'じゅ', jyo: 'じょ',
  ya: 'や', yu: 'ゆ', yo: 'よ', ye: 'いぇ',
  wa: 'わ', wo: 'を', wi: 'うぃ', we: 'うぇ',
  fa: 'ふぁ', fi: 'ふぃ', fe: 'ふぇ', fo: 'ふぉ',
  va: 'ゔぁ', vi: 'ゔぃ', vu: 'ゔ', ve: 'ゔぇ', vo: 'ゔぉ',
})

/** 헵번식 로마자 낱말 하나를 히라가나로. 일본어 소리로 읽을 수 없으면 null (외국 이름 등). */
export function romajiToKana(word: string): string | null {
  const s = word.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/['.-]/g, '')
  if (!/^[a-z]+$/.test(s)) return null
  const vowelOrY = (ch: string | undefined) => !!ch && 'aiueoy'.includes(ch)
  let out = ''
  let i = 0
  while (i < s.length) {
    const c = s[i]
    const next = s[i + 1]
    if (c === 'n' && !vowelOrY(next)) {
      out += 'ん'
      i += next === 'n' && !vowelOrY(s[i + 2]) ? 2 : 1
      continue
    }
    if (c === 'm' && next && 'bpm'.includes(next)) {
      out += 'ん'
      i++
      continue
    }
    if ((c === next && !'aiueon'.includes(c)) || (c === 't' && next === 'c' && s[i + 2] === 'h')) {
      out += 'っ'
      i++
      continue
    }
    // Ohno → おおの
    if (c === 'h' && s[i - 1] === 'o' && !vowelOrY(next)) {
      out += 'お'
      i++
      continue
    }
    let hit = ''
    for (const len of [3, 2, 1]) {
      const t = s.slice(i, i + len)
      if (ROMAJI[t]) {
        hit = t
        break
      }
    }
    if (!hit) return null
    out += ROMAJI[hit]
    i += hit.length
  }
  return out
}

/** 로마자 이름 하나("이름 성")를 "성 이름" 한글로. 읽을 수 없으면 null. "Mari and Aimi"는 "마리 & 아이미". */
function romajiNameToHangul(name: string): string | null {
  const pair = name.split(/\s+(?:and|&)\s+/i)
  if (pair.length > 1) {
    const ko = pair.map(romajiNameToHangul)
    return ko.every(Boolean) ? ko.join(' & ') : null
  }
  const words = romajiWords(name)
  if (!words.length) return null
  const kana = words.map(romajiToKana)
  if (kana.some((k) => !k)) return null
  const ko = kana.map((k) => kanaWordToHangul(k!))
  return (ko.length > 1 ? [ko[ko.length - 1], ...ko.slice(0, -1)] : ko).join(' ')
}

// ---------- 이름 ----------

/**
 * 사람 이름의 한글 표기. 가나가 있으면 가나로, 없으면 로마자로 만든다. 만들 수 없으면 null.
 * 다른 이름은 괄호에 넣는다: "카와카미 유우 (모리노 시즈쿠)"
 */
export function koName(kanji: string | null, kana: string | null, romaji: string | null, known?: KnownParts): string | null {
  const ro = romaji?.trim() ? splitAliases(romaji.trim()) : null
  const romajiNames = ro ? [ro.main, ...ro.aliases].map(romajiWords).filter((w) => w.length) : []
  const kj = kanji?.trim() ? splitAliases(kanji.trim()) : null
  // 서양 배우(アンジェラ・ホワイト / Angela White)는 가나 소리대로 적으면 어색하므로 영어 이름을 쓴다.
  if (kj && ro?.main && /^[ァ-ヺー・\s　A-Za-z.'-]+$/.test(kj.main) && romajiWords(ro.main).some((w) => !romajiToKana(w))) return ro.main
  const kanaText = kana?.trim() || (kj && KANA_ONLY.test(toHiragana(kj.main)) ? kanji!.trim() : '')
  if (kanaText) {
    const k = splitAliases(kanaText)
    if (!k.main) return null
    const main = kanaNameToHangul(k.main, romajiNames, kj?.main ?? null, known)
    const aliases = k.aliases.filter((a) => KANA_ONLY.test(toHiragana(a))).map((a, i) => kanaNameToHangul(a, romajiNames, kj?.aliases[i] ?? null, known))
    return aliases.length ? `${main} (${aliases.join(', ')})` : main
  }
  if (!ro?.main) return null
  const main = romajiNameToHangul(ro.main)
  if (!main) return null
  // "Minami(26)"의 나이 같은 숫자는 그대로, 로마자 다른 이름은 한글로
  const aliases = ro.aliases.map((a) => (/^\d+$/.test(a) ? a : romajiNameToHangul(a))).filter((a): a is string => !!a)
  return aliases.length ? `${main} (${aliases.join(', ')})` : main
}

/** 카드처럼 좁은 곳: 괄호 속 다른 이름을 뺀 본이름 */
export function mainName(name: string): string {
  return name.replace(/\s*[（(][^）)]*[）)]\s*$/, '').trim() || name
}
