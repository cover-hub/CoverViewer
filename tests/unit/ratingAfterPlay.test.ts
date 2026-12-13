import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, sanitizeSettings } from '../../src/main/settings'
import { afterPlay, afterPlayFile, afterPlayRequest, EMPTY_AFTER_PLAY, ratingFeedback, type AfterPlayAction, type AfterPlayState } from '../../src/renderer/src/ratingAfterPlay'
import { holdOpen, ls, setup, touch } from './moveFixture'
import { cleanTmp } from './tmp'
import { file } from './viewFixture'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

const run = (...actions: AfterPlayAction[]): AfterPlayState => actions.reduce(afterPlay, EMPTY_AFTER_PLAY)
const begin = (f = file('SSIS-001.mp4'), token = 1): AfterPlayAction => ({ type: 'begin', file: f, token, enabled: true })
const ready = (f = file('SSIS-001.mp4'), token = 1) => run(begin(f, token), { type: 'played', token }, { type: 'blur' }, { type: 'focus' })

describe('재생 뒤 평점 알림', () => {
  it('저장된 대기는 실패와 구분하고, 일부 실패가 있어도 대기 수를 함께 알린다', () => {
    expect(ratingFeedback({ changed: 0, queued: 2, failed: [] })).toMatchObject({ ok: true, notice: expect.stringContaining('2개') })
    expect(ratingFeedback({ changed: 0, queued: 1, failed: [{ name: '없음.mp4', reason: '파일이 없습니다' }] })).toMatchObject({
      ok: false,
      error: expect.stringContaining('파일이 없습니다'),
      notice: expect.stringContaining('1개'),
    })
    expect(ratingFeedback({ changed: 0, failed: [] })).toEqual({ ok: true })
  })

  it('기본 켬이고 옛 설정·잘못된 값은 기본값, 끔은 그대로 읽는다', () => {
    const d = defaultSettings('x')
    expect(d.ratingAfterPlay).toBe(true)
    expect(sanitizeSettings({}, d).ratingAfterPlay).toBe(true)
    expect(sanitizeSettings({ ratingAfterPlay: 'no' }, d).ratingAfterPlay).toBe(true)
    expect(sanitizeSettings({ ratingAfterPlay: false }, d).ratingAfterPlay).toBe(false)
  })

  it('재생 성공만으로는 묻지 않고, 창을 떠난 뒤 돌아올 때만 묻는다', () => {
    let s = run({ type: 'blur' }, begin(), { type: 'played', token: 1 }, { type: 'focus' }, { type: 'focus' })
    expect(s.prompt).toBeNull()
    s = afterPlay(s, { type: 'blur' })
    expect(s.prompt).toBeNull()
    s = afterPlay(s, { type: 'focus' })
    expect(s.prompt?.file.name).toBe('SSIS-001.mp4')
    expect(s.attempts).toEqual([])
    expect(afterPlay(s, { type: 'focus' })).toEqual(s)
  })

  it('창을 떠났다가 돌아온 것이 재생 IPC 응답보다 먼저 와도 성공 후 묻는다', () => {
    let s = run(begin(), { type: 'blur' }, { type: 'focus' })
    expect(s.prompt).toBeNull()
    s = afterPlay(s, { type: 'played', token: 1 })
    expect(s.prompt?.token).toBe(1)
  })

  it('재생 실패·DVD·설정 끔에서는 묻지 않는다', () => {
    expect(run(begin(), { type: 'blur' }, { type: 'focus' }, { type: 'failed', token: 1 }, { type: 'played', token: 1 }).prompt).toBeNull()
    expect(run(begin(file('DVD', { dvd: true })), { type: 'played', token: 1 }, { type: 'blur' }, { type: 'focus' })).toEqual(EMPTY_AFTER_PLAY)
    expect(run({ ...begin(), enabled: false } as AfterPlayAction, { type: 'played', token: 1 }, { type: 'blur' }, { type: 'focus' }).prompt).toBeNull()
  })

  it('품번 없는 파일도 재생한 파일 그대로 묻는다', () => {
    const f = file('이름 모를 영상.mp4', { code: null, kind: 'none' })
    expect(ready(f).prompt?.file).toEqual(f)
  })

  it('여러 번 재생하면 가장 나중 성공한 요청을 묻고 늦은 옛 응답은 되살리지 않는다', () => {
    const a = file('SSIS-001.mp4')
    const b = file('SSIS-002.mp4', { code: 'SSIS-002' })
    let s = run(begin(a), begin(b, 2), { type: 'played', token: 2 }, { type: 'blur' }, { type: 'focus' })
    expect(s.prompt?.file).toEqual(b)
    s = afterPlay(s, { type: 'dismiss', token: 2 })
    expect(afterPlay(s, { type: 'played', token: 1 }).prompt).toBeNull()
  })

  it('새 재생이 실패해도 앞서 성공하고 돌아온 재생은 묻는다', () => {
    const a = file('SSIS-001.mp4')
    const s = run(begin(a), begin(file('SSIS-002.mp4'), 2), { type: 'failed', token: 2 }, { type: 'blur' }, { type: 'focus' }, { type: 'played', token: 1 })
    expect(s.prompt?.file).toEqual(a)
  })

  it('실패와 토렌트 확인 취소는 알림을 남기고, 이미 같은 점수인 성공도 닫는다', () => {
    const s = ready()
    const failed = afterPlay(s, { type: 'rated', token: 1, result: ratingFeedback({ changed: 0, failed: [{ name: 'a', reason: '다른 프로그램에서 사용 중입니다' }] }) })
    expect(failed.prompt?.error).toContain('다른 프로그램에서 사용 중')
    expect(afterPlay(failed, { type: 'rated', token: 1, result: { ok: false } })).toEqual(failed)
    expect(afterPlay(failed, { type: 'rated', token: 1, result: ratingFeedback({ changed: 0, failed: [] }) }).prompt).toBeNull()
    expect(
      afterPlay(s, { type: 'rated', token: 1, result: ratingFeedback({ changed: 1, failed: [{ name: 'a', reason: '자막 1개를 바꾸지 못했습니다' }] }) }).prompt?.error,
    ).toContain('자막 1개')
  })

  it('새 알림을 옛 평점 응답·닫기 응답으로 지우지 않는다', () => {
    const a = ready()
    let b = afterPlay(a, begin(file('SSIS-002.mp4'), 2))
    b = afterPlay(b, { type: 'played', token: 2 })
    b = afterPlay(afterPlay(b, { type: 'blur' }), { type: 'focus' })
    expect(afterPlay(b, { type: 'rated', token: 1, result: { ok: true } })).toEqual(b)
    expect(afterPlay(b, { type: 'rated', token: 1, result: { ok: false, error: '잠김' } })).toEqual(b)
    expect(afterPlay(b, { type: 'dismiss', token: 1 })).toEqual(b)
  })

  it('설정을 끄면 알림·기다림을 비우고 늦게 온 성공 응답도 무시한다', () => {
    const s = afterPlay(ready(), begin(file('SSIS-002.mp4'), 2))
    const off = afterPlay(s, { type: 'disable' })
    expect(off).toEqual(EMPTY_AFTER_PLAY)
    expect(afterPlay(afterPlay(afterPlay(off, { type: 'played', token: 2 }), { type: 'blur' }), { type: 'focus' })).toEqual(EMPTY_AFTER_PLAY)
  })

  it('재생목록은 어느 작품을 봤는지 모르므로 기다리던 단일 재생 알림을 새로 띄우지 않는다', () => {
    const s = run(begin(), { type: 'played', token: 1 }, { type: 'playlist' }, { type: 'blur' }, { type: 'focus' })
    expect(s.prompt).toBeNull()
    const shown = ready()
    expect(afterPlay(shown, { type: 'playlist' }).prompt).toEqual(shown.prompt)
  })
})

describe('재생한 파일의 최신 평점 요청', () => {
  it('ㅁ 변경·대소문자·경로 구분자·번호 변경 뒤에도 같은 파일 하나만 다시 찾는다', () => {
    const f = file('ㅁㅁ영상.mp4', { rel: '폴더/ㅁㅁ영상.mp4', code: null, kind: 'none' })
    const changed = { ...f, id: 'new-id', name: '영상ㅁㅁㅁ.MP4', rel: '폴더\\영상ㅁㅁㅁ.MP4' }
    expect(afterPlayRequest(f, [file('다른.mp4'), changed], 4)).toEqual({ files: [changed], rating: 4 })
    expect(afterPlayRequest(f, [changed], 10)?.rating).toBe(4)
  })

  it('폴더의 ㅁ은 그대로, 다른 드라이브·경로·크기·수정 시각·애매한 중복은 바꾸지 않는다', () => {
    const f = file('영상.mp4', { rel: 'ㅁ폴더/영상.mp4' })
    for (const over of [{ root: 'other' }, { rel: '폴더/영상.mp4' }, { rel: 'ㅁ폴더/다른.mp4' }, { size: 101 }, { mtime: 2 }, { dvd: true }]) {
      expect(afterPlayRequest(f, [{ ...f, ...over }], 1)).toBeNull()
    }
    expect(
      afterPlayRequest(
        f,
        [
          { ...f, id: 'new1' },
          { ...f, id: 'new2' },
        ],
        1,
      ),
    ).toBeNull()
    expect(afterPlayRequest(f, [], 1)).toBeNull()
  })

  it('잠긴 파일은 저장한 대기로 알림을 닫고, 풀린 뒤 같은 평점 요청으로도 안전하게 바꾼다', async () => {
    const t = await setup('rating-after-play-busy', (lib) => {
      touch(lib, 'SSIS-001.mp4')
      touch(lib, 'SSIS-001.srt', 2)
    })
    let release: (() => void) | null = null
    try {
      const before = t.at('SSIS-001.mp4')
      let s = ready(before)
      release = holdOpen(path.join(t.lib, before.name))
      const request = afterPlayRequest(before, t.files(), 3)!
      const failed = t.svc.setRating(
        request.files.map((f) => f.id),
        request.rating,
      )
      expect(failed.changed).toBe(0)
      expect(failed.failed).toHaveLength(0)
      expect(failed.queued).toBe(1)
      s = afterPlay(s, { type: 'rated', token: 1, result: ratingFeedback(failed) })
      expect(s.prompt).toBeNull()
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4', 'SSIS-001.srt'])
      release()
      release = null
      const retry = afterPlayRequest(before, t.files(), 3)!
      const done = t.svc.setRating(
        retry.files.map((f) => f.id),
        retry.rating,
      )
      expect(done).toEqual({ changed: 1, failed: [] })
      expect(ls(t.lib)).toEqual(['SSIS-001ㅁㅁㅁ.mp4', 'SSIS-001ㅁㅁㅁ.srt'])
      expect(fs.readFileSync(path.join(t.lib, 'SSIS-001ㅁㅁㅁ.mp4'))).toEqual(Buffer.alloc(8, 1))
      expect(afterPlayFile(before, t.files())?.id).not.toBe(before.id)
      expect(afterPlay(s, { type: 'rated', token: 1, result: ratingFeedback(done) }).prompt).toBeNull()
    } finally {
      release?.()
      await t.close()
    }
  }, 30_000)
})
