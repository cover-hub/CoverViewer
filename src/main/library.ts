// 개인 보관함(즐겨찾기·확인 표시·메모)과 본 작품 기록. 품번을 열쇠로 쓴다 (ShowCover와 같은 형식).
import { parseCode } from '@shared/codes'
import { parseCsv, toCsv, unescapeCell } from '@shared/csv'
import type { HistoryEntry, ImportResult, LibraryEntry, LibraryPatch } from '@shared/types'
import { JsonStore } from './jsonStore'

const MAX_NOTE = 4000
const MAX_HISTORY = 3000

function cleanEntry(code: string, raw: unknown): LibraryEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Partial<LibraryEntry>
  const now = Date.now()
  return {
    code,
    favorite: r.favorite === true,
    checked: r.checked === true,
    note: typeof r.note === 'string' ? r.note.slice(0, MAX_NOTE) : '',
    title: typeof r.title === 'string' ? r.title : null,
    page: typeof r.page === 'string' ? r.page : null,
    addedAt: typeof r.addedAt === 'number' ? r.addedAt : now,
    updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : now,
  }
}

const isEmpty = (e: LibraryEntry) => !e.favorite && !e.checked && !e.note.trim()

/** AVDBS 페이지 주소만 받는다 (ShowCover 보관함과 같음) */
function safePage(value: string): string | null {
  try {
    const u = new URL(value.trim())
    return u.protocol === 'https:' && u.hostname === 'www.avdbs.com' ? u.href : null
  } catch {
    return null
  }
}

export class LibraryStore {
  private entries: JsonStore<Record<string, LibraryEntry>>
  private history: JsonStore<HistoryEntry[]>

  constructor(entriesFile: string, historyFile: string) {
    this.entries = new JsonStore<Record<string, LibraryEntry>>(entriesFile, {}, (loaded, d) => {
      if (!loaded || typeof loaded !== 'object') return d
      const out: Record<string, LibraryEntry> = {}
      for (const [code, v] of Object.entries(loaded as Record<string, unknown>)) {
        const e = cleanEntry(code, v)
        if (e && !isEmpty(e)) out[code] = e
      }
      return out
    })
    this.history = new JsonStore<HistoryEntry[]>(historyFile, [], (loaded) =>
      Array.isArray(loaded) ? loaded.filter((h): h is HistoryEntry => !!h && typeof h.code === 'string' && typeof h.at === 'number') : [],
    )
  }

  list(): LibraryEntry[] {
    return Object.values(this.entries.get())
  }

  get(code: string): LibraryEntry | null {
    return this.entries.get()[code] ?? null
  }

  /** 바꾼 뒤 내용이 모두 비면 지운다 (ShowCover와 같음). 지웠으면 null. */
  patch(input: string, patch: LibraryPatch): LibraryEntry | null {
    const code = parseCode(input)?.code
    if (!code) throw new Error('품번을 확인할 수 없습니다')
    const now = Date.now()
    const old = this.entries.get()[code]
    const next: LibraryEntry = old ? { ...old } : { code, favorite: false, checked: false, note: '', title: null, page: null, addedAt: now, updatedAt: now }
    if (typeof patch.favorite === 'boolean') next.favorite = patch.favorite
    if (typeof patch.checked === 'boolean') next.checked = patch.checked
    if (typeof patch.note === 'string') {
      if (patch.note.length > MAX_NOTE) throw new Error('메모는 4,000자까지 저장할 수 있습니다')
      next.note = patch.note
    }
    if (patch.title !== undefined) next.title = patch.title || next.title
    next.updatedAt = now
    this.entries.update((all) => {
      const copy = { ...all }
      if (isEmpty(next)) delete copy[code]
      else copy[code] = next
      return copy
    })
    // 메모는 화면이 성공을 확인하고 이동하므로 실제 기록까지 쓴 결과를 돌려준다.
    if (typeof patch.note === 'string' && !this.entries.flush()) throw new Error('메모를 기록 파일에 저장하지 못했습니다. 다시 시도해 주세요')
    return isEmpty(next) ? null : next
  }

  remove(code: string): void {
    this.entries.update((all) => {
      const copy = { ...all }
      delete copy[code]
      return copy
    })
  }

  // ---------- 본 작품 기록 ----------

  historyList(): HistoryEntry[] {
    return this.history.get()
  }

  addHistory(code: string, title: string | null): HistoryEntry {
    const entry: HistoryEntry = { code, title, at: Date.now() }
    this.history.update((list) => [entry, ...list.filter((h) => h.code !== code)].slice(0, MAX_HISTORY))
    return entry
  }

  removeHistory(code: string): void {
    this.history.update((list) => list.filter((h) => h.code !== code))
  }

  clearHistory(): void {
    this.history.set([])
  }

  // ---------- CSV ----------

  /**
   * ShowCover 보관함 CSV나 이 앱이 내보낸 CSV를 합친다.
   * 즐겨찾기·확인 표시는 켜진 쪽을 따르고, 메모는 비어 있는 쪽을 채우거나 다르면 이어 붙인다.
   */
  importCsv(text: string): ImportResult {
    const rows = parseCsv(text)
    if (!rows.length) throw new Error('CSV가 비어 있습니다')
    const head = rows[0].map((h) => h.trim())
    const col = (...names: string[]) => head.findIndex((h) => names.includes(h))
    const cCode = col('품번', 'code')
    if (cCode < 0) throw new Error('"품번" 칸이 없습니다. ShowCover 보관함에서 내보낸 CSV를 고르세요')
    const cFav = col('즐겨찾기', 'favorite')
    const cChk = col('확인 완료', 'checked')
    const cNote = col('메모', 'note')
    const cPage = col('페이지', 'page')
    const cTitle = col('제목', 'title')
    const yes = (v: string | undefined) => !!v && /^(예|y|yes|true|1|o|✓|★)$/i.test(v.trim())
    const result: ImportResult = { added: 0, updated: 0, skipped: 0 }
    const now = Date.now()
    this.entries.update((all) => {
      const copy = { ...all }
      for (const r of rows.slice(1)) {
        const code = parseCode(unescapeCell(r[cCode] ?? ''))?.code
        if (!code) {
          result.skipped++
          continue
        }
        const note = cNote >= 0 ? unescapeCell(r[cNote] ?? '').slice(0, MAX_NOTE) : ''
        const incoming = {
          favorite: cFav >= 0 && yes(r[cFav]),
          checked: cChk >= 0 && yes(r[cChk]),
          note,
          title: cTitle >= 0 ? unescapeCell(r[cTitle] ?? '') || null : null,
          page: cPage >= 0 ? safePage(unescapeCell(r[cPage] ?? '')) : null,
        }
        const old = copy[code]
        if (!old) {
          const e: LibraryEntry = { code, ...incoming, addedAt: now, updatedAt: now }
          if (isEmpty(e)) result.skipped++
          else {
            copy[code] = e
            result.added++
          }
          continue
        }
        const merged: LibraryEntry = {
          ...old,
          favorite: old.favorite || incoming.favorite,
          checked: old.checked || incoming.checked,
          note: !incoming.note || old.note.includes(incoming.note) ? old.note : old.note ? `${old.note}\n${incoming.note}`.slice(0, MAX_NOTE) : incoming.note,
          title: old.title ?? incoming.title,
          page: old.page ?? incoming.page,
        }
        const changed = merged.favorite !== old.favorite || merged.checked !== old.checked || merged.note !== old.note || merged.title !== old.title || merged.page !== old.page
        if (changed) {
          copy[code] = { ...merged, updatedAt: now }
          result.updated++
        } else result.skipped++
      }
      return copy
    })
    return result
  }

  /**
   * 보관함 CSV. 품번 목록을 주면 그 순서대로 (화면의 탭에 보이는 목록) 보관함 또는 표지를 연 기록에 있는 품번만 쓴다.
   * 보관함에 없고 표지를 연 기록에만 있는 품번은 기억해 둔 제목만 채운다 (최근 연 표지 탭). 같은 품번은 한 번만.
   * 품번 목록이 없으면 보관함 전체 (추가한 순).
   */
  exportCsv(codes?: string[]): string {
    const all = this.entries.get()
    const rows: string[][] = []
    const row = (e: LibraryEntry) => [e.code, e.favorite ? '예' : '', e.checked ? '예' : '', e.note, e.page ?? '', e.title ?? '', new Date(e.addedAt).toLocaleDateString('ko-KR')]
    if (codes) {
      const opened = new Map(this.history.get().map((h) => [h.code, h]))
      const seen = new Set<string>()
      for (const code of codes) {
        if (seen.has(code)) continue
        seen.add(code)
        const e = Object.hasOwn(all, code) ? all[code] : undefined
        const h = opened.get(code)
        if (e) rows.push(e.title || !h?.title ? row(e) : row({ ...e, title: h.title }))
        else if (h) rows.push([h.code, '', '', '', '', h.title ?? '', ''])
      }
    } else
      rows.push(
        ...this.list()
          .sort((a, b) => b.addedAt - a.addedAt)
          .map(row),
      )
    return toCsv([['품번', '즐겨찾기', '확인 완료', '메모', '페이지', '제목', '추가한 날'], ...rows])
  }

  flush(): void {
    this.entries.flush()
    this.history.flush()
  }

  replaceAll(entries: Record<string, LibraryEntry>): void {
    this.entries.set(entries)
  }
}
