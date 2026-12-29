// 로컬 번역 서버: llama.cpp의 llama-server를 CoverViewer\tools에서 띄운다.
//   - 번역 모델은 Ollama에 등록한 것(hy-mt…)을 같이 쓴다 (AutoSubtitle 등 다른 프로그램과 한 파일). Ollama 폴더는 읽기만 한다.
//   - 127.0.0.1에서만 열고, 켤 때마다 바꾸는 API 키를 붙인다 (브라우저의 다른 사이트가 쓰지 못하게).
//   - CUDA 캐시도 데이터 폴더 안에 둔다 (다른 폴더에 기록을 남기지 않는다).
//   - 앱이 비정상 종료돼 서버가 남았으면 다음 실행 때 pid 파일로 찾아 끈다 (GPU 메모리를 계속 잡고 있지 않게).
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { TranslateServerState } from '@shared/types'

export interface ServerPaths {
  exe: string
  model: string
  /** 화면에 보일 모델 이름 ("hy-mt2-7b:latest · Ollama" 또는 파일 이름) */
  name: string
}

/** Ollama 모델 폴더: OLLAMA_MODELS가 있으면 그것, 없으면 사용자 폴더의 .ollama\models */
export function ollamaModelsDir(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string {
  return env.OLLAMA_MODELS || path.join(home, '.ollama', 'models')
}

const MODEL_LAYER = 'application/vnd.ollama.image.model'

/**
 * Ollama에 등록한 번역 모델(이름에 hy-mt)의 GGUF 파일. manifests\registry.ollama.ai\library\이름\태그의
 * 모델 층(sha256) → blobs\sha256-…. Ollama가 꺼져 있어도 파일만 읽으면 된다.
 */
export function findOllamaModel(modelsDir: string): { model: string; name: string } | null {
  const lib = path.join(modelsDir, 'manifests', 'registry.ollama.ai', 'library')
  let names: string[]
  try {
    names = fs.readdirSync(lib).filter((n) => /hy-?mt/i.test(n))
  } catch {
    return null
  }
  for (const n of names.sort()) {
    let tags: string[]
    try {
      tags = fs.readdirSync(path.join(lib, n))
    } catch {
      continue
    }
    tags.sort((a, b) => Number(b === 'latest') - Number(a === 'latest') || a.localeCompare(b))
    for (const tag of tags) {
      try {
        const m = JSON.parse(fs.readFileSync(path.join(lib, n, tag), 'utf8')) as { layers?: { mediaType?: string; digest?: string }[] }
        const digest = /^sha256:([0-9a-f]{64})$/.exec(String(m.layers?.find((l) => l.mediaType === MODEL_LAYER)?.digest ?? ''))
        if (!digest) continue
        const blob = path.join(modelsDir, 'blobs', `sha256-${digest[1]}`)
        if (fs.existsSync(blob)) return { model: blob, name: `${n}:${tag} · Ollama` }
      } catch {
        // 깨진 manifest는 건너뛴다
      }
    }
  }
  return null
}

/**
 * tools\llama\llama-server.exe와 번역 모델. 모델은 Ollama의 hy-mt 모델(ollamaDir)이 먼저이고,
 * 없으면 예전 자리 tools\models\*.gguf (Hy-MT 먼저). ollamaDir이 null이면 Ollama를 보지 않는다 (검증용).
 */
export function findTools(toolsDir: string, ollamaDir: string | null = null): ServerPaths | null {
  const exe = path.join(toolsDir, 'llama', 'llama-server.exe')
  if (!fs.existsSync(exe)) return null
  const shared = ollamaDir ? findOllamaModel(ollamaDir) : null
  if (shared) return { exe, ...shared }
  const dir = path.join(toolsDir, 'models')
  let models: string[]
  try {
    models = fs.readdirSync(dir).filter((f) => /\.gguf$/i.test(f))
  } catch {
    return null
  }
  if (!models.length) return null
  models.sort((a, b) => Number(/hy-?mt/i.test(b)) - Number(/hy-?mt/i.test(a)) || a.localeCompare(b))
  return { exe, model: path.join(dir, models[0]), name: models[0] }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as net.AddressInfo).port
      s.close(() => resolve(port))
    })
  })
}

/** 지난번에 남은 서버가 있으면 끈다. 같은 실행 파일인지 확인한 뒤에만. */
export function killOrphan(pidFile: string): Promise<void> {
  let pid = 0
  try {
    pid = Number(fs.readFileSync(pidFile, 'utf8').trim())
  } catch {
    return Promise.resolve()
  }
  fs.rmSync(pidFile, { force: true })
  if (!pid) return Promise.resolve()
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true }, (err, out) => {
      if (!err && /llama-server\.exe/i.test(out)) {
        try {
          process.kill(pid)
        } catch {
          // 이미 끝남
        }
      }
      resolve()
    })
  })
}

export interface Completion {
  text: string
  /** 최대 길이에서 잘림 */
  cut: boolean
}

export class LlamaServer {
  state: TranslateServerState = 'off'
  error = ''
  private child: ChildProcess | null = null
  private port = 0
  private key = ''
  private log: string[] = []
  private starting: Promise<void> | null = null
  /** stop을 부른 횟수: 포트를 찾는 사이에 껐으면 프로세스를 띄우지 않는다 */
  private stops = 0
  private agent: http.Agent

  constructor(
    readonly paths: ServerPaths,
    readonly slots: number,
    private cacheDir: string,
    private pidFile: string,
    private onState: () => void,
  ) {
    this.agent = new http.Agent({ keepAlive: true, maxSockets: slots + 2 })
  }

  private set(state: TranslateServerState, error = ''): void {
    this.state = state
    this.error = error
    this.onState()
  }

  start(): Promise<void> {
    if (this.state === 'ready') return Promise.resolve()
    if (!this.starting) this.starting = this.doStart().finally(() => (this.starting = null))
    return this.starting
  }

  private async doStart(): Promise<void> {
    const stops = this.stops
    this.set('starting')
    this.port = await freePort()
    if (stops !== this.stops) throw new Error('번역 서버를 켜는 중에 껐습니다')
    this.key = crypto.randomBytes(16).toString('hex')
    fs.mkdirSync(this.cacheDir, { recursive: true })
    // 제목은 짧아서 동시 번역 하나에 512토큰이면 넉넉하다. 슬롯끼리 캐시를 나눠 쓴다(-kvu).
    const args = [
      '-m',
      this.paths.model,
      '-ngl',
      '99',
      '-c',
      String(this.slots * 512),
      '-np',
      String(this.slots),
      '-kvu',
      '-fa',
      'on',
      '--host',
      '127.0.0.1',
      '--port',
      String(this.port),
      '--api-key',
      this.key,
      '--no-webui',
    ]
    const child = spawn(this.paths.exe, args, {
      cwd: path.dirname(this.paths.exe),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CUDA_CACHE_PATH: this.cacheDir },
    })
    this.child = child
    this.log = []
    const keep = (b: Buffer) => {
      for (const line of b.toString('utf8').split(/\r?\n/)) if (line.trim()) this.log.push(line.trim())
      if (this.log.length > 60) this.log.splice(0, this.log.length - 60)
    }
    child.stdout?.on('data', keep)
    child.stderr?.on('data', keep)
    if (child.pid) fs.writeFileSync(this.pidFile, String(child.pid))
    child.once('exit', (code) => {
      if (this.child !== child) return
      this.child = null
      fs.rmSync(this.pidFile, { force: true })
      if (this.state !== 'off') this.set('error', `번역 서버가 멈췄습니다 (코드 ${code ?? '?'}). ${this.lastError()}`.trim())
    })
    child.once('error', (e) => {
      if (this.child !== child) return
      this.child = null
      this.set('error', `번역 서버를 실행하지 못했습니다: ${e.message}`)
    })
    // 모델을 GPU에 올릴 때까지 기다린다 (보통 몇 초, 처음엔 디스크에서 8GB를 읽어 더 걸린다).
    const deadline = Date.now() + 180_000
    while (Date.now() < deadline) {
      if (this.child !== child) throw new Error(this.error || '번역 서버가 시작하지 못했습니다')
      const status = await this.health()
      // 묻는 사이에 껐으면 준비된 것으로 두지 않는다
      if (this.child === child && status === 200) {
        this.set('ready')
        return
      }
      await new Promise((r) => setTimeout(r, 500))
    }
    this.stop()
    this.set('error', '번역 서버가 3분 안에 준비되지 않았습니다')
    throw new Error(this.error)
  }

  private lastError(): string {
    return this.log
      .filter((l) => /error|fail|out of memory/i.test(l))
      .slice(-2)
      .join(' / ')
  }

  private health(): Promise<number> {
    return new Promise((resolve) => {
      const req = http.get({ host: '127.0.0.1', port: this.port, path: '/health', timeout: 2000, agent: this.agent }, (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      })
      req.on('error', () => resolve(0))
      req.on('timeout', () => {
        req.destroy()
        resolve(0)
      })
    })
  }

  stop(): void {
    this.stops++
    const child = this.child
    this.child = null
    if (child) {
      try {
        child.kill()
      } catch {
        // 이미 끝남
      }
    }
    fs.rmSync(this.pidFile, { force: true })
    if (this.state !== 'off') this.set('off')
  }

  /** 한 번 묻고 답을 받는다. */
  complete(content: string, maxTokens: number, seed?: number): Promise<Completion> {
    const body = JSON.stringify({
      messages: [{ role: 'user', content }],
      temperature: 0.7,
      top_p: 0.6,
      top_k: 20,
      min_p: 0,
      repeat_penalty: 1.05,
      max_tokens: maxTokens,
      ...(seed !== undefined ? { seed } : {}),
    })
    return new Promise((resolve, reject) => {
      if (this.state !== 'ready') return reject(new Error('번역 서버가 준비되지 않았습니다'))
      const req = http.request(
        {
          host: '127.0.0.1',
          port: this.port,
          path: '/v1/chat/completions',
          method: 'POST',
          agent: this.agent,
          timeout: 120_000,
          headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Authorization: `Bearer ${this.key}` },
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8')
            if (res.statusCode !== 200) return reject(new Error(`번역 서버 응답 ${res.statusCode}: ${text.slice(0, 200)}`))
            try {
              const j = JSON.parse(text) as { choices: { message: { content: string }; finish_reason: string }[] }
              resolve({ text: j.choices[0]?.message?.content ?? '', cut: j.choices[0]?.finish_reason === 'length' })
            } catch (e) {
              reject(e)
            }
          })
          res.on('error', reject)
        },
      )
      req.on('timeout', () => req.destroy(new Error('번역 서버가 응답하지 않습니다')))
      req.on('error', reject)
      req.end(body)
    })
  }
}
