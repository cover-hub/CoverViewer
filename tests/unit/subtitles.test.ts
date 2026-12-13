// 자막 만들기: 보낼 파일 고르기와 AutoSubtitle(--enqueue)에 넘기기. 진짜 python·AutoSubtitle은 띄우지 않고 가짜 spawn으로 본다.
import type { ChildProcess, SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { VideoFile } from '@shared/videoTypes'
import { VideoStore } from '../../src/main/videos/store'
import {
  autoSubtitleBusy,
  autoSubtitleDirFor,
  autoSubtitleInfo,
  GPU_BUSY_FILE,
  GPU_BUSY_STALE_MS,
  makeSubtitles,
  sendToAutoSubtitle,
  subtitleTargets,
  type AutoSubtitleDeps,
  type SpawnFn,
} from '../../src/main/videos/subtitles'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)

/** 한글·공백·대괄호·@·이모지가 섞인 실제 같은 이름 */
const ODD = 'ㅁㅁsite800.com@SSIS-001 [1080p] (자막) 😀.mp4'

function touch(root: string, rel: string): void {
  const p = path.join(root, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, 'x')
}

function entry(root: string, rel: string, extra: Partial<VideoFile> = {}): VideoFile {
  return {
    id: `${root}:${rel}`,
    root,
    rel,
    name: path.basename(rel),
    dir: path.dirname(rel) === '.' ? '' : path.dirname(rel),
    size: 1,
    mtime: 0,
    kind: 'catalog',
    code: null,
    how: 'name',
    part: null,
    subs: 0,
    dvd: false,
    review: null,
    ...extra,
  }
}

/** 영상 폴더 둘(a: 연결됨, b: 빠짐)과 목록 */
function makeStore(): { store: VideoStore; lib: string } {
  const base = tmpDir('subs-')
  const lib = path.join(base, 'lib')
  touch(lib, ODD)
  touch(lib, 'SSIS-002.mp4')
  touch(lib, 'SSIS-002.srt') // 목록에는 자막이 없다고 돼 있어도 지금 폴더에 있으면 뺀다
  touch(lib, 'SSIS-003.mp4')
  touch(lib, 'SSIS-003.FHD.mp4')
  touch(lib, 'SSIS-003.FHD.srt') // 이름이 더 긴 FHD의 자막 → SSIS-003.mp4는 자막 없음
  touch(lib, 'DVD/VIDEO_TS/VIDEO_TS.IFO')
  const store = new VideoStore(path.join(base, 'data', 'videos'))
  const root = (id: string, p: string) => ({ id, path: p, volume: null, label: id, rules: {}, addedAt: 0, lastScan: 0, error: null })
  store.state.update((s) => ({ ...s, roots: [root('a', lib), root('b', path.join(base, 'gone'))] }))
  store.index.set({
    a: [
      entry('a', ODD),
      entry('a', 'SSIS-002.mp4'),
      entry('a', 'SSIS-003.mp4'),
      entry('a', 'SSIS-003.FHD.mp4', { subs: 1 }),
      entry('a', 'DVD\\VIDEO_TS\\VIDEO_TS.IFO', { dvd: true }),
      entry('a', 'deleted.mp4'),
    ],
    b: [entry('b', 'SSIS-009.mp4')],
  })
  store.current.set('a', lib)
  store.current.set('b', null)
  // 늦게 저장하는 타이머가 시험 폴더를 지운 뒤에 다시 만들지 않게 지금 저장한다
  store.flush()
  return { store, lib }
}

/** 가짜 python 프로세스: 넘긴 파일을 읽어 두고, 정한 출력·종료 코드로 끝난다 */
function fakeSpawn(reply: { stdout?: string; code?: number | null; error?: NodeJS.ErrnoException; never?: boolean }) {
  const calls: { command: string; args: string[]; options: SpawnOptions; handoff: unknown }[] = []
  let killed = false
  const spawn: SpawnFn = (command, args, options) => {
    const json = args[args.indexOf('--json') + 1]
    calls.push({ command, args, options, handoff: json && fs.existsSync(json) ? JSON.parse(fs.readFileSync(json, 'utf8')) : null })
    const child = new EventEmitter() as ChildProcess & EventEmitter
    Object.assign(child, { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => (killed = true) })
    setImmediate(() => {
      if (reply.error) return void child.emit('error', reply.error)
      if (reply.never) return
      if (reply.stdout) child.stdout!.emit('data', Buffer.from(reply.stdout))
      child.emit('close', reply.code ?? 0)
    })
    return child
  }
  return { spawn, calls, killed: () => killed }
}

function fakeAutoSubtitle(): string {
  const dir = tmpDir('autosub-')
  fs.writeFileSync(path.join(dir, 'main.py'), '# 가짜')
  return dir
}

describe('자막 만들기: 폴더', () => {
  it('설정이 비면 CoverViewer 폴더 옆의 AutoSubtitle_v3', () => {
    // 데이터 폴더는 path로 만든 절대 경로 (윈도우는 C:\Desk 같은 드라이브 맨 위, 리눅스는 /Desk). 드라이브 문자를 글자로 쓰면 리눅스에서는 상대 경로가 된다
    const desk = path.resolve('/', 'Desk')
    expect(autoSubtitleDirFor('', path.join(desk, 'CoverViewer', 'data'))).toBe(path.join(desk, 'AutoSubtitle_v3'))
    expect(autoSubtitleDirFor('  D:\\tools\\AutoSub  ', 'C:\\Desk\\CoverViewer\\data')).toBe(path.resolve('D:\\tools\\AutoSub'))
    expect(autoSubtitleInfo(fakeAutoSubtitle()).found).toBe(true)
    expect(autoSubtitleInfo(path.join(tmpDir('none-'), 'x')).found).toBe(false)
    expect(autoSubtitleInfo('').found).toBe(false)
  })
})

describe('자막 만들기: 보낼 파일', () => {
  it('목록에 있고 연결돼 있고 지금도 자막이 없는 파일만, 고른 순서대로', () => {
    const { store, lib } = makeStore()
    const ids = ['b:SSIS-009.mp4', `a:${ODD}`, 'a:SSIS-002.mp4', 'a:SSIS-003.FHD.mp4', 'a:SSIS-003.mp4', 'a:DVD\\VIDEO_TS\\VIDEO_TS.IFO', 'a:deleted.mp4', 'nope', `a:${ODD}`]
    const r = subtitleTargets(store, ids)
    expect(r.paths).toEqual([path.join(lib, ODD), path.join(lib, 'SSIS-003.mp4')])
    expect(r.skipped).toEqual({ hasSubs: 2, dvd: 1, offline: 1, missing: 2, unsupported: 0, overLimit: 0 })
  })

  it('한 번에 보내는 수를 넘으면 뒤의 것은 뺀다', () => {
    const { store, lib } = makeStore()
    const r = subtitleTargets(store, ['a:SSIS-003.mp4', `a:${ODD}`], 1)
    expect(r.paths).toEqual([path.join(lib, 'SSIS-003.mp4')])
    expect(r.skipped.overLimit).toBe(1)
  })
})

describe('자막 만들기: AutoSubtitle에 넘기기', () => {
  it('python main.py --enqueue --json 넘길 파일 (인수 배열, AutoSubtitle 폴더에서), 끝나면 넘길 파일을 지운다', async () => {
    const dir = fakeAutoSubtitle()
    const handoffDir = path.join(tmpDir('handoff-'), 'autosubtitle')
    const fake = fakeSpawn({ stdout: 'INFO: 무시되는 줄\n{"ok": true, "status": "queued", "count": 2, "request": "r.json", "skipped": {"missing": 0, "unsupported": 0}}\n' })
    const paths = [`E:\\배우\\${ODD}`, 'E:\\a b\\SSIS-003.mp4']
    const r = await sendToAutoSubtitle(paths, dir, handoffDir, { spawn: fake.spawn })
    expect(r).toEqual({ status: 'queued', count: 2, skipped: { missing: 0, unsupported: 0 } })
    expect(fake.calls).toHaveLength(1)
    const [call] = fake.calls
    expect(call.command).toBe('python')
    expect(call.args.slice(0, 5)).toEqual(['main.py', '--enqueue', '--source', 'CoverViewer', '--json'])
    expect(path.dirname(call.args[5])).toBe(handoffDir)
    expect(call.options).toMatchObject({ cwd: dir, windowsHide: true })
    expect(call.options.shell).toBeFalsy()
    // autostart: AutoSubtitle이 쉬고 있으면 넣은 뒤 바로 시작한다
    expect(call.handoff).toEqual({ version: 1, source: 'CoverViewer', autostart: true, paths })
    expect(fs.readdirSync(handoffDir)).toEqual([])
  })

  it('창을 새로 띄웠으면 started, AutoSubtitle이 받지 않는 형식뿐이면 none', async () => {
    const started = fakeSpawn({ stdout: '{"ok": true, "status": "started", "count": 1}\n' })
    expect(await sendToAutoSubtitle(['E:\\x.mp4'], fakeAutoSubtitle(), tmpDir('h-'), { spawn: started.spawn })).toEqual({
      status: 'started',
      count: 1,
      skipped: { missing: 0, unsupported: 0 },
    })
    const none = fakeSpawn({ stdout: '{"ok": true, "status": "none", "count": 0, "skipped": {"missing": 1, "unsupported": 2}}\n' })
    expect(await sendToAutoSubtitle(['E:\\x.wmv'], fakeAutoSubtitle(), tmpDir('h-'), { spawn: none.spawn })).toEqual({
      status: 'none',
      count: 0,
      skipped: { missing: 1, unsupported: 2 },
    })
  })

  it('폴더·python이 없거나 AutoSubtitle이 실패하면 알기 쉬운 오류', async () => {
    const handoffDir = tmpDir('h-')
    const none = fakeSpawn({})
    await expect(sendToAutoSubtitle(['E:\\x.mp4'], path.join(handoffDir, 'missing'), handoffDir, { spawn: none.spawn })).rejects.toThrow('AutoSubtitle 폴더가 없습니다')
    expect(none.calls).toHaveLength(0)

    const dir = fakeAutoSubtitle()
    const enoent = Object.assign(new Error('spawn python ENOENT'), { code: 'ENOENT' })
    await expect(sendToAutoSubtitle(['E:\\x.mp4'], dir, handoffDir, { spawn: fakeSpawn({ error: enoent }).spawn })).rejects.toThrow('python을 찾지 못했습니다')
    await expect(sendToAutoSubtitle(['E:\\x.mp4'], dir, handoffDir, { spawn: fakeSpawn({ code: 9009 }).spawn })).rejects.toThrow('python을 찾지 못했습니다')
    const failed = fakeSpawn({ code: 2, stdout: `${JSON.stringify({ ok: false, error: '대기열에 넣을 파일 경로가 없습니다' })}\n` })
    await expect(sendToAutoSubtitle(['E:\\x.mp4'], dir, handoffDir, { spawn: failed.spawn })).rejects.toThrow('AutoSubtitle: 대기열에 넣을 파일 경로가 없습니다')
    const hung = fakeSpawn({ never: true })
    await expect(sendToAutoSubtitle(['E:\\x.mp4'], dir, handoffDir, { spawn: hung.spawn, timeoutMs: 30 })).rejects.toThrow('답하지 않습니다')
    expect(hung.killed()).toBe(true)
    expect(fs.readdirSync(handoffDir).filter((n) => n.startsWith('handoff-'))).toEqual([])
  })

  it('대기열에 넣은 것이 있을 때만 번역 서버를 끈다 (보낼 것이 없거나, 폴더가 없거나, AutoSubtitle이 받지 않으면 그대로)', async () => {
    const { store, lib } = makeStore()
    const handoffDir = tmpDir('h-')
    let stopped = 0
    const fake = fakeSpawn({ stdout: '{"ok": true, "status": "queued", "count": 1}\n' })
    const deps: AutoSubtitleDeps = { dir: () => fakeAutoSubtitle(), onQueued: () => void stopped++, spawn: fake.spawn }

    const none = await makeSubtitles(store, ['a:SSIS-002.mp4'], deps, handoffDir)
    expect(none).toEqual({ sent: 0, status: 'none', skipped: { hasSubs: 1, dvd: 0, offline: 0, missing: 0, unsupported: 0, overLimit: 0 } })
    expect(stopped).toBe(0)

    await expect(makeSubtitles(store, [`a:${ODD}`], { ...deps, dir: () => path.join(lib, 'nowhere') }, handoffDir)).rejects.toThrow('AutoSubtitle 폴더가 없습니다')
    expect(stopped).toBe(0)

    const refused = fakeSpawn({ stdout: '{"ok": true, "status": "none", "count": 0, "skipped": {"missing": 0, "unsupported": 1}}\n' })
    const nothing = await makeSubtitles(store, [`a:${ODD}`], { ...deps, spawn: refused.spawn }, handoffDir)
    expect(nothing).toEqual({ sent: 0, status: 'none', skipped: { hasSubs: 0, dvd: 0, offline: 0, missing: 0, unsupported: 1, overLimit: 0 } })
    expect(stopped).toBe(0)

    const r = await makeSubtitles(store, [`a:${ODD}`, 'a:SSIS-002.mp4'], deps, handoffDir)
    expect(r).toEqual({ sent: 1, status: 'queued', skipped: { hasSubs: 1, dvd: 0, offline: 0, missing: 0, unsupported: 0, overLimit: 0 } })
    expect(stopped).toBe(1)
    expect((fake.calls[0].handoff as { paths: string[] }).paths).toEqual([path.join(lib, ODD)])
  })
})

describe('자막 만들기: AutoSubtitle 작업 중 표시 (gpu_busy.json)', () => {
  it('2분 안에 새로 쓰였고 적힌 프로세스가 살아 있을 때만 작업 중으로 본다', () => {
    const dir = tmpDir('busy-')
    expect(autoSubtitleBusy(dir)).toBe(false)
    expect(autoSubtitleBusy('')).toBe(false)
    fs.mkdirSync(path.join(dir, 'logs'))
    const file = path.join(dir, GPU_BUSY_FILE)
    fs.writeFileSync(file, JSON.stringify({ version: 1, pid: process.pid, state: 'busy', since: 1, updated_at: 2 }))
    expect(autoSubtitleBusy(dir)).toBe(true)
    // 지우지 못하고 죽었으면 쉬는 중
    expect(autoSubtitleBusy(dir, Date.now(), () => false)).toBe(false)
    // 2분 넘게 새로 쓰이지 않았으면 (멈춤) 쉬는 중
    expect(autoSubtitleBusy(dir, Date.now() + GPU_BUSY_STALE_MS + 1000)).toBe(false)
    // 읽지 못해도 새로 쓰인 파일이면 작업 중으로 본다
    fs.writeFileSync(file, '{')
    expect(autoSubtitleBusy(dir)).toBe(true)
    fs.rmSync(file)
    expect(autoSubtitleBusy(dir)).toBe(false)
  })
})
