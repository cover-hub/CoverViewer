import { describe, expect, it } from 'vitest'
import { TORRENT_WEIGHT } from '@shared/taste'
import type { LibraryEntry, TasteOptions } from '@shared/types'
import type { VideoFile } from '@shared/videoTypes'
import { cleanTasteOptions, tasteRequest } from '../../src/main/taste'
import { defaultSettings, sanitizeSettings } from '../../src/main/settings'
import { receivedEntries, torrentDate, torrentLabel, torrentRows } from '../../src/renderer/src/torrentView'

describe('받은 토렌트 표시와 취향 입력', () => {
  const opts: TasteOptions = { mode: 'all', period: 'all', upcoming: false, showViewed: false }
  const files = [{ code: 'ABC-001', kind: 'catalog', name: 'ABC-001.mp4' }] as VideoFile[]
  const library = [{ code: 'ABC-002', favorite: true }] as LibraryEntry[]
  const codes = ['ABC-001', 'ABC-002', 'ABC-003', 'ABC-003']
  it('기본은 취향에 더하지 않고 추천에서 숨긴다. 켜도 기존 씨앗에 중복 가산하지 않는다', () => {
    const input = (useTaste: boolean) => tasteRequest(files, {}, library, [], opts, [], null, { torrents: { codes, useTaste } })
    expect(input(false).seeds.map((s) => s.code)).toEqual(['ABC-001', 'ABC-002'])
    expect(input(false).downloaded).toEqual({ codes: codes.slice(0, 3), filter: 'hide' })
    const on = input(true)
    expect(on.seeds.slice(0, 2)).toEqual(input(false).seeds)
    expect(on.seeds[2]).toEqual({ code: 'ABC-003', weight: TORRENT_WEIGHT })
    expect(on.torrentSeeds).toEqual(['ABC-003'])
    expect(on.counts.torrents).toBe(1)
    expect(TORRENT_WEIGHT).toBeLessThan(1)
    expect(on.exclude).toContain('ABC-002')
  })
  it('화면이 보낸 필터는 아는 값만 받으며 품번 목록과 취향 반영은 main 기록을 쓴다', () => {
    expect(cleanTasteOptions({ ...opts, downloaded: 'only' }).downloaded).toBe('only')
    expect(cleanTasteOptions({ ...opts, downloaded: 'all' }).downloaded).toBe('all')
    expect(cleanTasteOptions({ ...opts, downloaded: { codes: ['FAKE-001'] } }).downloaded).toBeUndefined()
    const defaults = defaultSettings('save')
    expect(defaults.torrentTaste).toBe(false)
    expect(sanitizeSettings({ torrentTaste: 'true' }, defaults).torrentTaste).toBe(false)
  })
  it('내 영상에 없거나 있는 품번으로 거르고 날짜 내림차순으로 한 번씩 보인다', () => {
    const entries = [
      { code: 'ABC-001', at: 10, files: 2 },
      { code: 'ABC-002', at: 30, files: 1 },
      { code: 'XYZ-003', at: 20, files: 1 },
    ]
    // 연결 여부를 읽지 않는다: 오프라인 드라이브도 보유다.
    const owned = new Map([['ABC-001', { online: false }]])
    expect(torrentRows(entries, owned, 'lack', '').map((r) => r.code)).toEqual(['ABC-002', 'XYZ-003'])
    expect(torrentRows(entries, owned, 'have', '')).toEqual([entries[0]])
    expect(torrentRows(entries, owned, 'all', 'abc 00').map((r) => r.code)).toEqual(['ABC-002', 'ABC-001'])
    expect(entries[0].code).toBe('ABC-001')
  })
  it('고정된 수정 날짜를 표시하며 잘못된 날짜는 추측하지 않는다', () => {
    const at = new Date(2025, 0, 2, 12).getTime()
    expect(torrentDate(at)).toBe('2025-01-02')
    expect(torrentLabel({ code: 'ABC-001', at, files: 1 })).toBe('받음 · 2025-01-02')
    expect(torrentDate(NaN)).toBe('날짜 모름')
    expect(torrentDate(0)).toBe('날짜 모름')
  })
  it('받은 다른 판은 대표 카드에도 표시하며 원래 품번을 보유했으면 없는 목록에서 뺀다', () => {
    const entries = [
      { code: 'TKABC-004', at: 20, files: 1 },
      { code: 'ABC-004D', at: 10, files: 1 },
    ]
    const groups = { 'TKABC-004': ['ABC-004', 'TKABC-004', 'ABC-004D'], 'ABC-004D': ['ABC-004', 'TKABC-004', 'ABC-004D'] }
    const received = receivedEntries(entries, groups)
    expect(torrentLabel(received.get('ABC-004')!)).toBe(torrentLabel(entries[1]))
    const owned = new Map([['ABC-004', { online: false }]])
    expect(torrentRows(entries, owned, 'lack', '', groups)).toEqual([])
    expect(torrentRows(entries, owned, 'have', '', groups)).toEqual(entries)
    expect(receivedEntries(entries, {}).has('ABC-004')).toBe(false)
  })
})
