import { describe, expect, it } from 'vitest'
import type { MediaInfoLite, VideoListing } from '../../src/shared/videoTypes'
import { ownedListing, withMedia, withThumb } from '../../src/renderer/src/videoListing'
import { createDupIndex, findDupGroups, pickKeep } from '../../src/renderer/src/dups'
import { workPlayback } from '../../src/renderer/src/videoFormat'
import { file, root } from './viewFixture'

const info: MediaInfoLite = { w: 1920, h: 1080, d: 120, v: 'h264' }
const listing = (): VideoListing => ({
  files: [file('SCT-001.mp4', { id: 'one', duration: 90 }), file('SCT-002.mp4', { id: 'two' })],
  roots: [root('r')],
  status: { scanning: false, message: '', thumbs: { ffmpeg: null, done: 0, total: 0, probed: 0, probeTotal: 0, running: false, paused: false } },
  options: { staleRescan: false, staleMinutes: 30 },
  notDup: [],
})

describe('작품별 파일 참조와 중복 구독', () => {
  it('바뀐 작품만 새로 묶고 재생 선택·중복의 해상도 판단은 최신 파일을 쓴다', () => {
    const first = file('SCT-001.mp4', { code: 'SCT-001', width: 1920, height: 1080 })
    const copy = file('SCT-001 copy.mp4', { code: 'SCT-001', size: 200, width: 1280, height: 720 })
    const other = file('SCT-002.mp4', { code: 'SCT-002' })
    const roots = new Map([['r', root('r')]])
    const owned = ownedListing([first, copy, other], roots, new Map())
    const index = createDupIndex()
    const groups = index(owned, new Set())
    expect(pickKeep(groups[0].files, () => false)).toBe(first)
    const changed = { ...copy, width: 3840, height: 2160 }
    const next = ownedListing([first, changed, other], roots, owned)
    expect(next.get('SCT-002')).toBe(owned.get('SCT-002'))
    expect(next.get('SCT-001')).not.toBe(owned.get('SCT-001'))
    expect(owned.get('SCT-001')!.files).toContain(copy)
    const after = index(next, new Set())
    expect(after).toEqual(findDupGroups(next, new Set()))
    expect(pickKeep(after[0].files, () => false)).toBe(changed)
    expect(workPlayback(next.get('SCT-001'), () => true)).toEqual([changed])
  })

  it('품번 없는 파일만 바뀌면 보유·품번 중복은 그대로이며 폴더 연결·파일 교체는 반영한다', () => {
    const f = file('SCT-001.mp4', { code: 'SCT-001' })
    const none = file('unknown.mp4', { code: null, kind: 'none' })
    const roots = new Map([['r', root('r')]])
    const owned = ownedListing([f, none], roots, new Map())
    expect(ownedListing([f, { ...none, thumb: true }], roots, owned)).toBe(owned)
    const offline = ownedListing([f, none], new Map([['r', root('r', { online: false })]]), owned)
    expect(offline.get('SCT-001')!.online).toBe(false)
    expect(owned.get('SCT-001')!.online).toBe(true)
    expect(ownedListing([{ ...f, id: 'replacement' }], roots, owned).get('SCT-001')!.files[0].id).toBe('replacement')
    expect(ownedListing([], roots, owned).size).toBe(0)
  })

  it('분할 순서·이름 순서와 품번 삽입 순서를 유지한다', () => {
    const a = file('b.mp4', { code: 'SCT-001', part: 2 })
    const b = file('a.mp4', { code: 'SCT-001', part: 1 })
    const c = file('c.mp4', { code: 'SCT-002' })
    const roots = new Map([['r', root('r')]])
    const owned = ownedListing([a, b, c], roots, new Map())
    expect(owned.get('SCT-001')!.files).toEqual([b, a])
    expect(ownedListing([a, b, c], roots, owned)).toBe(owned)
    const reordered = ownedListing([c, a, b], roots, owned)
    expect([...reordered.keys()]).toEqual(['SCT-002', 'SCT-001'])
    expect(reordered.get('SCT-001')).toBe(owned.get('SCT-001'))
  })

  it('중복 제외·해제·품번 변경과 다른 작품의 정보 갱신을 기존 계산과 같게 반영한다', () => {
    const files = [file('a.mp4'), file('b.mp4'), file('c.mp4', { code: 'SCT-002' }), file('d.mp4', { code: 'SCT-002' })]
    const roots = new Map([['r', root('r')]])
    const owned = ownedListing(files, roots, new Map())
    const index = createDupIndex()
    const before = index(owned, new Set())
    const next = ownedListing([{ ...files[0], duration: 50 }, ...files.slice(1)], roots, owned)
    const after = index(next, new Set())
    expect(after).toEqual(findDupGroups(next, new Set()))
    expect(after[1]).toBe(before[1])
    expect(index(next, new Set([after[0].signature]))).toEqual(findDupGroups(next, new Set([after[0].signature])))
    expect(index(next, new Set())).toEqual(after)
    const renamed = new Map([['SCT-999', owned.get('SSIS-001')!]])
    expect(index(renamed, new Set())).toEqual(findDupGroups(renamed, new Set()))
  })
})

describe('영상 목록의 부분 갱신', () => {
  it('아직 목록이 없거나 없는 파일의 정보면 그대로 둔다', () => {
    expect(withMedia(null, { one: info })).toBeNull()
    expect(withThumb(null, 'one', 120)).toBeNull()
    const l = listing()
    expect(withMedia(l, {})).toBe(l)
    expect(withMedia(l, { gone: info })).toBe(l)
    expect(withThumb(l, 'gone', 120)).toBe(l)
  })

  it('바뀐 파일만 새로 만들고 폴더·다른 파일·기존 목록은 유지한다', () => {
    const l = listing()
    const next = withMedia(l, { one: info })!
    expect(next).not.toBe(l)
    expect(next.files).not.toBe(l.files)
    expect(next.files[0]).toEqual({ ...l.files[0], width: 1920, height: 1080, duration: 120, codec: 'h264' })
    expect(next.files[1]).toBe(l.files[1])
    expect(next.roots).toBe(l.roots)
    expect(next.status).toBe(l.status)
    expect(next.notDup).toBe(l.notDup)
    expect(l.files[0].duration).toBe(90)
    expect(l.files[0].width).toBeUndefined()
  })

  it('같은 정보를 다시 받아도 목록을 바꾸지 않고 다음 새 정보는 반영한다', () => {
    const l = withMedia(listing(), { one: info })!
    expect(withMedia(l, { one: { ...info } })).toBe(l)
    const next = withMedia(l, { one: { ...info, w: 3840 } })!
    expect(next.files[0].width).toBe(3840)
    expect(next.files[1]).toBe(l.files[1])
  })

  it('모르는 길이는 기존 길이를 쓰고 해상도·코덱의 null은 반영한다', () => {
    const l = withMedia(listing(), { one: info })!
    const next = withMedia(l, { one: { w: null, h: null, d: null, v: null } })!
    expect(next.files[0]).toMatchObject({ width: null, height: null, duration: 120, codec: null })
    expect(withMedia(next, { one: { w: null, h: null, d: null, v: null } })).toBe(next)
  })

  it('썸네일은 해당 파일의 있음·길이만 바꾸고 반복 알림은 목록을 유지한다', () => {
    const l = listing()
    const next = withThumb(l, 'one', 120)!
    expect(next.files[0]).toEqual({ ...l.files[0], thumb: true, duration: 120 })
    expect(next.files[1]).toBe(l.files[1])
    expect(next.roots).toBe(l.roots)
    expect(l.files[0].thumb).toBeUndefined()
    expect(withThumb(next, 'one', 120)).toBe(next)
    expect(withThumb(next, 'one', null)!.files[0].duration).toBeNull()
  })
})
