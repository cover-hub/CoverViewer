import { dialog, type BrowserWindow } from 'electron'
import type { Api } from '@shared/api'
import type { TorrentLibrary } from '../torrentLibrary'
import type { CatalogService } from '../catalog/service'
import type { Handlers } from './register'

export function torrentHandlers(torrents: TorrentLibrary, catalog: CatalogService, win: () => BrowserWindow | null): Pick<Handlers<Api>, 'torrents'> {
  return {
    torrents: {
      status: () => torrents.status(),
      related: () => catalog.relatedCodes(torrents.status().entries.map((e) => e.code)),
      chooseFolder: async () => {
        const r = await dialog.showOpenDialog(win()!, { title: '받은 .torrent 파일이 있는 폴더', properties: ['openDirectory'] })
        return r.canceled || !r.filePaths[0] ? null : torrents.choose(r.filePaths[0])
      },
      refresh: () => torrents.refresh(),
      clearFolder: () => torrents.clear(),
    },
  }
}
