// 고프레임 재생: 도구 찾기·mpv 인수·환경·스크립트 쓰기. 진짜 mpv는 띄우지 않고 가짜 spawn으로 본다.
import type { ChildProcess, SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { findHfr, HFR_LOG_NAME, HFR_SCRIPT, HFR_SCRIPT_NAME, hfrArgs, hfrEnv, playHfr, type SpawnFn } from '../../src/main/videos/hfr'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)

const NEED = [
  ['mpv', 'mpv.exe'],
  ['vs', 'Lib', 'site-packages', 'vapoursynth', 'vsscript.dll'],
  ['mlrt', 'vstrt.dll'],
  ['mlrt', 'models', 'rife', 'rife_v4.4.onnx'],
  ['scripts', 'vsmlrt.py'],
]

/** 가짜 tools\hfr (빈 파일) */
function fakeTools(): string {
  const dir = tmpDir('hfr-')
  for (const parts of NEED) {
    const p = path.join(dir, ...parts)
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, '')
  }
  fs.mkdirSync(path.join(dir, 'mlrt', 'vsmlrt-cuda'), { recursive: true })
  return dir
}

function fakeSpawn(outcome: 'spawn' | 'error'): { spawn: SpawnFn; calls: { command: string; args: string[]; options: SpawnOptions }[]; unrefs: number } {
  const rec = { calls: [] as { command: string; args: string[]; options: SpawnOptions }[], unrefs: 0 }
  const spawn: SpawnFn = (command, args, options) => {
    rec.calls.push({ command, args, options })
    const child = new EventEmitter() as ChildProcess
    child.unref = () => {
      rec.unrefs++
    }
    setImmediate(() => (outcome === 'spawn' ? child.emit('spawn') : child.emit('error', new Error('뜨지 못함'))))
    return child
  }
  return {
    spawn,
    calls: rec.calls,
    get unrefs() {
      return rec.unrefs
    },
  }
}

describe('고프레임 도구 찾기', () => {
  it('하나라도 없으면 null이라 단추를 보이지 않는다', () => {
    const dir = fakeTools()
    expect(findHfr(dir)?.mpv).toBe(path.join(dir, 'mpv', 'mpv.exe'))
    fs.rmSync(path.join(dir, 'mlrt', 'models', 'rife', 'rife_v4.4.onnx'))
    expect(findHfr(dir)).toBeNull()
    expect(findHfr(path.join(dir, '없는 폴더'))).toBeNull()
  })
})

describe('mpv 인수와 환경', () => {
  it('스크립트는 작업 폴더 기준 이름으로, 영상은 -- 뒤에 그대로 넘긴다', () => {
    const file = path.join('영상', '-시작이 빼기인 이름 [1080p] ㅁㅁ.mp4')
    const args = hfrArgs(file)
    expect(args.at(-1)).toBe(file)
    expect(args.at(-2)).toBe('--')
    expect(args).toContain(`--vf=vapoursynth=file=${HFR_SCRIPT_NAME}:buffered-frames=8:concurrent-frames=4`)
    expect(args).toContain(`--log-file=${HFR_LOG_NAME}`)
    expect(args).toContain('--no-config')
    // 재생 위치를 남기지 않는다 (mpv 기록 파일을 만들지 않게)
    expect(args).toContain('--save-position-on-quit=no')
  })

  it('캐시·임시·설정 자리를 모두 tools\\hfr 안으로 돌린다', () => {
    const dir = fakeTools()
    const env = hfrEnv(findHfr(dir)!, { PATH: 'x', TEMP: 'C:\\temp', APPDATA: 'C:\\appdata' })
    expect(env.PATH).toBe('x')
    for (const key of ['TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA', 'CUDA_CACHE_PATH', 'COVER_HFR_DIR', 'VSSCRIPT_PATH'] as const) expect(env[key]!.startsWith(dir)).toBe(true)
  })
})

describe('고프레임 재생 띄우기', () => {
  it('스크립트를 맞춰 쓰고 떨어진 프로세스로 띄운 뒤 놓아 준다', async () => {
    const dir = fakeTools()
    fs.writeFileSync(path.join(dir, HFR_SCRIPT_NAME), '옛 내용')
    const fake = fakeSpawn('spawn')
    await playHfr(findHfr(dir)!, 'C:\\영상\\a.mp4', fake.spawn)
    expect(fs.readFileSync(path.join(dir, HFR_SCRIPT_NAME), 'utf8')).toBe(HFR_SCRIPT)
    expect(fake.calls).toHaveLength(1)
    expect(fake.calls[0].command).toBe(path.join(dir, 'mpv', 'mpv.exe'))
    expect(fake.calls[0].options).toMatchObject({ cwd: dir, detached: true, stdio: 'ignore' })
    expect(fake.unrefs).toBe(1)
    for (const d of ['temp', 'engines', 'cuda-cache']) expect(fs.existsSync(path.join(dir, d))).toBe(true)
  })

  it('뜨지 못하면 예외로 알린다 (재생 기록을 남기지 않게)', async () => {
    const dir = fakeTools()
    await expect(playHfr(findHfr(dir)!, 'a.mp4', fakeSpawn('error').spawn)).rejects.toThrow('뜨지 못함')
  })

  it('보간 스크립트: 40fps를 넘거나 모르면 그대로, 크기 칸 세 개, 장면 바뀜 표시', () => {
    expect(HFR_SCRIPT).toContain('if 0 < fps <= 40:')
    expect(HFR_SCRIPT).toContain('BUCKETS = ((768, 512), (1280, 736), (1920, 1088))')
    expect(HFR_SCRIPT).toContain('_SceneChangeNext')
    // v4.4·v4.6은 RTX 50 계열 TensorRT에서 보간 프레임이 깨졌다
    expect(HFR_SCRIPT).toContain('RIFEModel.v4_25,')
    // 템플릿 글자 안에 백슬래시가 섞이면 파이썬 코드가 바뀐다
    expect(HFR_SCRIPT).not.toContain('\\')
  })
})
