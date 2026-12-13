import { describe, expect, it, vi } from 'vitest'
import path from 'node:path'
import type { VideoFile, VideoListing, VideoRootInfo } from '@shared/videoTypes'
import { confirmFiles } from '../../src/renderer/src/confirmFiles'
import { ConfirmController } from '../../src/renderer/src/confirmController'
import { file, root } from './viewFixture'

const target = file('ABC-001.mp4', { torrent: true })
const folder = root('r', { path: path.resolve('tests/.tmp/confirm-files/root'), current: path.resolve('tests/.tmp/confirm-files/root'), volume: 1 })
const listing = (files = [target], roots = [folder]) => ({ files, roots }) as VideoListing

describe('확인 중인 영상 파일의 유효성', () => {
  it('썸네일·길이 정보나 관계없는 파일 갱신은 같은 확인을 유지한다', () => {
    const valid = confirmFiles([target], listing())
    expect(valid(listing([{ ...target, duration: 100, thumb: true }, file('OTHER.mp4')], [{ ...folder, label: '다른 표시', lastScan: 100 }]))).toBe(true)
  })

  it.each<Partial<VideoFile>>([{ id: 'new' }, { size: 200 }, { mtime: 2 }, { root: 'other' }, { rel: 'other.mp4' }, { code: 'OTHER-001' }, { dvd: true }, { torrent: false }])(
    '같은 번호라도 확인한 파일이 바뀌면 거절한다: %j',
    (change) => {
      expect(confirmFiles([target], listing())(listing([{ ...target, ...change }]))).toBe(false)
    },
  )

  it.each<Partial<VideoRootInfo>>([
    { online: false },
    { volume: 2 },
    { current: path.resolve('tests/.tmp/confirm-files/other') },
    { path: path.resolve('tests/.tmp/confirm-files/new') },
  ])('폴더 연결이 바뀌면 거절한다: %j', (change) => {
    expect(confirmFiles([target], listing())(listing([target], [{ ...folder, ...change }]))).toBe(false)
  })

  it('파일·폴더·목록이 사라지면 거절한다', () => {
    const valid = confirmFiles([target], listing())
    expect(valid(listing([]))).toBe(false)
    expect(valid(listing([target], []))).toBe(false)
    expect(valid(null)).toBe(false)
  })

  it('확인 대기 중 같은 번호의 파일이 바뀌면 확인을 눌러도 작업을 실행하지 않는다', async () => {
    const controller = new ConfirmController()
    controller.setEnabled(true)
    let current = listing()
    const unchanged = confirmFiles([target], current)
    const run = vi.fn()
    const pending = controller
      .request({}, '휴지통 또는 평점', () => unchanged(current))
      .then((ok) => {
        if (ok) run()
      })
    current = listing([{ ...target, size: target.size + 1 }])
    controller.answer(controller.getSnapshot()!.id, true)
    await pending
    expect(run).not.toHaveBeenCalled()
    expect(controller.getSnapshot()).toBeNull()
  })
})
