import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { dialog } from 'electron'
import { EMPTY_TORRENTS, type TorrentStatus } from '@shared/torrents'
import { catalogHandlers } from '../../src/main/ipc/catalog'
import { torrentHandlers } from '../../src/main/ipc/torrents'
import { defaultSettings } from '../../src/main/settings'
import type { CatalogService } from '../../src/main/catalog/service'
import { cleanTmp, tmpDir } from './tmp'
import { openFakeCatalog } from './catalogFixture'
import { CatalogQueries, openCatalogDb } from '../../src/main/catalog/queries'

vi.mock('electron', () => ({ dialog: { showOpenDialog: vi.fn() } }))
afterAll(cleanTmp)

describe('받은 토렌트 IPC와 같은 작품 판 연결', () => {
  it('관련 품번은 같은 작품만 이어 주며 데이터 밖 품번은 그대로 남긴다', () => {
    const dir = tmpDir('torrent-related-')
    const fake = openFakeCatalog(dir)
    fake.close()
    const write = new DatabaseSync(path.join(dir, 'catalog.db'))
    write.exec('INSERT INTO work_edition VALUES (8, 4), (7, 1)')
    write.close()
    const { db } = openCatalogDb(path.join(dir, 'catalog.db'))
    const q = new CatalogQueries(db)
    try {
      q.openEditions()
      expect(q.relatedCodes(['ABC-004', 'TKABC-004', 'ABC-001', 'XYZ-005', 'NOTIN-001'])).toEqual({
        'ABC-004': ['ABC-004', 'TKABC-004'],
        'TKABC-004': ['TKABC-004', 'ABC-004'],
        'ABC-001': ['ABC-001', 'ABC-001D'],
        'XYZ-005': ['XYZ-005'],
        'NOTIN-001': ['NOTIN-001'],
      })
      expect(q.relatedCodes([])).toEqual({})
    } finally {
      db.close()
    }
  })
  it('관련 품번 요청은 화면 품번을 받지 않고 캐시에서 고른다. 폴더 선택 취소는 저장하지 않는다', async () => {
    const folder = path.resolve('tests/.tmp/torrent-selected')
    const state: TorrentStatus = { ...EMPTY_TORRENTS, folder, error: null, busy: false, entries: [{ code: 'ABC-004', at: 1, files: 1 }] }
    const choose = vi.fn(async () => state)
    const relatedCodes = vi.fn(async (codes: string[]) => Object.fromEntries(codes.map((c) => [c, [c]])))
    const h = torrentHandlers({ status: () => state, choose } as never, { relatedCodes } as unknown as CatalogService, () => null).torrents
    expect(await h.related()).toEqual({ 'ABC-004': ['ABC-004'] })
    expect(relatedCodes).toHaveBeenCalledWith(['ABC-004'])
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: true, filePaths: [] })
    expect(await h.chooseFolder()).toBeNull()
    expect(choose).not.toHaveBeenCalled()
    vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({ canceled: false, filePaths: [folder] })
    await h.chooseFolder()
    expect(choose).toHaveBeenCalledWith(folder)
  })
  it('폴더 해제 뒤 화면의 받은 것만 선택이 남아 있어도 추천 조건을 막지 않는다', async () => {
    const settings = { ...defaultSettings('save'), torrentTaste: true }
    let folder = path.resolve('tests/.tmp/torrent-selected')
    const taste = vi.fn(async () => null)
    const h = catalogHandlers({
      catalog: { taste } as unknown as CatalogService,
      follows: {} as never,
      library: { list: () => [], historyList: () => [] } as never,
      videos: () => null,
      settings: { get: () => settings } as never,
      picks: { get: () => ({ seen: null }) } as never,
      torrents: { status: () => ({ ...EMPTY_TORRENTS, folder, entries: [{ code: 'ABC-004', at: 1, files: 1 }] }) } as never,
      win: () => null,
    })
    const opts = { mode: 'all' as const, period: 'all' as const, upcoming: false, showViewed: false, downloaded: 'only' as const }
    await h.taste(opts)
    expect(taste).toHaveBeenLastCalledWith(expect.objectContaining({ downloaded: { codes: ['ABC-004'], filter: 'only' }, torrentSeeds: ['ABC-004'] }))
    folder = ''
    await h.taste(opts)
    const request = (taste.mock.calls.at(-1) as unknown as [Record<string, unknown>])[0]
    expect(request.downloaded).toBeUndefined()
    expect(request.torrentSeeds).toBeUndefined()
    expect(request.seeds).toEqual([])
  })
})
