// 정상 표시는 재시작 뒤에도 유지하고, 저장 실패 때 화면에 성공으로 알리지 않는다.
import { afterAll, expect, it, vi } from 'vitest'
import { VideoStore } from '../../src/main/videos/store'
import { setLengthOk } from '../../src/main/videos/lengthReview'
import type { VideoCtx } from '../../src/main/videos/context'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)

it('정상 표시·취소를 기록하고 예전 기록의 기본값도 읽는다', () => {
  const dir = tmpDir('length-review')
  const store = new VideoStore(dir)
  const changed = vi.fn()
  const ctx = { store, changed } as unknown as VideoCtx
  expect(store.state.get().lengthOk).toEqual([])
  setLengthOk(ctx, 'snapshot', true)
  setLengthOk(ctx, 'snapshot', true)
  const reopened = new VideoStore(dir)
  expect(reopened.state.get().lengthOk).toEqual(['snapshot'])
  reopened.flush()
  setLengthOk(ctx, 'snapshot', false)
  expect(new VideoStore(dir).state.get().lengthOk).toEqual([])
  expect(changed).toHaveBeenCalledTimes(2)
  store.flush()
})

it('저장 실패는 이전 표시를 유지하고, 잘못된 요청은 저장하지 않는다', () => {
  const store = new VideoStore(tmpDir('length-review-fail'))
  const changed = vi.fn()
  const ctx = { store, changed } as unknown as VideoCtx
  const fail = vi.spyOn(store.state, 'flush').mockReturnValue(false)
  expect(() => setLengthOk(ctx, 'snapshot', true)).toThrow('저장하지 못했습니다')
  expect(store.state.get().lengthOk).toEqual([])
  expect(changed).not.toHaveBeenCalled()
  expect(() => setLengthOk(ctx, '', true)).toThrow('올바르지 않습니다')
  expect(() => setLengthOk(ctx, 'x'.repeat(20_001), true)).toThrow('올바르지 않습니다')
  fail.mockRestore()
  store.flush()
})
