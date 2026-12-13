// 예전 가져오기가 CID 그대로 남긴 품번만 메모리 별칭으로 잇는다. 작품 DB에는 쓰지 않는다.
import type { DatabaseSync } from 'node:sqlite'
import { codeFromCid, type CodeParts } from '@shared/codes'

export class CodeAliases {
  private byCode = new Map<string, number>()
  private byId = new Map<number, CodeParts>()
  private storedByCode = new Map<string, string>()
  private prefixes = new Set<string>()

  constructor(private db: DatabaseSync) {
    // 번호는 작은 계열 색인에서 먼저 찾고, 그 행의 CID만 읽는다.
    const rows = db.prepare('SELECT id, code, cid FROM work WHERE id IN (SELECT id FROM work WHERE num = 0) AND code = upper(cid)').all() as {
      id: number
      code: string
      cid: string
    }[]
    const candidates = new Map<string, { id: number; stored: string; parts: CodeParts }[]>()
    for (const r of rows) {
      const parts = codeFromCid(r.cid)
      if (!parts || parts.num <= 0 || parts.code === r.code) continue
      const list = candidates.get(parts.code) ?? []
      list.push({ id: Number(r.id), stored: r.code, parts })
      candidates.set(parts.code, list)
    }
    const existing = new Set(this.directIds([...candidates.keys()]).keys())
    for (const [code, list] of candidates) {
      // 정상 행 우선. 옛 행끼리도 겹치면 어느 작품인지 추정하지 않는다.
      if (existing.has(code) || list.length !== 1) continue
      const { id, stored, parts } = list[0]
      this.byCode.set(code, id)
      this.byId.set(id, parts)
      this.storedByCode.set(code, stored)
      this.prefixes.add(parts.prefix)
    }
    db.function('catalog_code', { deterministic: true }, (id: unknown, code: unknown) => this.code(Number(id), String(code)))
    db.function('catalog_stored', { deterministic: true }, (code: unknown) => this.storedCode(String(code)))
  }

  private directIds(codes: string[]): Map<string, number> {
    if (!codes.length) return new Map()
    const rows = this.db.prepare('SELECT id, code FROM work WHERE code IN (SELECT value FROM json_each(?))').all(JSON.stringify(codes)) as { id: number; code: string }[]
    return new Map(rows.map((r) => [r.code, Number(r.id)]))
  }

  idsByCodes(codes: string[]): Map<string, number> {
    const ids = this.directIds(codes)
    for (const code of codes) {
      const id = this.byCode.get(code)
      if (!ids.has(code) && id !== undefined) ids.set(code, id)
    }
    return ids
  }

  fallback(code: string): number | undefined {
    return this.byCode.get(code)
  }

  code(id: number, stored: string): string {
    return this.byId.get(id)?.code ?? stored
  }

  storedCode(code: string): string {
    return this.storedByCode.get(code) ?? code
  }

  hasPrefix(prefix: string): boolean {
    return this.prefixes.has(prefix)
  }
}
