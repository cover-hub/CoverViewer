import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { cleanTorrentState, EMPTY_TORRENTS, type TorrentSnapshot, type TorrentState, type TorrentStatus } from '@shared/torrents'
import { DATA } from '../../src/main/dataFiles'
import { JsonStore } from '../../src/main/jsonStore'
import { TorrentLibrary } from '../../src/main/torrentLibrary'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)
const snapshot = (code: string): TorrentSnapshot => ({ scannedAt: 10, files: 1, unmatched: 0, entries: [{ code, at: 5, files: 1 }] })
function fixture(initial = '') {
  const dir = tmpDir('torrent-library-')
  const cache = path.join(dir, DATA.torrents)
  const store = new JsonStore<TorrentState>(cache, { folder: '', snapshot: EMPTY_TORRENTS }, cleanTorrentState)
  let folder = initial
  const events: TorrentStatus[] = []
  const scan = vi.fn(async () => snapshot('ABC-001'))
  const service = new TorrentLibrary({
    store,
    folder: () => folder,
    saveFolder: (value) => {
      folder = value
    },
    emit: (s) => events.push(s),
    scan,
  })
  return {
    dir,
    cache,
    store,
    scan,
    service,
    events,
    setFolder: (value: string) => {
      folder = value
    },
  }
}

describe('받은 토렌트 캐시와 폴더 선택', () => {
  it('정상 선택만 폴더와 결과를 저장하고 다시 열어도 품번·날짜를 유지한다', async () => {
    const f = fixture()
    const folder = path.join(f.dir, '원본')
    fs.mkdirSync(folder)
    const original = path.join(folder, 'ABC-001.torrent')
    fs.writeFileSync(original, '그대로')
    try {
      expect(await f.service.choose(folder)).toMatchObject({ folder, entries: snapshot('ABC-001').entries, busy: false, error: null })
      expect(f.events.map((s) => s.busy)).toEqual([true, false])
      f.store.flush()
      const reopened = new JsonStore(f.cache, { folder: '', snapshot: EMPTY_TORRENTS }, cleanTorrentState)
      expect(reopened.get()).toEqual({ folder, snapshot: snapshot('ABC-001') })
      reopened.flush()
      expect(fs.readFileSync(original, 'utf8')).toBe('그대로')
    } finally {
      f.store.flush()
    }
  })

  it('다시 읽기·다른 폴더 선택 실패는 이전 정상 결과와 고른 폴더를 보존한다', async () => {
    const f = fixture()
    const old = path.join(f.dir, '원래')
    try {
      await f.service.choose(old)
      f.scan.mockRejectedValue(new Error('읽기 실패'))
      for (const run of [() => f.service.refresh(), () => f.service.choose(path.join(f.dir, '다른 곳'))]) {
        expect(await run()).toMatchObject({ folder: old, entries: snapshot('ABC-001').entries, busy: false, error: expect.stringContaining('읽기 실패') })
        expect(f.store.get()).toEqual({ folder: old, snapshot: snapshot('ABC-001') })
      }
    } finally {
      f.store.flush()
    }
  })

  it('빈 폴더의 정상 결과는 이전 품번을 비우고 해제는 원본 파일을 보존한다', async () => {
    const f = fixture()
    const folder = path.join(f.dir, '원본')
    fs.mkdirSync(folder)
    const original = path.join(folder, 'ABC-001.torrent')
    fs.writeFileSync(original, '그대로')
    try {
      await f.service.choose(folder)
      f.scan.mockResolvedValue({ ...EMPTY_TORRENTS, scannedAt: 20 })
      expect((await f.service.refresh()).entries).toEqual([])
      expect(f.service.clear()).toMatchObject({ folder: '', entries: [], scannedAt: null })
      expect(f.store.get()).toEqual({ folder: '', snapshot: EMPTY_TORRENTS })
      expect(fs.readFileSync(original, 'utf8')).toBe('그대로')
    } finally {
      f.store.flush()
    }
  })

  it('다른 폴더의 캐시를 쓰지 않고 읽는 동안 설정이 바뀐 결과도 저장하지 않는다', async () => {
    const f = fixture()
    const old = path.join(f.dir, '원래')
    let finish!: (s: TorrentSnapshot) => void
    try {
      await f.service.choose(old)
      f.scan.mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
      const reading = f.service.refresh()
      f.setFolder(path.join(f.dir, '다른 곳'))
      expect(f.service.status().entries).toEqual([])
      finish(snapshot('ABC-002'))
      expect((await reading).entries).toEqual([])
      expect(f.store.get()).toEqual({ folder: old, snapshot: snapshot('ABC-001') })
    } finally {
      f.store.flush()
    }
  })

  it('읽는 중에는 선택·해제를 막으며 앱을 끈 뒤 늦은 결과는 저장·알림에 쓰지 않는다', async () => {
    const f = fixture(path.join(tmpDir('torrent-folder-'), '원본'))
    let finish!: (s: TorrentSnapshot) => void
    try {
      f.scan.mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
      const reading = f.service.refresh()
      expect(() => f.service.clear()).toThrow('읽는 중')
      await expect(f.service.choose(f.dir)).rejects.toThrow('읽는 중')
      f.service.close()
      finish(snapshot('ABC-002'))
      await reading
      expect(f.store.get().snapshot).toEqual(EMPTY_TORRENTS)
      expect(f.events).toHaveLength(1)
      await expect(f.service.refresh()).rejects.toThrow('끄는 중')
    } finally {
      f.store.flush()
    }
  })
})
