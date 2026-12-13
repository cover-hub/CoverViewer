// 배우 이름을 한글로도 찾기 위한 "느슨한 발음 키".
// 일본어 가나·로마자 이름과 한글 표기를 같은 키로 바꿔 비교한다.
//   あおいつかさ / Tsukasa Aoi / 아오이 츠카사 → "aoitukasa"
// 한국어 표기에서 흔히 생기는 차이는 무시한다.
//   - 탁음·반탁음: が=か, ぱ=ば=は (카/가, 파/바/하)
//   - 장음: こう=こ, ゆう=ゆ, おお=お (코/코우, 유/유우)
//   - 촉음 っ, 장음 기호 ー
//   - さ·た행 요음의 y: しゃ=さ, ちょ=と (샤/사, 쵸/초)
// ん은 N으로 남긴다 (신무라 → siNmura).

type Mora = [consonant: string, vowel: string]

const ROWS: Record<string, string> = {
  あいうえお: '',
  かきくけこ: 'k',
  がぎぐげご: 'k',
  さしすせそ: 's',
  ざじずぜぞ: 's',
  たちつてと: 't',
  だぢづでど: 't',
  なにぬねの: 'n',
  はひふへほ: 'h',
  ばびぶべぼ: 'h',
  ぱぴぷぺぽ: 'h',
  まみむめも: 'm',
  らりるれろ: 'r',
}
const VOWELS = ['a', 'i', 'u', 'e', 'o']
const KANA: Record<string, Mora> = {}
for (const [row, c] of Object.entries(ROWS)) [...row].forEach((ch, i) => (KANA[ch] = [c, VOWELS[i]]))
Object.assign(KANA, {
  や: ['y', 'a'],
  ゆ: ['y', 'u'],
  よ: ['y', 'o'],
  わ: ['w', 'a'],
  ゐ: ['', 'i'],
  ゑ: ['', 'e'],
  を: ['', 'o'],
  ゔ: ['h', 'u'],
})
const SMALL_Y: Record<string, string> = { ゃ: 'a', ゅ: 'u', ょ: 'o' }
const SMALL_V: Record<string, string> = { ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o' }

/** 장음 정리와 さ·た행 요음 처리 뒤 키 문자열로 */
function finish(morae: Mora[]): string {
  const out: Mora[] = []
  for (const [c, v] of morae) {
    const prev = out[out.length - 1]
    if (c === '' && prev && prev[0] !== 'N') {
      const pv = prev[1].slice(-1)
      // こう·ゆう·おお: 앞이 o·u로 끝나면 뒤의 u·o는 장음으로 본다.
      if ((v === 'u' && (pv === 'o' || pv === 'u')) || (v === 'o' && pv === 'o')) continue
    }
    out.push([c, (c === 's' || c === 't') && v.startsWith('y') ? v.slice(1) : v])
  }
  return out.map(([c, v]) => (c === 'N' ? 'N' : c + v)).join('')
}

function toHiragana(text: string): string {
  return text.replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
}

export function kanaToLoose(text: string): string {
  const morae: Mora[] = []
  for (const ch of toHiragana(text.normalize('NFKC'))) {
    const k = KANA[ch]
    if (k) morae.push([...k] as Mora)
    else if (ch === 'ん') morae.push(['N', ''])
    else if (SMALL_Y[ch] && morae.length) {
      const last = morae[morae.length - 1]
      // きゃ: き(k,i) + ゃ → k,ya
      if (last[1] === 'i') morae[morae.length - 1] = [last[0], 'y' + SMALL_Y[ch]]
    } else if (SMALL_V[ch] && morae.length) {
      // ふぁ·てぃ: 앞 소리의 모음을 바꾼다.
      morae[morae.length - 1] = [morae[morae.length - 1][0], SMALL_V[ch]]
    }
    // っ, ー, 한자, 기호는 건너뛴다.
  }
  return finish(morae)
}

// ---------- 한글 ----------

const INITIAL = ['k', 'k', 'n', 't', 't', 'r', 'm', 'h', 'h', 's', 's', '', 's', 't', 't', 'k', 't', 'h', 'h']
// ㅏ ㅐ ㅑ ㅒ ㅓ ㅔ ㅕ ㅖ ㅗ ㅘ ㅙ ㅚ ㅛ ㅜ ㅝ ㅞ ㅟ ㅠ ㅡ ㅢ ㅣ
const MEDIAL = ['a', 'e', 'ya', 'e', 'o', 'e', 'yo', 'e', 'o', 'wa', 'e', 'e', 'yo', 'u', 'o', 'e', 'i', 'yu', 'u', 'i', 'i']
// 받침 ㄴ·ㅁ·ㅇ은 ん, 나머지는 촉음 등으로 보고 버린다.
const FINAL_N = new Set([4, 16, 21])

export function hangulToLoose(text: string): string {
  const morae: Mora[] = []
  for (const ch of text.normalize('NFC')) {
    const code = ch.charCodeAt(0) - 0xac00
    if (code < 0 || code > 11171) continue
    const ini = Math.floor(code / 588)
    const med = Math.floor((code % 588) / 28)
    const fin = code % 28
    let c = INITIAL[ini]
    let v = MEDIAL[med]
    // 쓰·쯔 → つ
    if ((ini === 10 || ini === 13) && med === 18) c = 't'
    if (v === 'wa') {
      if (c === '') c = 'w'
      v = 'a'
    } else if (c === '' && v.startsWith('y')) {
      c = 'y'
      v = v.slice(1)
    }
    morae.push([c, v])
    if (FINAL_N.has(fin)) morae.push(['N', ''])
  }
  return finish(morae)
}

// ---------- 로마자 ----------

// prettier-ignore
const ROMAJI_CONS: Record<string, string> = {
  k: 'k', g: 'k', s: 's', z: 's', j: 's', t: 't', d: 't', c: 't', n: 'n', h: 'h', f: 'h', b: 'h', p: 'h', v: 'h', m: 'm', y: 'y', r: 'r', l: 'r', w: 'w',
}

export function romajiToLoose(text: string): string {
  const s = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
  const morae: Mora[] = []
  let i = 0
  const isVowel = (ch: string | undefined) => !!ch && 'aiueo'.includes(ch)
  while (i < s.length) {
    const ch = s[i]
    if (isVowel(ch)) {
      morae.push(['', ch])
      i++
      continue
    }
    // ん: n 뒤에 모음·y가 없으면
    if (ch === 'n' && !isVowel(s[i + 1]) && s[i + 1] !== 'y') {
      morae.push(['N', ''])
      i += s[i + 1] === 'n' && !isVowel(s[i + 2]) ? 2 : 1
      continue
    }
    // 촉음: 같은 자음 두 번, tch
    if (s[i + 1] === ch && ch !== 'n') {
      i++
      continue
    }
    if (ch === 't' && s[i + 1] === 'c' && s[i + 2] === 'h') {
      i++
      continue
    }
    const two = s.slice(i, i + 2)
    const three = s.slice(i, i + 3)
    let c: string | undefined
    let len = 1
    if (three === 'tsu') {
      morae.push(['t', 'u'])
      i += 3
      continue
    }
    if (two === 'sh' || two === 'ch') {
      c = two === 'sh' ? 's' : 't'
      len = 2
    } else c = ROMAJI_CONS[ch]
    if (!c) {
      i++
      continue
    }
    let j = i + len
    let y = ''
    if (s[j] === 'y' && c !== 'y' && isVowel(s[j + 1])) {
      y = 'y'
      j++
    }
    if (!isVowel(s[j])) {
      i = j
      continue
    }
    morae.push([c, y + s[j]])
    i = j + 1
  }
  return finish(morae)
}

/** 검색어를 키로. 한글·가나·로마자 중 들어 있는 글자로 판단한다. 키를 만들 수 없으면 ''. */
export function looseKey(text: string): string {
  const t = text.normalize('NFKC')
  if (/[가-힣]/.test(t)) return hangulToLoose(t)
  if (/[ぁ-ヿ]/.test(t)) return kanaToLoose(t)
  if (/^[\sA-Za-z\-'.]+$/.test(t)) return romajiToLoose(t)
  return ''
}

/** 배우 한 명의 비교용 키들. 로마자는 "이름 성" 순서라 뒤집은 것도 넣는다. '|'로 잇는다. */
export function personLooseKeys(kana: string | null, romaji: string | null): string {
  const keys = new Set<string>()
  if (kana) keys.add(kanaToLoose(kana))
  if (romaji) {
    const parts = romaji.trim().split(/\s+/)
    keys.add(romajiToLoose(parts.join('')))
    if (parts.length > 1) keys.add(romajiToLoose([...parts].reverse().join('')))
  }
  keys.delete('')
  return [...keys].join('|')
}
