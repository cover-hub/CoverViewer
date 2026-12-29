import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, sanitizeSettings } from '../../src/main/settings'
import {
  afterPlay,
  afterPlayFile,
  afterPlayRequest,
  afterPlayTrashFeedback,
  afterPlayTrashText,
  EMPTY_AFTER_PLAY,
  ratingFeedback,
  runAfterPlayTrash,
  type AfterPlayAction,
  type AfterPlayState,
} from '../../src/renderer/src/ratingAfterPlay'
import type { TrashRequest, TrashResult, VideoRootInfo } from '../../src/shared/videoTypes'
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

describe('재생 뒤 배우 폴더로 옮기기', () => {
  it('옮긴 뒤에도 알림이 새 자리의 파일을 가리켜 평점을 매기고, 되돌리면 원래 자리로 돌아간다', async () => {
    const t = await setup('rating-after-play-move', (lib) => {
      touch(lib, '새 폴더/SSIS-001.mp4')
      touch(lib, '배우/SSIS-002.mp4')
    })
    try {
      const before = t.at('새 폴더/SSIS-001.mp4')
      let s = afterPlay(ready(before), { type: 'rated', token: 1, result: { ok: false, error: '앞 오류' } })
      const moved = await t.svc.move({ ids: [before.id], root: 'r1', dir: '배우' })
      expect(moved).toMatchObject({ moved: 1, failed: [] })
      // 알리지 않으면 옛 자리만 찾아 놓친다
      expect(afterPlayFile(before, t.files())).toBeNull()
      const entry = t.svc.moves().find((e) => e.batch === moved.batch)!
      expect(afterPlay(s, { type: 'moved', token: 2, entry })).toBe(s)
      s = afterPlay(s, { type: 'moved', token: 1, entry })
      expect(s.prompt?.error).toBeUndefined()
      expect(s.prompt?.file).toMatchObject({ name: 'SSIS-001.mp4', dir: '배우' })
      const now = afterPlayRequest(s.prompt!.file, t.files(), 2)!
      expect(now.files[0].rel).toBe(path.join('배우', 'SSIS-001.mp4'))

      expect(await t.svc.undoMove(moved.batch!)).toMatchObject({ moved: 1, failed: [] })
      s = afterPlay(s, { type: 'moved', token: 1, entry: t.svc.moves().find((e) => e.batch === moved.batch)! })
      expect(afterPlayFile(s.prompt!.file, t.files())?.id).toBe(before.id)
    } finally {
      await t.close()
    }
  }, 30_000)
})

const rootMap = (label = '외장하드 (D:)'): Map<string, VideoRootInfo> =>
  new Map([['r', { id: 'r', path: 'D:\\Videos', label, online: true, current: 'D:\\Videos', volume: 1, lastScan: 1, rules: {}, files: 1, bytes: 100, error: null }]])

describe('재생 뒤 파일·자막 휴지통 보내기', () => {
  it('확인 글에 파일·폴더·자막 수·qBittorrent 안내를 담고 영구 삭제 없음을 알린다', () => {
    const f = file('SSIS-001.mp4', { dir: '신작', subs: 2, torrent: true })
    const textOn = afterPlayTrashText(f, rootMap(), true)
    expect(textOn).toContain('SSIS-001.mp4')
    expect(textOn).toContain('외장하드 (D:) (신작)')
    expect(textOn).toContain('같은 이름 자막 2개도 함께 보냅니다')
    expect(textOn).toContain('영구 삭제는 하지 않습니다')
    expect(textOn).toContain('qBittorrent')

    const textOff = afterPlayTrashText(f, rootMap(), false)
    expect(textOff).not.toContain('qBittorrent')
  })

  it('확인 승인 시 단일 파일만 휴지통으로 보내고 알림을 닫는다 (취소·실패 시 알림 유지)', async () => {
    const f = file('SSIS-001.mp4', { id: '123456abcdef', subs: 1 })
    const other = file('SSIS-001-backup.mp4', { id: 'abcdef123456', root: 'r2', code: 'SSIS-001' })
    const reqs: TrashRequest[] = []
    const toasts: string[] = []

    // 취소하면 호출하지 않고 알림 유지
    const canceled = await runAfterPlayTrash(f, [f, other], rootMap(), () => true, {
      confirm: async () => false,
      trash: async (req) => {
        reqs.push(req)
        return { trashed: 1, subs: 1, failed: [], warnings: [] }
      },
      toast: (t) => toasts.push(t),
    })
    expect(canceled).toEqual({ ok: false })
    expect(reqs).toEqual([])
    const s = ready(f)
    expect(afterPlay(s, { type: 'trashed', token: 1, result: canceled })).toEqual(s)

    // 승인하면 방금 본 파일 하나만 요청
    const done = await runAfterPlayTrash(f, [f, other], rootMap(), () => true, {
      confirm: async () => true,
      trash: async (req) => {
        reqs.push(req)
        return { trashed: 1, subs: 1, failed: [], warnings: [] }
      },
      toast: (t) => toasts.push(t),
    })
    expect(done).toEqual({ ok: true })
    expect(reqs).toEqual([{ ids: ['123456abcdef'], torrentOk: false, queue: true }])
    expect(toasts[0]).toContain('영상 1개, 자막 1개')
    expect(afterPlay(s, { type: 'trashed', token: 1, result: done }).prompt).toBeNull()
  })

  it('qBittorrent 파일은 설정 켬이면 한 번 더 묻고, 끔이면 추가 확인 없이 torrentOk: false로 보낸다', async () => {
    const f = file('SSIS-001.mp4', { id: '123456abcdef', torrent: true })
    const prompts: string[] = []
    const reqs: TrashRequest[] = []

    // 두 번째(토렌트) 확인 취소 → 전체 중단
    const stop = await runAfterPlayTrash(f, [f], rootMap(), () => true, {
      qbitConfirm: true,
      confirm: async (text) => {
        prompts.push(text)
        return prompts.length === 1
      },
      trash: async (req) => {
        reqs.push(req)
        return { trashed: 1, subs: 0, failed: [], warnings: [] }
      },
      toast: () => {},
    })
    expect(stop).toEqual({ ok: false })
    expect(prompts).toHaveLength(2)
    expect(reqs).toEqual([])

    // 두 번 모두 승인 → torrentOk: true
    prompts.length = 0
    const approved = await runAfterPlayTrash(f, [f], rootMap(), () => true, {
      qbitConfirm: true,
      confirm: async (text) => {
        prompts.push(text)
        return true
      },
      trash: async (req) => {
        reqs.push(req)
        return { trashed: 1, subs: 0, failed: [], warnings: [] }
      },
      toast: () => {},
    })
    expect(approved).toEqual({ ok: true })
    expect(prompts).toHaveLength(2)
    expect(reqs).toEqual([{ ids: ['123456abcdef'], torrentOk: true, queue: true }])

    // 설정 끔 → 한 번만 묻고 torrentOk: false (main이 설정을 직접 판단)
    prompts.length = 0
    reqs.length = 0
    const skipped = await runAfterPlayTrash(f, [f], rootMap(), () => true, {
      qbitConfirm: false,
      confirm: async (text) => {
        prompts.push(text)
        return true
      },
      trash: async (req) => {
        reqs.push(req)
        return { trashed: 1, subs: 0, failed: [], warnings: [] }
      },
      toast: () => {},
    })
    expect(skipped).toEqual({ ok: true })
    expect(prompts).toHaveLength(1)
    expect(reqs).toEqual([{ ids: ['123456abcdef'], torrentOk: false, queue: true }])
  })

  it('목록에 없거나 오프라인이거나 전송 실패면 알림에 오류를 남긴다', async () => {
    const f = file('SSIS-001.mp4', { id: '123456abcdef' })
    const missing = await runAfterPlayTrash(f, [], rootMap(), () => true, {
      confirm: async () => true,
      trash: async () => ({ trashed: 0, subs: 0, failed: [], warnings: [] }),
      toast: () => {},
    })
    expect(missing.ok).toBe(false)
    expect(missing.error).toContain('찾을 수 없습니다')

    const offline = await runAfterPlayTrash(f, [f], rootMap(), () => false, {
      confirm: async () => true,
      trash: async () => ({ trashed: 0, subs: 0, failed: [], warnings: [] }),
      toast: () => {},
    })
    expect(offline.ok).toBe(false)
    expect(offline.error).toContain('연결돼 있지 않습니다')

    const failedResult: TrashResult = { trashed: 0, subs: 0, failed: [{ name: f.name, reason: '다른 프로그램에서 사용 중입니다' }], warnings: [] }
    expect(afterPlayTrashFeedback(failedResult)).toEqual({ ok: false, error: '휴지통으로 보내지 못했습니다: 다른 프로그램에서 사용 중입니다' })
    const failed = afterPlay(ready(f), { type: 'trashed', token: 1, result: afterPlayTrashFeedback(failedResult) })
    expect(failed.prompt?.error).toContain('다른 프로그램에서 사용 중')
  })

  it('실제 파일과 같은 이름 자막을 함께 휴지통으로 보내고 목록에서 뺀다', async () => {
    const t = await setup('trash-after-play', (lib) => {
      touch(lib, 'SSIS-001.mp4')
      touch(lib, 'SSIS-001.ko.srt', 2)
      touch(lib, 'SSIS-002.mp4')
    })
    try {
      const before = t.at('SSIS-001.mp4')
      const trashedPaths: string[] = []
      const res = await runAfterPlayTrash(before, t.files(), new Map(t.svc.listing().roots.map((r) => [r.id, r])), () => true, {
        confirm: async () => true,
        trash: (req) =>
          t.svc.trash(req, async (p) => {
            trashedPaths.push(path.basename(p))
            fs.unlinkSync(p)
          }),
        toast: () => {},
      })
      expect(res).toEqual({ ok: true })
      expect(trashedPaths).toEqual(['SSIS-001.mp4', 'SSIS-001.ko.srt'])
      expect(ls(t.lib)).toEqual(['SSIS-002.mp4'])
      expect(t.files().map((f) => f.name)).toEqual(['SSIS-002.mp4'])
    } finally {
      await t.close()
    }
  }, 30_000)

  it('재생 중인 잠긴 파일은 예약해 알림을 닫고, 재생이 끝나 풀리면 자동으로 파일·자막을 휴지통으로 보낸다', async () => {
    const t = await setup('trash-after-play-busy', (lib) => {
      touch(lib, 'SSIS-001.mp4')
      touch(lib, 'SSIS-001.ko.srt', 2)
      touch(lib, 'SSIS-002.mp4')
    })
    let release: (() => void) | null = null
    try {
      const before = t.at('SSIS-001.mp4')
      let s = ready(before)
      release = holdOpen(path.join(t.lib, before.name))
      const trashedPaths: string[] = []
      const toasts: string[] = []
      const fakeTrashItem = async (p: string) => {
        trashedPaths.push(path.basename(p))
        fs.unlinkSync(p)
      }
      const queued = await runAfterPlayTrash(before, t.files(), new Map(t.svc.listing().roots.map((r) => [r.id, r])), () => true, {
        confirm: async () => true,
        trash: (req) => t.svc.trash(req, fakeTrashItem),
        toast: (msg) => toasts.push(msg),
      })
      expect(queued.ok).toBe(true)
      expect(t.svc.listing().pendingTrash).toMatchObject([{ id: before.id, name: before.name }])
      expect(toasts[0]).toContain('기다립니다')
      s = afterPlay(s, { type: 'trashed', token: 1, result: queued })
      expect(s.prompt).toBeNull()
      // 잠긴 동안에는 파일이 그대로 남아 있고 예약만 저장된다
      expect(trashedPaths).toEqual([])
      expect(ls(t.lib)).toEqual(['SSIS-001.ko.srt', 'SSIS-001.mp4', 'SSIS-002.mp4'])

      // 재생이 끝나 파일이 풀리면 자동 재시도(5초 타이머 또는 retry)로 파일·자막이 휴지통으로 간다
      release()
      release = null
      await (t.svc as unknown as { trashQueue: { retry(): Promise<void> } }).trashQueue.retry()
      expect(trashedPaths).toEqual(['SSIS-001.mp4', 'SSIS-001.ko.srt'])
      expect(ls(t.lib)).toEqual(['SSIS-002.mp4'])
      expect(t.files().map((f) => f.name)).toEqual(['SSIS-002.mp4'])
    } finally {
      release?.()
      await t.close()
    }
  }, 30_000)

  it('예약한 뒤 파일 내용이 바뀌면 자동 휴지통 보내기를 포기하고 파일을 건드리지 않는다', async () => {
    const t = await setup('trash-after-play-changed', (lib) => {
      touch(lib, 'SSIS-001.mp4', 8)
      touch(lib, 'SSIS-001.srt', 2)
    })
    let release: (() => void) | null = null
    try {
      const before = t.at('SSIS-001.mp4')
      release = holdOpen(path.join(t.lib, before.name))
      const trashedPaths: string[] = []
      const fakeTrashItem = async (p: string) => {
        trashedPaths.push(path.basename(p))
        fs.unlinkSync(p)
      }
      const res = await t.svc.trash({ ids: [before.id], queue: true }, fakeTrashItem)
      expect(res.queued).toBe(1)
      release()
      release = null
      // 파일이 다른 내용으로 바뀜
      fs.writeFileSync(path.join(t.lib, before.name), Buffer.alloc(16, 9))
      await (t.svc as unknown as { trashQueue: { retry(): Promise<void> } }).trashQueue.retry()
      expect(trashedPaths).toEqual([])
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4', 'SSIS-001.srt'])
    } finally {
      release?.()
      await t.close()
    }
  }, 30_000)
})
