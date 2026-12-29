// 번역 서버 감싸개(LlamaServer)의 켜기·끄기. 실제 llama-server 대신 --port에서 듣는 가짜 프로세스를 쓴다 (그래픽 카드·모델 없이).
import { EventEmitter } from 'node:events'
import http from 'node:http'
import path from 'node:path'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { cleanTmp, tmpDir } from './tmp'

const fake = vi.hoisted(() => ({ spawned: [] as { killed: boolean }[], loaded: true }))

vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawn: (_exe: string, args: string[]) => {
    const child = Object.assign(new EventEmitter(), { pid: 0, killed: false, stdout: new EventEmitter(), stderr: new EventEmitter() })
    const server = http.createServer((_req, res) => res.writeHead(fake.loaded ? 200 : 503).end())
    server.listen(Number(args[args.indexOf('--port') + 1]), '127.0.0.1')
    fake.spawned.push(child)
    return Object.assign(child, {
      kill: () => {
        child.killed = true
        server.closeAllConnections()
        server.close()
      },
    })
  },
}))
const { LlamaServer } = await import('../../src/main/translate/server')

afterAll(cleanTmp)
beforeEach(() => {
  fake.spawned = []
  fake.loaded = true
})
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const create = () => {
  const dir = tmpDir('llama-')
  return new LlamaServer({ exe: path.join(dir, 'fake.exe'), model: 'fake.gguf', name: 'fake' }, 2, path.join(dir, 'cache'), path.join(dir, 'server.pid'), () => {})
}

it('켜면 준비되고, 끄면 프로세스를 끝낸다', async () => {
  const s = create()
  await s.start()
  expect(s.state).toBe('ready')
  s.stop()
  expect(s.state).toBe('off')
  expect(fake.spawned.map((c) => c.killed)).toEqual([true])
})

it('포트를 찾는 사이에 끄면 프로세스를 띄우지 않는다 (남아서 그래픽 메모리를 쥐지 않게)', async () => {
  const s = create()
  const started = s.start()
  s.stop()
  await expect(started).rejects.toThrow('켜는 중에 껐습니다')
  expect(fake.spawned).toHaveLength(0)
  expect(s.state).toBe('off')
})

it('모델을 읽는 중에 끄면 시작은 실패로 끝나고 꺼진 채로 남는다', async () => {
  fake.loaded = false
  const s = create()
  const started = s.start()
  started.catch(() => {})
  while (!fake.spawned.length) await wait(10)
  s.stop()
  fake.loaded = true
  await expect(started).rejects.toThrow()
  expect(s.state).toBe('off')
  expect(fake.spawned.map((c) => c.killed)).toEqual([true])
})
