// 사람 이름: 자동 한글 이름(캐시), 사용자가 고친 이름, 고친 이름으로 찾기.
import { looseKey } from '@shared/kana'
import { koName, type KnownParts } from '@shared/nameKo'
import type { NameOverrides, PersonKind } from '@shared/types'
import type { Row } from './sql'

/**
 * 이름 검색 키의 づ·ず 차이: 한글 "즈"는 ず(s)로 읽히지만 데이터의 みづき는 つ 줄(t)로 저장돼 있다.
 * "su"마다 "tu"로도 바꿔 찾는다 (미즈키 → misuki, mituki).
 */
export function looseVariants(key: string): string[] {
  const parts = key.split('su')
  if (parts.length === 1) return [key]
  if (parts.length > 4) return [key, parts.join('tu')]
  let out = [parts[0]]
  for (const p of parts.slice(1)) out = out.flatMap((x) => [`${x}su${p}`, `${x}tu${p}`])
  return out
}

export class PersonNames {
  /** 사용자가 고친 한글 이름 ("actress:123" → 이름) */
  private overrides = new Map<string, string>()
  /** 로마자로 나눈 이름에서 모은 성·이름 (로마자가 없는 이름을 나눌 때) */
  private known: KnownParts | undefined
  private koCache = new Map<string, string | null>()

  setOverrides(map: NameOverrides): void {
    this.overrides = new Map(Object.entries(map ?? {}).filter(([, v]) => typeof v === 'string' && v.trim()))
  }

  setKnown(known: KnownParts): void {
    this.known = known
    this.koCache.clear()
  }

  /** 한글 이름 (자동). 사용자가 고친 이름은 화면이 덮어쓴다. */
  personKo(kind: PersonKind, r: Row): string | null {
    const key = `${kind}:${r.id}`
    let v = this.koCache.get(key)
    if (v === undefined) {
      v = koName((r.kanji as string | null) ?? null, (r.kana as string | null) ?? null, (r.romaji as string | null) ?? null, this.known)
      if (this.koCache.size > 50_000) this.koCache.clear()
      this.koCache.set(key, v)
    }
    return v
  }

  /** 사용자가 고친 이름이 있으면 그것, 없으면 자동 한글 이름 */
  koShown(kind: PersonKind, r: Row): string | null {
    return this.overrides.get(`${kind}:${r.id}`) ?? this.personKo(kind, r)
  }

  /** 사용자가 고친 이름 중 입력과 맞는 사람 (글자 그대로 또는 발음 키) */
  overrideIds(compact: string, key: string): Record<PersonKind, number[]> {
    const out: Record<PersonKind, number[]> = { actress: [], actor: [], director: [] }
    if (!compact) return out
    for (const [k, name] of this.overrides) {
      const [kind, id] = k.split(':') as [PersonKind, string]
      if (!out[kind]) continue
      const n = name.replace(/\s+/g, '').toLowerCase()
      const nk = looseKey(name)
      if (n.includes(compact) || (key.length >= 2 && looseVariants(key).some((v) => nk.includes(v)))) out[kind].push(Number(id))
    }
    return out
  }
}
