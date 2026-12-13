// 표지 IPC: 표지 정보·실패 이유, 직접 고른 표지 주소, 표지 저장 (하나·여럿).
import fs from 'node:fs'
import path from 'node:path'
import { dialog, type BrowserWindow } from 'electron'
import type { Api, CoverRef } from '@shared/api'
import { coverFileName } from '@shared/codes'
import { IPC } from '@shared/ipc'
import type { Settings } from '@shared/types'
import type { CoverResolver } from '../covers'
import { EXT } from '../imageSize'
import type { JsonStore } from '../jsonStore'
import { strOrNull } from './args'
import type { Handlers, Send } from './register'
import { ensureDir } from './util'

export interface CoverIpcDeps {
  resolver: CoverResolver
  settings: JsonStore<Settings>
  win: () => BrowserWindow | null
  send: Send
}

export function coverHandlers({ resolver, settings, win, send }: CoverIpcDeps): Pick<Handlers<Api>, 'covers'> {
  const resolveRef = (ref: CoverRef, force = false) =>
    ref.id !== null && ref.id !== undefined ? resolver.forWork(Number(ref.id), force) : resolver.forCode(String(ref.code), force)

  return {
    covers: {
      info: async (ref) => {
        const hit = await resolveRef(ref)
        return { url: hit.url, width: hit.width, height: hit.height, source: hit.source }
      },
      failure: (code) => resolver.failure(String(code)),
      override: (code) => resolver.override(String(code)),
      // 없거나 빈 글자는 지우기. 주소가 https인지·사용자 정보가 없는지는 resolver가 불러오기 전에 가린다
      setOverride: (code, url) => resolver.setOverride(String(code), strOrNull(url)),
      save: async (ref) => {
        const hit = await resolveRef(ref)
        const s = settings.get()
        const r = await dialog.showSaveDialog(win()!, {
          defaultPath: path.join(ensureDir(s.saveDir), coverFileName(ref.code, hit.width, hit.height, EXT[hit.type])),
          filters: [{ name: '이미지', extensions: [EXT[hit.type]] }],
        })
        if (r.canceled || !r.filePath) return null
        fs.writeFileSync(r.filePath, hit.data)
        settings.set({ ...settings.get(), saveDir: path.dirname(r.filePath) })
        return r.filePath
      },
      saveMany: async (refs) => {
        const r = await dialog.showOpenDialog(win()!, {
          title: '표지를 저장할 폴더',
          defaultPath: ensureDir(settings.get().saveDir),
          properties: ['openDirectory', 'createDirectory'],
        })
        if (r.canceled || !r.filePaths[0]) return null
        const dir = r.filePaths[0]
        settings.set({ ...settings.get(), saveDir: dir })
        // 배열이 아니면 빈 목록, 원소는 id·code 모양으로 다시 만들고 객체가 아닌 것은 뺀다
        const list = (Array.isArray(refs) ? refs : [])
          .slice(0, 2000)
          .filter((r) => r !== null && typeof r === 'object' && (r.id != null || r.code != null))
          .map((r): CoverRef => ({ id: r.id === null || r.id === undefined ? null : Number(r.id), code: String(r.code ?? '') }))
        let saved = 0
        let failed = 0
        let next = 0
        const worker = async () => {
          while (next < list.length) {
            const ref = list[next++]
            try {
              const hit = await resolveRef(ref)
              let file = path.join(dir, coverFileName(ref.code, hit.width, hit.height, EXT[hit.type]))
              for (let n = 2; fs.existsSync(file); n++) file = file.replace(/(?: \(\d+\))?(\.\w+)$/, ` (${n})$1`)
              await fs.promises.writeFile(file, hit.data)
              saved++
            } catch {
              failed++
            }
            send(IPC.covers.onSaveProgress, saved + failed, list.length)
          }
        }
        await Promise.all([worker(), worker(), worker()])
        return { saved, failed, dir }
      },
    },
  }
}
