// 사용자 기록 IPC: 저장한 검색, 보관함(CSV 가져오기·내보내기), 본 작품 기록.
import fs from 'node:fs'
import path from 'node:path'
import { cleanSavedSearch, MAX_SAVED_SEARCHES, type SavedSearch } from '@shared/savedSearches'
import { dialog, type BrowserWindow } from 'electron'
import type { Api } from '@shared/api'
import { IPC } from '@shared/ipc'
import type { SearchHistoryEntry, Settings } from '@shared/types'
import type { JsonStore } from '../jsonStore'
import type { LibraryStore } from '../library'
import type { SavedSearchAlerts } from '../searchAlerts'
import { logError } from '../appLog'
import { optStrList, strList } from './args'
import type { Handlers, Send } from './register'
import { ensureDir } from './util'

export interface RecordIpcDeps {
  alerts?: SavedSearchAlerts
  searches: JsonStore<SearchHistoryEntry[]>
  savedSearches: JsonStore<SavedSearch[]>
  library: LibraryStore
  settings: JsonStore<Settings>
  win: () => BrowserWindow | null
  send: Send
}

/** 품번 TXT로 내보낼 개수 한도. 보관함에는 개수 한도가 없으므로 실제로 잘려 나가지 않을 만큼 넉넉하게 둔다 (화면이 이상한 값을 보내도 끝없이 쓰지 않게) */
const MAX_TXT_CODES = 200_000

const stamp = () => new Date().toISOString().slice(0, 10).replace(/-/g, '')

export function recordHandlers({
  alerts,
  searches,
  savedSearches,
  library,
  settings,
  win,
  send,
}: RecordIpcDeps): Pick<Handlers<Api>, 'searches' | 'savedSearches' | 'library' | 'history'> {
  /** 저장 창(기본 폴더는 저장 폴더)에서 고른 곳에 내용(data)을 쓴다. 고른 경로, 취소하면 null. */
  const saveAs = async (name: string, filter: { name: string; extensions: string[] }, data: () => string): Promise<string | null> => {
    const r = await dialog.showSaveDialog(win()!, {
      defaultPath: path.join(ensureDir(settings.get().saveDir), name),
      filters: [filter],
    })
    if (r.canceled || !r.filePath) return null
    fs.writeFileSync(r.filePath, data())
    return r.filePath
  }

  return {
    savedSearches: {
      alertStatus: () => alerts?.status() ?? [],
      setAlert: (name, enabled) => {
        if (!alerts) throw new Error('검색 알림이 준비되지 않았습니다')
        return alerts.setEnabled(
          String(name ?? '')
            .trim()
            .slice(0, 100),
          enabled === true,
        )
      },
      seenAlerts: (name) => {
        if (!alerts) throw new Error('검색 알림이 준비되지 않았습니다')
        return alerts.seen(
          String(name ?? '')
            .trim()
            .slice(0, 100),
        )
      },
      list: () => savedSearches.get(),
      save: (raw) => {
        const entry = cleanSavedSearch(raw)
        if (!entry) throw new Error('검색 이름을 입력해 주세요')
        const before = savedSearches.get()
        if (before.length >= MAX_SAVED_SEARCHES && !before.some((s) => s.name === entry.name)) throw new Error(`검색은 ${MAX_SAVED_SEARCHES}개까지 저장할 수 있습니다`)
        const next = [entry, ...before.filter((s) => s.name !== entry.name)]
        savedSearches.set(next)
        if (!savedSearches.flush()) {
          savedSearches.set(before)
          throw new Error('검색을 저장하지 못했습니다. 다시 시도해 주세요')
        }
        void alerts?.changed().catch((e) => logError('저장 검색 알림 변경', e))
        send(IPC.savedSearches.onChanged)
        return next
      },
      remove: (name) => {
        const before = savedSearches.get()
        const next = before.filter(
          (s) =>
            s.name !==
            String(name ?? '')
              .trim()
              .slice(0, 100),
        )
        savedSearches.set(next)
        if (!savedSearches.flush()) {
          savedSearches.set(before)
          throw new Error('저장한 검색을 지우지 못했습니다. 다시 시도해 주세요')
        }
        void alerts?.changed().catch((e) => logError('저장 검색 알림 변경', e))
        send(IPC.savedSearches.onChanged)
        return next
      },
    },
    searches: {
      list: () => searches.get(),
      add: (e) => {
        const label = String(e?.label ?? '').trim()
        if (!label) return
        const entry: SearchHistoryEntry = { label, text: String(e.text ?? ''), terms: Array.isArray(e.terms) ? e.terms : [], at: Date.now() }
        searches.update((list) => [entry, ...list.filter((s) => s.label !== label)].slice(0, 30))
      },
      remove: (label) => searches.update((list) => list.filter((s) => s.label !== label)),
      clear: () => searches.set([]),
    },

    library: {
      list: () => library.list(),
      patch: (code, patch) => {
        const entry = library.patch(String(code), patch ?? {})
        send(IPC.library.onChanged, entry?.code ?? String(code), entry)
        return entry
      },
      remove: (code) => {
        library.remove(String(code))
        send(IPC.library.onChanged, String(code), null)
      },
      importCsv: async () => {
        const r = await dialog.showOpenDialog(win()!, {
          title: 'ShowCover 보관함 CSV 가져오기',
          properties: ['openFile'],
          filters: [{ name: 'CSV', extensions: ['csv'] }],
        })
        if (r.canceled || !r.filePaths[0]) return null
        const result = library.importCsv(fs.readFileSync(r.filePaths[0], 'utf8'))
        send(IPC.library.onReload)
        return result
      },
      exportCsv: (codes) => saveAs(`CoverViewer_보관함_${stamp()}.csv`, { name: 'CSV', extensions: ['csv'] }, () => library.exportCsv(optStrList(codes, MAX_TXT_CODES))),
      exportTxt: (codes) => saveAs(`CoverViewer_품번_${stamp()}.txt`, { name: '텍스트', extensions: ['txt'] }, () => strList(codes, MAX_TXT_CODES).join('\r\n') + '\r\n'),
    },

    history: {
      list: () => library.historyList(),
      add: (code, title) => {
        library.addHistory(String(code), title ?? null)
        send(IPC.history.onChanged)
      },
      remove: (code) => {
        library.removeHistory(String(code))
        send(IPC.history.onChanged)
      },
      clear: () => {
        library.clearHistory()
        send(IPC.history.onChanged)
      },
    },
  }
}
