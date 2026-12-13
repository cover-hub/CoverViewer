import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { ViewerNotes, ViewerNoteTransition } from '../../src/renderer/src/viewerNotes'
import { LibraryStore } from '../../src/main/library'
import { cleanTmp, tmpDir } from './tmp'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
afterEach(() => vi.restoreAllMocks())
afterAll(cleanTmp)

describe('메모 초안과 저장', () => {
  it('실패한 글은 그대로 남기고 다시 저장에 성공해야 비운다', async () => {
    const notes = new ViewerNotes()
    notes.edit('TEST-001', '첫 줄\n둘째 줄')
    const write = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    expect(await notes.save('TEST-001', '제목', write)).toBe(false)
    expect(notes.get('TEST-001')).toMatchObject({ text: '첫 줄\n둘째 줄', failed: true, saving: false })
    expect(await notes.save('TEST-001', '제목', write)).toBe(true)
    expect(notes.get('TEST-001')).toBeUndefined()
    expect(write).toHaveBeenLastCalledWith('TEST-001', '첫 줄\n둘째 줄', '제목')
  })
  it('저장 예외도 초안을 남기며 처리되지 않은 거절을 만들지 않는다', async () => {
    const notes = new ViewerNotes()
    notes.edit('TEST-001', '쓴 글')
    expect(
      await notes.save('TEST-001', null, async () => {
        throw Error('시험 실패')
      }),
    ).toBe(false)
    expect(notes.get('TEST-001')).toMatchObject({ text: '쓴 글', failed: true })
  })
  it('blur와 이동의 저장은 같은 요청을 기다린다', async () => {
    const notes = new ViewerNotes(),
      reply = deferred<boolean>(),
      write = vi.fn(() => reply.promise)
    notes.edit('TEST-001', '쓴 글')
    const first = notes.save('TEST-001', null, write),
      second = notes.save('TEST-001', null, write)
    expect(first).toBe(second)
    await Promise.resolve()
    expect(write).toHaveBeenCalledTimes(1)
    expect(notes.get('TEST-001')?.saving).toBe(true)
    reply.resolve(true)
    expect(await first).toBe(true)
  })
  it('저장하는 동안 덧쓴 글도 저장해야 이동한다', async () => {
    const notes = new ViewerNotes(),
      reply = deferred<boolean>(),
      transition = new ViewerNoteTransition(),
      move = vi.fn()
    const write = vi.fn().mockReturnValueOnce(reply.promise).mockResolvedValueOnce(true)
    notes.edit('TEST-001', '처음')
    const pending = transition.run(() => notes.save('TEST-001', null, write), move)
    await Promise.resolve()
    notes.edit('TEST-001', '처음 + 추가')
    expect(move).not.toHaveBeenCalled()
    reply.resolve(true)
    await pending
    expect(write.mock.calls.map((call) => call[1])).toEqual(['처음', '처음 + 추가'])
    expect(move).toHaveBeenCalledTimes(1)
    expect(notes.get('TEST-001')).toBeUndefined()
  })
  it('덧쓴 글의 두 번째 저장이 실패하면 이동하지 않고 새 글을 남긴다', async () => {
    const notes = new ViewerNotes(),
      reply = deferred<boolean>(),
      transition = new ViewerNoteTransition(),
      move = vi.fn()
    const write = vi.fn().mockReturnValueOnce(reply.promise).mockResolvedValueOnce(false)
    notes.edit('TEST-001', '처음')
    const pending = transition.run(() => notes.save('TEST-001', null, write), move)
    await Promise.resolve()
    notes.edit('TEST-001', '새 글')
    reply.resolve(true)
    await pending
    expect(move).not.toHaveBeenCalled()
    expect(notes.get('TEST-001')).toMatchObject({ text: '새 글', failed: true, saving: false })
  })
  it('작품 A의 늦은 저장 응답은 B의 초안을 건드리지 않는다', async () => {
    const notes = new ViewerNotes(),
      reply = deferred<boolean>()
    notes.edit('TEST-001', 'A 글')
    const pending = notes.save('TEST-001', null, () => reply.promise)
    await Promise.resolve()
    notes.edit('TEST-002', 'B 글')
    reply.resolve(false)
    await pending
    expect(notes.get('TEST-001')).toMatchObject({ text: 'A 글', failed: true })
    expect(notes.get('TEST-002')).toMatchObject({ text: 'B 글', failed: false })
  })
  it('빈 메모도 저장 결과를 확인하며 초안 없는 이동은 쓰지 않는다', async () => {
    const notes = new ViewerNotes(),
      write = vi.fn().mockResolvedValue(true)
    expect(await notes.save('TEST-001', null, write)).toBe(true)
    expect(write).not.toHaveBeenCalled()
    notes.edit('TEST-001', '')
    expect(await notes.save('TEST-001', null, write)).toBe(true)
    expect(write).toHaveBeenCalledWith('TEST-001', '', null)
  })
  it('외부 구독에 저장 중·실패·수정·성공을 알린다', async () => {
    const notes = new ViewerNotes(),
      changed = vi.fn(),
      unsub = notes.subscribe(changed)
    notes.edit('TEST-001', '글')
    await notes.save('TEST-001', null, async () => false)
    expect(changed).toHaveBeenCalledTimes(3)
    notes.edit('TEST-001', '수정')
    await notes.save('TEST-001', null, async () => true)
    expect(notes.snapshot()).toBe(6)
    unsub()
    notes.edit('TEST-002', '다른 글')
    expect(changed).toHaveBeenCalledTimes(6)
  })
})

describe('메모 저장 뒤 이동', () => {
  it.each([true, false])('저장 결과 %s일 때 성공만 이동한다', async (ok) => {
    const transition = new ViewerNoteTransition(),
      reply = deferred<boolean>(),
      move = vi.fn()
    const pending = transition.run(() => reply.promise, move)
    expect(move).not.toHaveBeenCalled()
    reply.resolve(ok)
    await pending
    expect(move).toHaveBeenCalledTimes(ok ? 1 : 0)
  })
  it('저장 대기 중 화살표·닫기 연타는 첫 조작만 실행한다', async () => {
    const transition = new ViewerNoteTransition(),
      reply = deferred<boolean>(),
      first = vi.fn(),
      second = vi.fn()
    const pending = transition.run(() => reply.promise, first)
    await transition.run(() => Promise.resolve(true), second)
    reply.resolve(true)
    await pending
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()
  })
  it('대상 변경·잠금·unmount 뒤 늦은 저장 성공은 이동하지 않는다', async () => {
    const transition = new ViewerNoteTransition(),
      reply = deferred<boolean>(),
      stale = vi.fn(),
      current = vi.fn()
    const pending = transition.run(() => reply.promise, stale)
    transition.invalidate()
    await transition.run(() => Promise.resolve(true), current)
    reply.resolve(true)
    await pending
    expect(stale).not.toHaveBeenCalled()
    expect(current).toHaveBeenCalledTimes(1)
  })
})

describe('메모의 실제 기록 결과', () => {
  function fixture() {
    const dir = tmpDir('viewer-note-'),
      file = path.join(dir, 'library.json')
    return { file, lib: new LibraryStore(file, path.join(dir, 'history.json')) }
  }
  it('메모 저장 성공은 실제 파일에 쓴 뒤에 돌려준다', () => {
    const { file, lib } = fixture()
    try {
      expect(lib.patch('TEST-001', { note: '실제 기록' })?.note).toBe('실제 기록')
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))['TEST-001'].note).toBe('실제 기록')
      expect(lib.patch('TEST-001', { note: '' })).toBeNull()
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({})
    } finally {
      lib.flush()
    }
  })
  it('기록 실패를 성공으로 돌려주지 않고 이전 파일과 새 메모를 지킨다', () => {
    const { file, lib } = fixture()
    try {
      lib.patch('TEST-001', { note: '이전 글' })
      const rename = fs.renameSync
      const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
        if (to === file) throw Object.assign(Error('시험 잠금'), { code: 'EBUSY' })
        return rename(from, to)
      })
      expect(() => lib.patch('TEST-001', { note: '새 글' })).toThrow('메모를 기록 파일에 저장하지 못했습니다')
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))['TEST-001'].note).toBe('이전 글')
      expect(lib.get('TEST-001')?.note).toBe('새 글')
      spy.mockRestore()
      expect(lib.patch('TEST-001', { note: '새 글' })?.note).toBe('새 글')
      expect(JSON.parse(fs.readFileSync(file, 'utf8'))['TEST-001'].note).toBe('새 글')
    } finally {
      vi.restoreAllMocks()
      lib.flush()
    }
  })
  it('기록을 읽지 못했으면 원래 파일을 덮어쓰지 않고 실패로 돌려준다', () => {
    const dir = tmpDir('viewer-note-read-'),
      file = path.join(dir, 'library.json'),
      before = JSON.stringify({ 'TEST-001': { code: 'TEST-001', note: '원래 글' } })
    fs.writeFileSync(file, before)
    const read = fs.readFileSync
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation(((name: fs.PathOrFileDescriptor, options?: never) => {
      if (name === file) throw Error('시험 읽기 실패')
      return read(name, options)
    }) as typeof fs.readFileSync)
    const lib = new LibraryStore(file, path.join(dir, 'history.json'))
    spy.mockRestore()
    try {
      expect(() => lib.patch('TEST-001', { note: '새 글' })).toThrow('메모를 기록 파일에 저장하지 못했습니다')
      expect(fs.readFileSync(file, 'utf8')).toBe(before)
    } finally {
      lib.flush()
    }
  })
})
