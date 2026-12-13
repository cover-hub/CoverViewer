// 품번 주소 버튼: 소유자가 설정에 직접 넣은 주소 틀("{code}"가 들어간 https 주소)로 품번마다 주소를 만든다.
// 앱은 주소를 만들어 기본 브라우저로 열기만 하고 그 사이트에 요청하지 않는다. 저장소에는 어떤 사이트 주소도 적지 않는다.
import { parseCode } from './codes'

/** 넣을 수 있는 주소 틀 개수 */
export const CODE_URL_MAX = 8
/** 주소 틀 한 개의 최대 길이 */
export const CODE_URL_LEN = 500
/** 주소 틀에서 품번이 들어갈 자리 */
export const CODE_URL_SLOT = '{code}'

/** "https://" 또는 "http://"로 시작하고 {code}가 있으며, 사이트 이름 부분(주소의 호스트)에는 {code}가 없어야 한다 */
function hostPart(template: string): string | null {
  const m = /^https?:\/\/([^/?#]*)/i.exec(template)
  return m ? m[1] : null
}

/** 쓸 수 있는 주소 틀이면 다듬은 글자, 아니면 null */
export function cleanCodeUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  if (!t || t.length > CODE_URL_LEN || !t.includes(CODE_URL_SLOT)) return null
  const host = hostPart(t)
  // 사이트 이름 자리에는 품번을 넣을 수 없다 (품번으로 다른 사이트를 가리키지 못하게)
  if (!host || host.includes(CODE_URL_SLOT)) return null
  try {
    const u = new URL(t.split(CODE_URL_SLOT).join('X'))
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    if (!u.hostname) return null
  } catch {
    return null
  }
  return t
}

/** 저장된 주소 틀 목록을 다듬는다 (쓸 수 없는 것·겹치는 것을 빼고 CODE_URL_MAX개까지) */
export function cleanCodeUrls(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  for (const x of v) {
    const t = cleanCodeUrl(x)
    if (t && !out.includes(t)) out.push(t)
  }
  return out.slice(0, CODE_URL_MAX)
}

/** 품번으로 주소를 만든다. 틀이 쓸 수 없는 모양이면 null (품번은 글자 그대로 주소에 맞게 인코딩해 넣는다) */
export function buildCodeUrl(template: string, code: string): string | null {
  const t = cleanCodeUrl(template)
  if (!t || !code) return null
  return t.split(CODE_URL_SLOT).join(encodeURIComponent(code))
}

/** 버튼에 적을 이름: 주소의 사이트 이름(www. 뺌). 읽을 수 없으면 틀 그대로 */
export function codeUrlLabel(template: string): string {
  try {
    return new URL(template.split(CODE_URL_SLOT).join('X')).hostname.replace(/^www\./i, '') || template
  } catch {
    return template
  }
}

/** 화면이 보낸 (몇 번째 틀, 품번)으로 열 주소. 품번은 품번 모양일 때만(앞뒤 글자는 떼고) 쓰고, 틀은 설정에 있는 것만 쓴다 */
export function codeUrlFor(templates: readonly string[], index: unknown, code: unknown): string | null {
  const i = Number(index)
  if (!Number.isInteger(i) || i < 0 || i >= templates.length) return null
  const c = parseCode(String(code ?? ''))?.code
  return c ? buildCodeUrl(templates[i], c) : null
}

/** 줄마다 쓸 수 있는지 본다: 빈 줄은 건너뛰고, 쓸 수 없는 줄 번호(1부터)를 모은다 */
export function parseCodeUrlLines(text: string): { urls: string[]; bad: number[]; tooMany: boolean } {
  const urls: string[] = []
  const bad: number[] = []
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return
    const u = cleanCodeUrl(line)
    if (!u) bad.push(i + 1)
    else if (!urls.includes(u)) urls.push(u)
  })
  return { urls, bad, tooMany: urls.length > CODE_URL_MAX }
}
