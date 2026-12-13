// WorkerClient: 진짜 worker_threads Worker(eval)로 워커가 스스로 죽거나 terminate로 꺼졌을 때를 본다.
// 기다리던 요청은 거절되고, 끝난 뒤에 온 요청도 (답이 영원히 오지 않지 않고) 바로 거절된다.
import { Worker } from 'node:worker_threads'
import { afterEach, describe, expect, it } from 'vitest'
import { RestartLimit, WorkerClient, type WorkerExit } from '../../src/main/workerClient'

/** echo: 받은 값을 돌려준다 / hang: 답하지 않는다 / exit: process.exit(코드) / throw: 잡히지 않는 예외 */
const SOURCE = `
const { parentPort } = require('node:worker_threads')
parentPort.on('message', (m) => {
  if (m.method === 'echo') parentPort.postMessage({ id: m.id, value: m.args[0] })
  else if (m.method === 'exit') process.exit(m.args[0])
  else if (m.method === 'throw') setImmediate(() => { throw new Error(m.args[0]) })
})
`

const clients: WorkerClient[] = []
function start(): { client: WorkerClient; exits: WorkerExit[] } {
  const client = new WorkerClient(new Worker(SOURCE, { eval: true }))
  const exits: WorkerExit[] = []
  client.onExit = (e) => exits.push(e)
  clients.push(client)
  return { client, exits }
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.terminate().catch(() => 0)))
})

/** p가 끝났는지 ms 안에 본다. 오지 않는 답을 기다려 테스트가 멈추지 않게 한다. */
async function settle(p: Promise<unknown>, ms = 1000): Promise<{ state: 'resolved'; value: unknown } | { state: 'rejected'; error: Error } | { state: 'hung' }> {
  const hung = new Promise<{ state: 'hung' }>((r) => setTimeout(() => r({ state: 'hung' }), ms))
  return Promise.race([
    p.then(
      (value) => ({ state: 'resolved' as const, value }),
      (error: Error) => ({ state: 'rejected' as const, error }),
    ),
    hung,
  ])
}

describe('WorkerClient 워커가 끝났을 때', () => {
  it('살아 있는 동안은 답을 돌려주고 dead는 false다', async () => {
    const { client, exits } = start()
    expect(client.dead).toBe(false)
    expect(await client.call('echo', 7)).toBe(7)
    expect(client.dead).toBe(false)
    expect(exits).toEqual([])
  })

  it('스스로 죽으면 기다리던 요청을 거절하고, onExit를 한 번 부른다 (terminated: false)', async () => {
    const { client, exits } = start()
    const waiting = client.call('hang')
    const dying = client.call('exit', 3)
    expect(await settle(waiting)).toMatchObject({ state: 'rejected', error: { message: expect.stringContaining('(3)') } })
    expect((await settle(dying)).state).toBe('rejected')
    expect(client.dead).toBe(true)
    expect(exits).toHaveLength(1)
    expect(exits[0]).toMatchObject({ terminated: false })
    expect(exits[0].error.message).toContain('(3)')
  })

  it('끝난 뒤에 온 요청은 기다리지 않고 바로 거절한다 (call도 request도)', async () => {
    const { client } = start()
    await settle(client.call('exit', 0))
    expect(client.dead).toBe(true)
    // 고치기 전에는 끝난 워커에 보낸 메시지가 사라져 이 약속이 영원히 끝나지 않았다
    const late = await settle(client.call('echo', 1), 500)
    expect(late).toMatchObject({ state: 'rejected', error: { message: expect.stringContaining('끝났습니다') } })
    const lateRequest = await settle(client.request('echo', 1), 500)
    expect(lateRequest).toMatchObject({ state: 'rejected', error: { message: expect.stringContaining('끝났습니다') } })
  })

  it('잡히지 않은 예외로 죽으면 그 오류가 거절 사유고, error와 exit가 모두 와도 onExit는 한 번이다', async () => {
    const { client, exits } = start()
    const waiting = client.call('hang')
    client.call('throw', 'boom').catch(() => {})
    expect(await settle(waiting)).toMatchObject({ state: 'rejected', error: { message: 'boom' } })
    // 이어서 오는 exit 이벤트까지 기다린다
    await new Promise((r) => setTimeout(r, 100))
    expect(client.dead).toBe(true)
    expect(exits).toHaveLength(1)
    expect(exits[0]).toMatchObject({ terminated: false })
    expect(exits[0].error.message).toBe('boom')
    expect((await settle(client.call('echo', 1), 500)).state).toBe('rejected')
  })

  it('terminate()로 끈 것은 terminated: true로 알리고, 기다리던 요청과 그 뒤의 요청을 거절한다', async () => {
    const { client, exits } = start()
    const waiting = client.call('hang')
    await client.terminate()
    expect((await settle(waiting)).state).toBe('rejected')
    expect(client.dead).toBe(true)
    expect(exits).toHaveLength(1)
    expect(exits[0].terminated).toBe(true)
    expect((await settle(client.call('echo', 1), 500)).state).toBe('rejected')
  })

  it('terminate()를 부른 직후(워커가 실제로 끝나기 전)에 온 요청도 거절한다', async () => {
    const { client } = start()
    const stopping = client.terminate()
    expect((await settle(client.call('echo', 1), 500)).state).toBe('rejected')
    await stopping
  })

  it('이미 스스로 죽은 뒤에 terminate()를 불러도 onExit를 다시 부르지 않고 처음 사유(terminated: false)를 둔다', async () => {
    const { client, exits } = start()
    await settle(client.call('exit', 1))
    await client.terminate()
    expect(exits).toHaveLength(1)
    expect(exits[0].terminated).toBe(false)
  })
})

describe('RestartLimit', () => {
  it('windowMs 안에 max번 띄웠으면 더 띄우지 못하고, 시간이 지나면 다시 띄울 수 있다', () => {
    let t = 1_000_000
    const limit = new RestartLimit(3, 60_000, () => t)
    expect([limit.take(), limit.take()]).toEqual([true, true])
    t += 30_000
    expect(limit.take()).toBe(true)
    expect(limit.take()).toBe(false)
    // 막힌 시도는 기록하지 않는다: 처음 둘이 1분을 벗어나는 순간 둘이 비어 다시 허락된다
    t += 29_999
    expect(limit.take()).toBe(false)
    t += 1
    expect([limit.take(), limit.take(), limit.take()]).toEqual([true, true, false])
  })

  it('기본은 1분에 3번이다', () => {
    const limit = new RestartLimit()
    expect([limit.take(), limit.take(), limit.take(), limit.take()]).toEqual([true, true, true, false])
  })
})
