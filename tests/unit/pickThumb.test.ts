// 대표 장면 바꾸기 (MediaQueue.pickThumb): 썸네일 jpg만 바꾸고 중복 찾기의 dHash는 처음 것을 지킨다. 가짜 ffmpeg만 쓴다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { MediaQueue, type ThumbMeta } from '../../src/main/videos/thumbs'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)

const ID = '0000000000aa'

function setup(seed: Record<string, ThumbMeta>, grabOk = true) {
  const dir = tmpDir('pickthumb')
  fs.writeFileSync(path.join(dir, 'thumbs.json'), JSON.stringify(seed))
  const calls: number[] = []
  const thumbs: string[] = []
  const q = new MediaQueue(
    path.join(dir, 'thumbs'),
    () => 'ffmpeg',
    () => {},
    (id) => thumbs.push(id),
    () => {},
    async () => ({ ok: true, info: { duration: 1, width: 1, height: 1, codec: null } }),
    async () => ({ duration: 1, width: 1, height: 1, codec: null }),
    async (_ff, _src, out, at) => {
      calls.push(at)
      if (grabOk) fs.writeFileSync(out, 'new')
      return grabOk
    },
  )
  q.setHasher(
    () => 'ffffffffffffffff',
    () => {},
  )
  fs.writeFileSync(q.file(ID), 'old')
  return { q, calls, thumbs }
}

describe('pickThumb', () => {
  it('고른 지점(길이의 비율)으로 만들고 dHash는 그대로, 고른 위치를 남긴다', async () => {
    const { q, calls, thumbs } = setup({ [ID]: { d: 200, ok: true, at: 1, h: '0123456789abcdef' } })
    expect(await q.pickThumb(ID, 'video.mp4', 0.5)).toBe(true)
    expect(calls).toEqual([100])
    expect(q.info(ID)).toMatchObject({ ok: true, h: '0123456789abcdef', p: 0.5 })
    expect(fs.readFileSync(q.file(ID), 'utf8')).toBe('new')
    expect(thumbs).toEqual([ID])
    q.flush()
  })

  it('dHash가 아직 없으면 바꾸기 전 그림으로 먼저 만든다', async () => {
    const { q } = setup({ [ID]: { d: 200, ok: true, at: 1 } })
    await q.pickThumb(ID, 'video.mp4', 0.1)
    expect(q.info(ID)).toMatchObject({ h: 'ffffffffffffffff', p: 0.1 })
    q.flush()
  })

  it('못 만들면 기록과 그림을 그대로 둔다', async () => {
    const { q, thumbs } = setup({ [ID]: { d: 200, ok: true, at: 1, h: '0123456789abcdef' } }, false)
    expect(await q.pickThumb(ID, 'video.mp4', 0.9)).toBe(false)
    expect(q.info(ID)).toEqual({ d: 200, ok: true, at: 1, h: '0123456789abcdef' })
    expect(fs.readFileSync(q.file(ID), 'utf8')).toBe('old')
    expect(thumbs).toEqual([])
    q.flush()
  })

  it('길이를 모르면 거절한다', async () => {
    const { q } = setup({})
    await expect(q.pickThumb(ID, 'video.mp4', 0.5)).rejects.toThrow('길이')
    q.flush()
  })
})
