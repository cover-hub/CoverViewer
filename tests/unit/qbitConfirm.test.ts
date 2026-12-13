// qBittorrent 추가 확인 설정은 main이 현재 값을 읽으며, 끄더라도 고른 파일과 기존 안전 검사만 따른다.
// tests/.tmp의 가짜 영상·휴지통·드라이브만 쓰고 진짜 휴지통·플레이어·레지스트리·ffmpeg는 쓰지 않는다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, sanitizeSettings } from '../../src/main/settings'
import { exdev, holdOpen, ls, MTIME, R, setup, touch, type Setup } from './moveFixture'
import { cleanTmp } from './tmp'
import { fakeTrash } from './videoFixture'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

describe('qBittorrent 추가 확인 설정', () => {
  const defaults = defaultSettings(path.resolve('tests/.tmp/save'))

  it('기본 켬이고, 명시한 boolean false만 끈다', () => {
    expect(defaults.qbitConfirm).toBe(true)
    expect(sanitizeSettings({}, defaults).qbitConfirm).toBe(true)
    expect(sanitizeSettings({ qbitConfirm: false }, defaults).qbitConfirm).toBe(false)
    expect(sanitizeSettings({ qbitConfirm: true }, defaults).qbitConfirm).toBe(true)
  })

  it.each([undefined, null, 0, 1, '', 'false', 'true', [], {}])('잘못된 값 %j는 추가 확인을 끄지 않는다', (qbitConfirm) => {
    expect(sanitizeSettings({ qbitConfirm }, defaults).qbitConfirm).toBe(true)
  })
})

type Operation = 'trash' | 'move'

/** 둘 다 같은 가짜 영상을 쓰지만 실제 휴지통 대신 fakeTrash를 넘기고, 옮길 곳은 같은 시험 영상 폴더 안이다. */
async function run(t: Setup, operation: Operation, ids: string[], torrentOk?: boolean) {
  const request = torrentOk === undefined ? { ids } : { ids, torrentOk }
  if (operation === 'trash') {
    const bin = fakeTrash(t.dir)
    const result = await t.svc.trash(request, bin.trashItem)
    return { count: result.trashed, failed: result.failed, sent: bin.sent }
  }
  const result = await t.svc.move({ ...request, root: 'r1', dir: 'done' })
  return { count: result.moved, failed: result.failed, sent: [] }
}

describe.each(['trash', 'move'] as const)('main qBittorrent 추가 확인: %s', (operation) => {
  it.each([
    { label: 'callback 생략', qbitConfirm: undefined },
    { label: '설정 켬', qbitConfirm: () => true },
  ])('$label이면 torrentOk false/생략은 거절하고 true일 때만 한다', async ({ qbitConfirm }) => {
    const qbit = { save: null as string | null, temp: null as string | null }
    const t = await setup(
      `qbit-confirm-${operation}-on`,
      (lib) => {
        qbit.save = path.join(lib, 'Q')
        touch(lib, 'Q/SSIS-001.mp4')
      },
      { qbit, qbitConfirm },
    )
    try {
      const file = t.at('Q/SSIS-001.mp4')
      expect(file.torrent).toBe(true)
      for (const torrentOk of [undefined, false]) {
        const blocked = await run(t, operation, [file.id], torrentOk)
        expect(blocked.count).toBe(0)
        expect(blocked.failed).toHaveLength(1)
        expect(blocked.failed[0].reason).toContain('qBittorrent 저장 폴더의 파일입니다')
        expect(fs.readFileSync(path.join(t.lib, R(file.rel)))).toEqual(Buffer.alloc(8, 1))
      }
      const confirmed = await run(t, operation, [file.id], true)
      expect(confirmed).toMatchObject({ count: 1, failed: [] })
      expect(fs.existsSync(path.join(t.lib, R(file.rel)))).toBe(false)
    } finally {
      await t.close()
    }
  })

  it.each([undefined, false])('설정 끔이면 torrentOk %j여도 요청에 든 파일 하나만 한다', async (torrentOk) => {
    const qbit = { save: null as string | null, temp: null as string | null }
    const t = await setup(
      `qbit-confirm-${operation}-off`,
      (lib) => {
        qbit.save = path.join(lib, 'Q')
        touch(lib, 'Q/SSIS-001.mp4')
        touch(lib, 'Q/SSIS-002.mp4')
      },
      { qbit, qbitConfirm: () => false },
    )
    try {
      const chosen = t.at('Q/SSIS-001.mp4')
      const untouched = t.at('Q/SSIS-002.mp4')
      const result = await run(t, operation, [chosen.id], torrentOk)
      expect(result).toMatchObject({ count: 1, failed: [] })
      expect(ls(path.join(t.lib, 'Q'))).toEqual(['SSIS-002.mp4'])
      expect(fs.readFileSync(path.join(t.lib, R(untouched.rel)))).toEqual(Buffer.alloc(8, 1))
      if (operation === 'trash') expect(result.sent).toEqual([path.join(t.lib, R(chosen.rel))])
      else expect(ls(path.join(t.lib, 'done'))).toEqual(['SSIS-001.mp4'])
    } finally {
      await t.close()
    }
  })

  it('같은 서비스에서 설정을 끔→켬으로 바꾸면 다음 요청은 다시 추가 확인을 요구한다', async () => {
    let confirm = false
    const qbit = { save: null as string | null, temp: null as string | null }
    const t = await setup(
      `qbit-confirm-${operation}-runtime`,
      (lib) => {
        qbit.save = path.join(lib, 'Q')
        touch(lib, 'Q/SSIS-001.mp4')
        touch(lib, 'Q/SSIS-002.mp4')
      },
      { qbit, qbitConfirm: () => confirm },
    )
    try {
      const first = t.at('Q/SSIS-001.mp4')
      const second = t.at('Q/SSIS-002.mp4')
      expect(await run(t, operation, [first.id], false)).toMatchObject({ count: 1, failed: [] })
      confirm = true
      const result = await run(t, operation, [second.id], false)
      expect(result.count).toBe(0)
      expect(result.failed[0].reason).toContain('qBittorrent 저장 폴더의 파일입니다')
      expect(ls(path.join(t.lib, 'Q'))).toEqual(['SSIS-002.mp4'])
    } finally {
      await t.close()
    }
  })

  it('설정 끔이어도 받는 중 폴더와 크기가 바뀐 파일은 그대로 둔다', async () => {
    const qbit = { save: null as string | null, temp: null as string | null }
    const t = await setup(
      `qbit-confirm-${operation}-unchanged-checks`,
      (lib) => {
        qbit.save = path.join(lib, 'Q')
        touch(lib, 'Q/down/SSIS-001.mp4')
        touch(lib, 'Q/SSIS-002.mp4')
      },
      { qbit, qbitConfirm: () => false },
    )
    try {
      const downloading = t.at('Q/down/SSIS-001.mp4')
      const changed = t.at('Q/SSIS-002.mp4')
      qbit.temp = path.join(t.lib, 'Q', 'down')
      fs.writeFileSync(path.join(t.lib, R(changed.rel)), Buffer.alloc(12, 2))
      const result = await run(t, operation, [downloading.id, changed.id])
      expect(result.count).toBe(0)
      expect(result.failed.map((file) => file.reason)).toEqual(['qBittorrent의 받는 중 폴더에 있는 파일입니다', '파일이 바뀌었습니다 (다시 훑은 뒤 하세요)'])
      expect(fs.readFileSync(path.join(t.lib, R(downloading.rel)))).toEqual(Buffer.alloc(8, 1))
      expect(fs.readFileSync(path.join(t.lib, R(changed.rel)))).toEqual(Buffer.alloc(12, 2))
      expect(result.sent).toEqual([])
    } finally {
      await t.close()
    }
  })

  it('설정 끔이어도 다른 프로그램이 연 파일과 자막은 그대로 둔다', async () => {
    const qbit = { save: null as string | null, temp: null as string | null }
    const t = await setup(
      `qbit-confirm-${operation}-open`,
      (lib) => {
        qbit.save = path.join(lib, 'Q')
        touch(lib, 'Q/SSIS-001.mp4')
        touch(lib, 'Q/SSIS-001.srt', 2)
      },
      { qbit, qbitConfirm: () => false },
    )
    try {
      const file = t.at('Q/SSIS-001.mp4')
      holdOpen(path.join(t.lib, R(file.rel)))
      const result = await run(t, operation, [file.id])
      expect(result.count).toBe(0)
      expect(result.failed[0].reason).toContain('다른 프로그램이 쓰고 있습니다')
      expect(ls(path.join(t.lib, 'Q'))).toEqual(['SSIS-001.mp4', 'SSIS-001.srt'])
      expect(result.sent).toEqual([])
    } finally {
      await t.close()
    }
  }, 15_000)

  it('설정 끔이어도 드라이브 일련번호가 바뀌면 파일을 건드리지 않는다', async () => {
    let swapped = false
    const volumes: Record<string, number | null> = {}
    const qbit = { save: null as string | null, temp: null as string | null }
    const t = await setup(
      `qbit-confirm-${operation}-volume`,
      (lib) => {
        qbit.save = path.join(lib, 'Q')
        touch(lib, 'Q/SSIS-001.mp4')
        volumes.r1 = fs.statSync(lib).dev
      },
      { qbit, qbitConfirm: () => false, volumes, moveFs: { volume: (p) => fs.statSync(p).dev + (swapped ? 1 : 0) } },
    )
    try {
      const file = t.at('Q/SSIS-001.mp4')
      swapped = true
      const result = await run(t, operation, [file.id])
      expect(result.count).toBe(0)
      expect(result.failed[0].reason).toContain('일련번호가 다름')
      expect(ls(path.join(t.lib, 'Q'))).toEqual(['SSIS-001.mp4'])
      expect(result.sent).toEqual([])
    } finally {
      await t.close()
    }
  })
})

describe('qBittorrent 추가 확인을 꺼도 유지하는 검사', () => {
  it('휴지통: 크기가 같아도 수정 시각이 바뀌면 그대로 둔다', async () => {
    const qbit = { save: null as string | null, temp: null as string | null }
    const t = await setup(
      'qbit-confirm-trash-mtime',
      (lib) => {
        qbit.save = path.join(lib, 'Q')
        touch(lib, 'Q/SSIS-001.mp4')
      },
      { qbit, qbitConfirm: () => false },
    )
    try {
      const file = t.at('Q/SSIS-001.mp4')
      const changed = new Date(MTIME.getTime() + 3600_000)
      fs.utimesSync(path.join(t.lib, R(file.rel)), changed, changed)
      const result = await run(t, 'trash', [file.id])
      expect(result).toMatchObject({ count: 0, failed: [{ name: file.name, reason: '파일이 바뀌었습니다 (다시 훑은 뒤 하세요)' }], sent: [] })
      expect(ls(path.join(t.lib, 'Q'))).toEqual(['SSIS-001.mp4'])
    } finally {
      await t.close()
    }
  })

  it('옮기기: 방금 바뀐 qBittorrent 파일은 추가 확인을 꺼도 받는 중일 수 있어 그대로 둔다', async () => {
    const qbit = { save: null as string | null, temp: null as string | null }
    const t = await setup(
      'qbit-confirm-move-recent',
      (lib) => {
        qbit.save = path.join(lib, 'Q')
        touch(lib, 'Q/SSIS-001.mp4')
      },
      { qbit, qbitConfirm: () => false },
    )
    try {
      const file = t.at('Q/SSIS-001.mp4')
      const now = new Date()
      fs.utimesSync(path.join(t.lib, R(file.rel)), now, now)
      const result = await run(t, 'move', [file.id])
      expect(result.count).toBe(0)
      expect(result.failed[0].reason).toContain('방금 바뀐 qBittorrent 파일이라 아직 받는 중일 수 있습니다')
      expect(ls(path.join(t.lib, 'Q'))).toEqual(['SSIS-001.mp4'])
    } finally {
      await t.close()
    }
  })

  it('옮기기: cross에 확인하지 않은 다른 드라이브 파일은 원본을 지우지 않고 복사도 하지 않는다', async () => {
    const qbit = { save: null as string | null, temp: null as string | null }
    const copy = vi.fn()
    const remove = vi.fn()
    const rename = vi.fn(exdev)
    const t = await setup(
      'qbit-confirm-move-cross',
      (lib, lib2) => {
        qbit.save = path.join(lib, 'Q')
        touch(lib, 'Q/SSIS-001.mp4')
        fs.mkdirSync(lib2, { recursive: true })
      },
      { qbit, qbitConfirm: () => false, moveFs: { sameDrive: () => false, rename, copy, remove } },
    )
    try {
      const file = t.at('Q/SSIS-001.mp4')
      const result = await t.svc.move({ ids: [file.id], root: 'r2', dir: '', torrentOk: false })
      expect(result).toMatchObject({ moved: 0, copied: 0 })
      expect(result.failed[0].reason).toContain('화면에서 확인한 계획에 없었습니다 (원본 그대로)')
      expect(copy).not.toHaveBeenCalled()
      expect(remove).not.toHaveBeenCalled()
      expect(rename).not.toHaveBeenCalled()
      expect(ls(path.join(t.lib, 'Q'))).toEqual(['SSIS-001.mp4'])
      expect(ls(t.lib2)).toEqual([])
    } finally {
      await t.close()
    }
  })
})
