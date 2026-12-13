// 자막 만들기: 자막 없는 영상을 AutoSubtitle_v3 창의 대기열로 보낸다.
// 자막을 실제로 만드는 일(설정·진행·완료 확인·번역 엔진)은 모두 AutoSubtitle 창이 한다. 여기서는 보낼 파일을 확인하고 넘기기만 한다.
// AutoSubtitle 쪽 입구 (그 저장소의 CURRENT_ARCHITECTURE.md 5-5):
//   python main.py --enqueue --source CoverViewer --json <넘길 파일>
//   켜진 창이 있으면 그 대기열에 넣고 바로 끝나고(queued), 없으면 창을 따로 띄우고 끝난다(started·starting).
//   없는 파일·AutoSubtitle이 받지 않는 형식은 AutoSubtitle이 빼서 수를 알려 주고, 남는 것이 없으면 아무것도 하지 않는다(none).
//   결과는 stdout의 JSON 한 줄. 넘길 파일에 autostart: true를 넣어, AutoSubtitle 창이 쉬고 있으면 "작업 시작"을 누른 것처럼 바로 시작하게 한다
//   (이미 작업 중이면 돌고 있는 작업이 이어서 한다).
// AutoSubtitle은 작업하는 동안 logs\gpu_busy.json을 30초마다 새로 쓴다. autoSubtitleBusy가 이것을 보고, 그동안 번역 서버를 켜지 않는다.
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { ownSubtitles } from '@shared/videoNames'
import { MAX_SUBTITLE_SEND, type AutoSubtitleInfo, type SubtitleSendResult, type SubtitleSkips } from '@shared/videoTypes'
import type { VideoStore } from './store'

/** 설정이 비어 있을 때 쓰는 폴더: CoverViewer 폴더 옆의 이 이름 */
export const AUTOSUBTITLE_FOLDER = 'AutoSubtitle_v3'
/** AutoSubtitle은 가상 환경 없이 python main.py로 켠다 */
const PYTHON = 'python'
/** 명령은 보통 0.2초, 창을 새로 띄워도 15초 안에 끝난다 */
const TIMEOUT_MS = 60_000

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => ChildProcess

export interface AutoSubtitleDeps {
  /** AutoSubtitle 폴더 */
  dir(): string
  /** AutoSubtitle 대기열에 넣은 뒤 (번역 서버를 끄고 쉬게 해 그래픽 메모리를 비운다. AutoSubtitle의 Whisper가 GPU를 쓴다) */
  onQueued?(): void
  /** 시험에서는 가짜를 넘긴다 (진짜 python·AutoSubtitle을 띄우지 않는다) */
  spawn?: SpawnFn
  timeoutMs?: number
}

/** AutoSubtitle 폴더: 설정값, 비었으면 CoverViewer 폴더(데이터 폴더의 부모) 옆의 AutoSubtitle_v3. 도구 폴더(tools)와 같은 방식이다. */
export function autoSubtitleDirFor(setting: string, dataDir: string): string {
  const s = setting.trim()
  return s ? path.resolve(s) : path.join(path.dirname(path.dirname(path.resolve(dataDir))), AUTOSUBTITLE_FOLDER)
}

export function autoSubtitleInfo(dir: string): AutoSubtitleInfo {
  return { dir, found: !!dir && fs.existsSync(path.join(dir, 'main.py')) }
}

function requireDir(dir: string): void {
  if (!autoSubtitleInfo(dir).found) throw new Error(`AutoSubtitle 폴더가 없습니다: ${dir || '(없음)'} — 설정 → 자막 만들기에서 정하세요`)
}

/**
 * 보낼 파일: 목록에 있고, DVD가 아니고, 드라이브가 연결돼 있고, 디스크에 있고, 같은 이름 자막이 지금도 없는 것.
 * 자막은 목록(훑은 때)이 아니라 지금 폴더를 다시 읽어 본다 (그사이 AutoSubtitle이 만들었을 수 있다). 고른 순서대로, max개까지.
 */
export function subtitleTargets(store: VideoStore, ids: string[], max = MAX_SUBTITLE_SEND): { paths: string[]; skipped: SubtitleSkips } {
  const skipped: SubtitleSkips = { hasSubs: 0, dvd: 0, offline: 0, missing: 0, unsupported: 0, overLimit: 0 }
  const paths: string[] = []
  const seen = new Set<string>()
  // 같은 폴더를 여러 번 읽지 않는다
  const folders = new Map<string, string[]>()
  for (const id of ids) {
    let found: ReturnType<VideoStore['find']>
    try {
      found = store.find(id)
    } catch {
      skipped.missing++
      continue
    }
    const { file, abs } = found
    if (file.dvd) {
      skipped.dvd++
      continue
    }
    if (!abs) {
      skipped.offline++
      continue
    }
    const key = abs.toLowerCase()
    if (seen.has(key)) continue
    let names: string[]
    try {
      if (!fs.statSync(abs).isFile()) throw new Error('not a file')
      const dir = path.dirname(abs)
      names = folders.get(dir) ?? fs.readdirSync(dir)
      folders.set(dir, names)
    } catch {
      skipped.missing++
      continue
    }
    if (ownSubtitles(path.basename(abs), names).length) {
      skipped.hasSubs++
      continue
    }
    if (paths.length >= max) {
      skipped.overLimit++
      continue
    }
    seen.add(key)
    paths.push(abs)
  }
  return { paths, skipped }
}

/** AutoSubtitle --enqueue가 stdout에 남기는 JSON 한 줄 */
interface EnqueueReply {
  ok?: boolean
  status?: string
  count?: number
  /** 없는 파일·AutoSubtitle이 받지 않는 형식 (요청에 넣지 않았다) */
  skipped?: { missing?: number; unsupported?: number }
  error?: string
}

export interface EnqueueResult {
  /** none: AutoSubtitle이 받을 것이 없어 아무것도 하지 않음 */
  status: 'queued' | 'started' | 'starting' | 'none'
  count: number
  skipped: { missing: number; unsupported: number }
}

function lastJson(text: string): EnqueueReply | null {
  for (const line of text.split(/\r?\n/).reverse()) {
    const t = line.trim()
    if (!t.startsWith('{')) continue
    try {
      return JSON.parse(t) as EnqueueReply
    } catch {
      // 다음 줄
    }
  }
  return null
}

const PYTHON_MISSING = 'python을 찾지 못했습니다 (AutoSubtitle을 켜는 Python이 PATH에 있어야 합니다)'

function run(spawn: SpawnFn, dir: string, handoff: string, timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess
    try {
      // 인수 배열로 넘긴다 (셸을 거치지 않으므로 한글·공백·괄호·@·이모지 경로도 그대로). 경로들은 JSON 파일로 넘긴다.
      child = spawn(PYTHON, ['main.py', '--enqueue', '--source', 'CoverViewer', '--json', handoff], { cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (e) {
      reject(e)
      return
    }
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (b: Buffer) => (stdout = (stdout + b.toString('utf8')).slice(-20_000)))
    child.stderr?.on('data', (b: Buffer) => (stderr = (stderr + b.toString('utf8')).slice(-4000)))
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('AutoSubtitle이 1분 동안 답하지 않습니다'))
    }, timeoutMs)
    child.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      reject(e.code === 'ENOENT' ? new Error(PYTHON_MISSING) : e)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
  })
}

/** 넘길 파일(handoff-*.json)이 남아 있으면 지운다 (명령이 끝나면 바로 지우므로 앱이 도중에 꺼졌을 때만 남는다) */
function cleanHandoffs(dir: string): void {
  try {
    for (const n of fs.readdirSync(dir))
      if (/^handoff-.*\.json$/i.test(n) && Date.now() - fs.statSync(path.join(dir, n)).mtimeMs > 3600_000) fs.rmSync(path.join(dir, n), { force: true })
  } catch {
    // 없으면 그만
  }
}

/**
 * 파일들을 AutoSubtitle 창의 대기열로 넘긴다. handoffDir(CoverViewer\data\videos\autosubtitle)에 경로 목록 JSON을 써서 넘기고,
 * 명령이 끝나면(AutoSubtitle이 자기 대기 폴더로 옮겨 적은 뒤) 지운다.
 */
export async function sendToAutoSubtitle(paths: string[], dir: string, handoffDir: string, opts: { spawn?: SpawnFn; timeoutMs?: number } = {}): Promise<EnqueueResult> {
  requireDir(dir)
  fs.mkdirSync(handoffDir, { recursive: true })
  cleanHandoffs(handoffDir)
  const handoff = path.join(handoffDir, `handoff-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`)
  fs.writeFileSync(handoff, JSON.stringify({ version: 1, source: 'CoverViewer', autostart: true, paths }, null, 1), 'utf8')
  try {
    const { code, stdout, stderr } = await run(opts.spawn ?? nodeSpawn, dir, handoff, opts.timeoutMs ?? TIMEOUT_MS)
    const reply = lastJson(stdout)
    if (code === 0 && reply?.ok) {
      const status = reply.status === 'started' || reply.status === 'starting' || reply.status === 'none' ? reply.status : 'queued'
      const n = (v: unknown) => Math.max(0, Math.floor(Number(v)) || 0)
      return {
        status,
        count: reply.count === undefined ? paths.length : n(reply.count),
        skipped: { missing: n(reply.skipped?.missing), unsupported: n(reply.skipped?.unsupported) },
      }
    }
    // 9009: 윈도우가 명령을 못 찾음 (Microsoft Store의 python 바로 가기 등)
    if (code === 9009) throw new Error(PYTHON_MISSING)
    const why = reply?.error || stderr.trim().split(/\r?\n/).pop() || `종료 코드 ${code}`
    throw new Error(`AutoSubtitle: ${why}`)
  } finally {
    fs.rmSync(handoff, { force: true })
  }
}

/** 자막 만들기 전체: 확인 → 넘기기 → (넣은 것이 있으면) 번역 서버 끄기 */
export async function makeSubtitles(
  store: VideoStore,
  ids: string[],
  deps: AutoSubtitleDeps | undefined,
  handoffDir: string,
  onSent?: (paths: string[], result: SubtitleSendResult) => void,
): Promise<SubtitleSendResult> {
  const { paths, skipped } = subtitleTargets(store, ids)
  if (!paths.length) return { sent: 0, status: 'none', skipped }
  if (!deps) throw new Error('자막 만들기를 쓸 수 없습니다')
  const dir = deps.dir()
  requireDir(dir)
  const r = await sendToAutoSubtitle(paths, dir, handoffDir, deps)
  // 넣은 것이 있을 때만 번역 서버를 끈다 (실패했거나 받을 것이 없었으면 그대로 둔다).
  // AutoSubtitle은 넣은 뒤 사전 점검을 거쳐 시작하므로 넣은 직후에 꺼도 늦지 않다. 그 뒤로는 gpu_busy.json을 보고 쉰다
  if (r.status !== 'none' && r.count > 0) deps.onQueued?.()
  const result: SubtitleSendResult = { sent: r.count, status: r.status, skipped: { ...skipped, missing: skipped.missing + r.skipped.missing, unsupported: r.skipped.unsupported } }
  try {
    onSent?.(paths, result)
  } catch (e) {
    result.historyWarning = e instanceof Error ? e.message : String(e)
  }
  return result
}

// ---------- AutoSubtitle 작업 중 표시 (gpu_busy.json) ----------

/** AutoSubtitle이 작업하는 동안 30초마다 새로 쓰는 파일 (그 저장소의 CURRENT_ARCHITECTURE.md 5-5) */
export const GPU_BUSY_FILE = path.join('logs', 'gpu_busy.json')
/** 이보다 오래 새로 쓰이지 않았으면 (AutoSubtitle이 죽었거나 멈춤) 작업 중으로 보지 않는다 */
export const GPU_BUSY_STALE_MS = 120_000

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    // 권한이 없을 뿐 살아 있는 프로세스
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * AutoSubtitle이 그래픽 카드를 쓰는 작업 중인지: logs\gpu_busy.json이 2분 안에 새로 쓰였고, 적힌 프로세스가 살아 있음.
 * 번역 서버(그래픽 메모리 약 10GB)가 Whisper와 16GB 카드에서 겹치지 않게 번역이 이것을 보고 쉰다.
 */
export function autoSubtitleBusy(dir: string, now = Date.now(), alive: (pid: number) => boolean = pidAlive): boolean {
  if (!dir) return false
  const file = path.join(dir, GPU_BUSY_FILE)
  try {
    const stat = fs.statSync(file)
    if (now - stat.mtimeMs > GPU_BUSY_STALE_MS) return false
    const pid = Number((JSON.parse(fs.readFileSync(file, 'utf8')) as { pid?: unknown }).pid)
    return !Number.isInteger(pid) || pid <= 0 || alive(pid)
  } catch (e) {
    // 파일이 없으면 쉬는 중. 막 바꿔 쓰는 중이라 읽지 못했으면 새로 쓰인 파일이니 작업 중으로 본다
    return (e as NodeJS.ErrnoException).code !== 'ENOENT' && fs.existsSync(file)
  }
}
