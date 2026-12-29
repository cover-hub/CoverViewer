// 제목 번역 작업: 가짜 번역 서버로 "다시 번역"·"직접 고치기"·"지금 끄기"·"지금 켜기"를 확인한다 (그래픽 카드·모델 없이).
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { Settings, TitleKo } from '@shared/types'
import { titleHash } from '@shared/titleKo'
import type { UserTerm } from '@shared/userTerms'
import type { TitleSource } from '../../src/main/catalog/query/titles'
import { DATA } from '../../src/main/dataFiles'
import { defaultSettings } from '../../src/main/settings'
import { HOLD_MESSAGE, TranslateService, type ModelServer } from '../../src/main/translate/service'
import { TitleStore } from '../../src/main/translate/store'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)

const TITLES: Record<string, string> = {
  'AAA-001': '人妻の秘密',
  'AAA-002': '人妻の秘密',
  'AAA-003': '夏の思い出',
  // 팔로우한 배우의 작품
  'FOL-001': '彼女の休日',
  'FOL-002': '彼女の旅行',
  'FOL-003': '彼女の冬',
}

interface FakeOptions {
  noTools?: boolean
  failStart?: boolean
  /** 켜는 데 걸리는 시간. 그사이 끄면 실제 서버처럼 조금 뒤 시작 실패로 끝난다 */
  loadMs?: number
  /** 가짜 서버의 동시 번역 수 (기본 2) */
  slots?: number
  searchReply?: { text: string; cut: boolean }
  /** 결과에 한글이 없음 */
  fail?: boolean
  /** 끌 때까지 답하지 않음 (끄면 진행 중인 요청이 실패한다) */
  hold?: boolean
  /** 자막 만들기(AutoSubtitle) 작업 중 표시 (on을 바꿔 가며 시험한다) */
  gpuBusy?: { on: boolean }
  /** 내 용어집 */
  userTerms?: UserTerm[]
  /** 원제를 읽을 때마다 (읽은 품번 수, 그때까지 번역 서버에 보낸 수) */
  sourceReads?: { codes: number; calls: number }[]
}

/** 팔로우한 배우의 작품이 아주 많을 때: BIG-0000 … (번호가 작을수록 최신) */
const bigCode = (i: number) => `BIG-${String(i).padStart(4, '0')}`
const bigTitle = (code: string) => (code.startsWith('BIG-') ? `彼女の休日 ${code.slice(4)}` : undefined)

/** 난수(seed)를 주면 다른 번역을 돌려주는 가짜 서버 */
function fakeServer(calls: { seed?: number; content?: string }[], opts: FakeOptions): ModelServer {
  const held: (() => void)[] = []
  return {
    state: 'off',
    error: '',
    slots: opts.slots ?? 2,
    async start() {
      if (opts.failStart) throw new Error('서버 시작 실패')
      if (opts.loadMs) {
        this.state = 'starting'
        await wait(opts.loadMs)
        if (this.state !== 'starting') throw new Error('번역 서버가 시작하지 못했습니다')
      }
      this.state = 'ready'
    },
    stop() {
      this.state = 'off'
      for (const fail of held.splice(0)) fail()
    },
    async complete(content: string, _max: number, seed?: number) {
      calls.push({ seed, content })
      if (opts.hold) await new Promise<void>((_, reject) => held.push(() => reject(new Error('서버가 꺼졌습니다'))))
      if (content.includes('into Japanese')) return opts.searchReply ?? { text: '同窓会', cut: false }
      if (opts.fail) return { text: 'no hangul here', cut: false }
      const base = content.includes('夏') ? '여름의 추억' : '유부녀의 비밀'
      return { text: seed === undefined ? base : `${base} (새 번역)`, cut: false }
    },
  }
}

function setup(opts: FakeOptions = {}) {
  const dir = tmpDir('translate-')
  const store = new TitleStore(path.join(dir, 'titles.db'), path.join(dir, DATA.manualTitles))
  const settings: Settings = { ...defaultSettings(dir), translateEnabled: true, translateOwned: false }
  const calls: { seed?: number; content?: string }[] = []
  const got: TitleKo[] = []
  const servers: ModelServer[] = []
  const svc = new TranslateService({
    store,
    catalog: {
      isReady: true,
      titleSources: async (codes: string[], all?: boolean) => {
        opts.sourceReads?.push({ codes: codes.length, calls: calls.length })
        const todo: TitleSource[] = []
        const doneList: TitleKo[] = []
        for (const code of codes) {
          const title = TITLES[code] ?? bigTitle(code)
          if (!title) continue
          const row = store.get(code)
          if (row && !all) doneList.push({ code, ko: row.ko })
          else todo.push({ code, title, names: [] })
        }
        return { todo, done: doneList }
      },
    },
    settings: () => settings,
    userTerms: opts.userTerms ? () => opts.userTerms! : undefined,
    toolsDir: dir,
    cacheDir: dir,
    pidFile: path.join(dir, 'server.pid'),
    emitStatus: () => {},
    emitTitles: (list) => got.push(...list),
    tools: opts.noTools ? undefined : { exe: 'llama-server.exe', model: 'fake.gguf', name: 'fake.gguf' },
    createServer: () => {
      servers.push(fakeServer(calls, opts))
      return servers[servers.length - 1]
    },
    gpuHold: opts.gpuBusy ? () => opts.gpuBusy!.on : undefined,
    holdRecheckMs: 40,
  })
  return { store, svc, calls, got, settings, servers }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('검색어 번역 (가짜 서버)', () => {
  it('일본어 방향으로 한 번만 요청하며 작품 제목·번역 개수에는 넣지 않는다', () =>
    withService({}, async ({ svc, calls, store }) => {
      expect(await svc.searchQuery('동창회')).toBe('同窓会')
      expect(calls).toHaveLength(1)
      expect(calls[0].content).toContain('into Japanese')
      expect(calls[0].content).toContain('\n\n동창회')
      expect(store.count()).toBe(0)
      expect(svc.status()).toMatchObject({ count: 0, pending: 0 })
    }))

  it('설정 끔·도구 없음·수동 끔·자막 작업 중에는 서버를 켜지 않는다', async () => {
    await withService({ noTools: true }, async ({ svc, servers }) => {
      expect(await svc.searchQuery('동창회')).toBeNull()
      expect(servers).toHaveLength(0)
    })
    await withService({ gpuBusy: { on: true } }, async ({ svc, servers }) => {
      expect(await svc.searchQuery('동창회')).toBeNull()
      expect(servers).toHaveLength(0)
    })
    await withService({}, async ({ svc, settings, servers }) => {
      settings.translateEnabled = false
      expect(await svc.searchQuery('동창회')).toBeNull()
      settings.translateEnabled = true
      svc.stopNow()
      expect(await svc.searchQuery('동창회')).toBeNull()
      expect(servers).toHaveLength(0)
      svc.startNow()
      expect(await svc.searchQuery('동창회')).toBe('同窓会')
    })
  })

  it('서버 시작 실패·잘린 답·한글 답은 다시 번역하지 않고 null로 끝낸다', async () => {
    await withService({ failStart: true }, async ({ svc, calls }) => {
      expect(await svc.searchQuery('동창회')).toBeNull()
      expect(calls).toHaveLength(0)
    })
    for (const searchReply of [
      { text: '同窓会', cut: true },
      { text: '동창회', cut: false },
    ])
      await withService({ searchReply }, async ({ svc, calls }) => {
        expect(await svc.searchQuery('동창회')).toBeNull()
        expect(calls).toHaveLength(1)
      })
  })

  it('제목 번역과 동시 작업 한도를 공유하며 끄면 진행 중·기다리는 검색을 모두 끝낸다', () =>
    withService({ hold: true }, async ({ svc, calls }) => {
      await svc.request(['AAA-001', 'AAA-003'], 'viewer')
      await wait(20)
      expect(calls).toHaveLength(2)
      const queued = svc.searchQuery('동창회')
      expect(calls).toHaveLength(2)
      svc.stopNow()
      expect(await queued).toBeNull()
      expect(calls).toHaveLength(2)
      await wait(10)
    }))

  it('진행 중·대기 중에 수동 끔·설정 끔·자막 시작·앱 닫기를 하면 검색은 모두 null로 끝난다', async () => {
    for (const action of ['stop', 'disable', 'hold', 'close'])
      await withService({ hold: true }, async ({ svc, settings, calls }) => {
        const searches = ['동창회', '여행', '온천'].map((text) => svc.searchQuery(text))
        await wait(20)
        expect(calls).toHaveLength(2)
        if (action === 'stop') svc.stopNow()
        else if (action === 'hold') svc.holdForSubtitles(100)
        else if (action === 'close') svc.close()
        else {
          const prev = { ...settings }
          settings.translateEnabled = false
          svc.settingsChanged(prev, settings)
        }
        expect(await Promise.all(searches)).toEqual([null, null, null])
        await wait(10)
      })
  })
})

/** 실패해도 DB를 닫아야 임시 폴더를 지울 수 있다 */
async function withService(opts: FakeOptions, fn: (t: ReturnType<typeof setup>) => Promise<void>): Promise<void> {
  const t = setup(opts)
  try {
    await fn(t)
  } finally {
    t.svc.close()
    t.store.close()
  }
}

describe('제목 번역 작업 (가짜 서버)', () => {
  it('다시 번역은 같은 원제의 예전 결과를 쓰지 않고 새로 번역해 그 제목을 돌려준다', () =>
    withService({}, async ({ store, svc, calls, got }) => {
      await svc.request(['AAA-001'], 'viewer')
      await wait(50)
      expect(store.get('AAA-001')).toMatchObject({ ko: '유부녀의 비밀', how: 1 })
      // 같은 원제는 다시 번역하지 않고 가져다 쓴다
      await svc.request(['AAA-002'], 'visible')
      await wait(50)
      expect(calls).toHaveLength(1)
      expect(store.get('AAA-002')?.ko).toBe('유부녀의 비밀')

      const ko = await svc.retranslate('AAA-002')
      expect(ko).toBe('유부녀의 비밀 (새 번역)')
      expect(calls).toHaveLength(2)
      expect(calls[1].seed).toBeTypeOf('number')
      expect(store.get('AAA-002')).toMatchObject({ ko: '유부녀의 비밀 (새 번역)', how: 1 })
      // 같은 원제의 다른 작품은 그대로
      expect(store.get('AAA-001')?.ko).toBe('유부녀의 비밀')
      // 화면에는 모아서 보낸다
      await wait(300)
      expect(got.at(-1)).toEqual({ code: 'AAA-002', ko: '유부녀의 비밀 (새 번역)' })
    }))

  it('내 용어집: 모델에 보내는 원문에 고정 표보다 먼저 바꿔 넣는다 (내 용어가 같은 원문의 고정 표를 이긴다)', () =>
    withService(
      {
        userTerms: [
          { ja: '人妻', ko: '아내' },
          { ja: '秘密', ko: '비밀' },
        ],
      },
      async ({ svc, calls }) => {
        await svc.request(['AAA-001'], 'viewer')
        await wait(50)
        expect(calls[0].content).toContain('아내の비밀')
        expect(calls[0].content).not.toContain('유부녀')
      },
    ))

  it('직접 고친 제목은 how 4로 남고, 같은 원제를 새로 번역할 때 먼저 쓴다', () =>
    withService({}, async ({ store, svc, calls, got }) => {
      await svc.setManual('AAA-001', '  남편이 모르는   비밀 ')
      expect(store.get('AAA-001')).toMatchObject({ ko: '남편이 모르는 비밀', how: 4, h: titleHash(TITLES['AAA-001']) })
      expect(svc.info('AAA-001')).toEqual({ ko: '남편이 모르는 비밀', how: 4 })
      await wait(300)
      expect(got).toEqual([{ code: 'AAA-001', ko: '남편이 모르는 비밀' }])
      await svc.request(['AAA-002'], 'visible')
      await wait(50)
      expect(calls).toHaveLength(0)
      expect(store.get('AAA-002')?.ko).toBe('남편이 모르는 비밀')
      await expect(svc.setManual('AAA-001', '   ')).rejects.toThrow(/제목을 입력/)
      await expect(svc.setManual('ZZZ-999', '없음')).rejects.toThrow(/작품 데이터에 없는/)
      // 다시 번역하면 고친 제목도 모델 번역으로 바뀐다
      await svc.retranslate('AAA-001')
      expect(store.get('AAA-001')).toMatchObject({ how: 1, ko: '유부녀의 비밀 (새 번역)' })
    }))

  it('직접 고친 제목은 사본(manual-titles.json)에 쓰고, 번역 지우기는 그것만 남긴다 (센 수도)', () =>
    withService({}, async ({ store, svc }) => {
      const manual = () => JSON.parse(fs.readFileSync(path.join(path.dirname(store.file), DATA.manualTitles), 'utf8')) as Record<string, { ko: string; h: number }>
      await svc.request(['AAA-003'], 'viewer')
      await wait(50)
      expect(store.get('AAA-003')?.how).toBe(1)
      await svc.setManual('AAA-001', '직접 쓴 제목')
      // 고치는 즉시 사본에 내려간다 (1초 뒤 쓰기를 기다리지 않는다)
      expect(manual()).toMatchObject({ 'AAA-001': { ko: '직접 쓴 제목', h: titleHash(TITLES['AAA-001']) } })
      expect(Object.keys(manual())).toEqual(['AAA-001'])
      svc.clear()
      expect(store.get('AAA-003')).toBeNull()
      expect(store.get('AAA-001')).toMatchObject({ ko: '직접 쓴 제목', how: 4 })
      expect(svc.status().count).toBe(1)
      expect(Object.keys(manual())).toEqual(['AAA-001'])
      // 다시 번역하면 사본에서도 빠진다
      await svc.retranslate('AAA-001')
      expect(store.get('AAA-001')?.how).toBe(1)
      store.flush()
      expect(manual()).toEqual({})
    }))

  it('다시 번역 결과에 한글이 없으면 있던 제목을 그대로 두고 알린다', () =>
    withService({ fail: true }, async ({ store, svc }) => {
      await svc.setManual('AAA-003', '여름 추억')
      await expect(svc.retranslate('AAA-003')).rejects.toThrow(/다시 번역하지 못했습니다/)
      expect(store.get('AAA-003')).toMatchObject({ ko: '여름 추억', how: 4 })
    }))

  it('번역을 끄면 다시 번역을 하지 않는다', () =>
    withService({}, async ({ svc, settings }) => {
      settings.translateEnabled = false
      await expect(svc.retranslate('AAA-001')).rejects.toThrow(/꺼져 있습니다/)
    }))

  it('지금 끄기: 서버를 끄고 내 영상 미리 번역은 쉰다 (실패로 세지 않고, 화면 요청은 다시 켠다)', () =>
    withService({ hold: true }, async ({ svc, settings, servers, store }) => {
      settings.translateOwned = true
      svc.setOwned(['AAA-001', 'AAA-003'])
      await wait(50)
      expect(servers).toHaveLength(1)
      expect(svc.status()).toMatchObject({ server: 'ready', owned: { total: 2, left: 2, paused: false } })
      svc.stopNow()
      await wait(50)
      const st = svc.status()
      expect(st).toMatchObject({ server: 'off', message: '', owned: { left: 2, paused: true } })
      // 다시 켜지 않는다 (내 영상은 쉬는 중)
      expect(servers).toHaveLength(1)
      // 화면 요청은 서버를 다시 켠다
      await svc.request(['AAA-002'], 'visible')
      await wait(50)
      expect(servers).toHaveLength(2)
      expect(svc.status().server).toBe('ready')
      expect(store.get('AAA-002')).toBeNull()
    }))

  it('켜는 중에 지금 끄기: 고장으로 세지 않아, 다음 화면 요청이 서버를 다시 켜 번역한다', () =>
    withService({ loadMs: 40 }, async ({ svc, servers, store }) => {
      await svc.request(['AAA-001'], 'visible')
      expect(svc.status().server).toBe('starting')
      svc.stopNow()
      await wait(80)
      expect(svc.status()).toMatchObject({ server: 'off', message: '' })
      await svc.request(['AAA-003'], 'visible')
      await wait(100)
      expect(servers).toHaveLength(2)
      expect(store.get('AAA-003')?.ko).toBe('여름의 추억')
    }))

  it('켜는 중에 자막 만들기로 보내기: 쉬었다가 저절로 이어서 번역한다', () =>
    withService({ loadMs: 40 }, async ({ svc, servers, store }) => {
      await svc.request(['AAA-001'], 'visible')
      svc.holdForSubtitles(80)
      await wait(60)
      expect(svc.status()).toMatchObject({ server: 'off', held: true, message: HOLD_MESSAGE })
      await wait(200)
      expect(servers).toHaveLength(2)
      expect(store.get('AAA-001')?.ko).toBe('유부녀의 비밀')
      expect(svc.status()).toMatchObject({ held: false, message: '' })
    }))

  it('켜는 중에 번역을 껐다 바로 켜기: 새 서버로 이어서 한다', () =>
    withService({ loadMs: 40 }, async ({ svc, settings, servers, store }) => {
      await svc.request(['AAA-001'], 'visible')
      const on = { ...settings }
      settings.translateEnabled = false
      svc.settingsChanged(on, { ...settings })
      settings.translateEnabled = true
      svc.settingsChanged({ ...settings, translateEnabled: false }, on)
      await svc.request(['AAA-001'], 'visible')
      await wait(120)
      expect(servers).toHaveLength(2)
      expect(store.get('AAA-001')?.ko).toBe('유부녀의 비밀')
      expect(svc.status().message).toBe('')
    }))

  it('켜는 중에 동시 번역 수를 바꾸면: 새 서버만 남아 번역하고 멈추지 않는다', () =>
    withService({ loadMs: 40 }, async ({ svc, settings, servers, store }) => {
      await svc.request(['AAA-001'], 'visible')
      const before = { ...settings }
      settings.translateSlots = before.translateSlots + 1
      svc.settingsChanged(before, settings)
      await wait(120)
      expect(servers.map((s) => s.state)).toEqual(['off', 'ready'])
      expect(store.get('AAA-001')?.ko).toBe('유부녀의 비밀')
      expect(svc.status()).toMatchObject({ server: 'ready', message: '' })
    }))

  it('번역하는 중에 동시 번역 수를 바꾸면: 끊긴 것을 실패로 세지 않고 새 서버에 모두 다시 맡긴다', () =>
    withService({ hold: true, slots: 6 }, async ({ svc, settings, servers, calls }) => {
      settings.translateOwned = true
      svc.setOwned([0, 1, 2, 3, 4, 5].map(bigCode))
      await wait(50)
      expect(calls).toHaveLength(6)
      const before = { ...settings }
      settings.translateSlots = before.translateSlots + 1
      svc.settingsChanged(before, settings)
      await wait(80)
      expect(servers.map((s) => s.state)).toEqual(['off', 'ready'])
      expect(calls).toHaveLength(12)
      expect(svc.status()).toMatchObject({ message: '', owned: { total: 6, left: 6 } })
    }))

  it('지금 켜기: 할 일이 없어도 서버를 띄우고, 쉬던 내 영상 미리 번역을 이어서 한다', () =>
    withService({ hold: true }, async ({ svc, settings, servers, calls }) => {
      // 할 일이 없으면 서버만 띄운다
      svc.startNow()
      await wait(50)
      expect(servers).toHaveLength(1)
      expect(svc.status()).toMatchObject({ server: 'ready', pending: 0 })
      expect(calls).toHaveLength(0)
      // 끄면 내 영상은 쉬고, 켜면 이어서 한다
      settings.translateOwned = true
      svc.setOwned(['AAA-001', 'AAA-003'])
      await wait(50)
      svc.stopNow()
      await wait(50)
      expect(svc.status()).toMatchObject({ server: 'off', owned: { left: 2, paused: true } })
      const before = calls.length
      svc.startNow()
      await wait(50)
      expect(servers).toHaveLength(2)
      expect(svc.status()).toMatchObject({ server: 'ready', owned: { paused: false } })
      expect(calls.length).toBeGreaterThan(before)
      settings.translateEnabled = false
      expect(() => svc.startNow()).toThrow(/꺼져 있습니다/)
    }))

  it('자막 만드는 중(gpu_busy)이면 서버를 켜지 않고 화면 요청은 기다렸다가, 끝나면 이어서 번역한다', () => {
    const gpu = { on: true }
    return withService({ gpuBusy: gpu }, async ({ svc, servers, store }) => {
      await svc.request(['AAA-001'], 'visible')
      await wait(60)
      expect(servers).toHaveLength(0)
      expect(svc.status()).toMatchObject({ server: 'off', held: true, message: HOLD_MESSAGE, pending: 1 })
      // 직접 켜기도 쉬는 동안은 하지 않는다
      expect(() => svc.startNow()).toThrow(HOLD_MESSAGE)
      expect(servers).toHaveLength(0)
      gpu.on = false
      await wait(150)
      expect(servers).toHaveLength(1)
      expect(store.get('AAA-001')?.ko).toBe('유부녀의 비밀')
      expect(svc.status()).toMatchObject({ held: false, message: '' })
    })
  })

  it('번역하는 중에 자막 만들기가 시작되면 서버를 끄고, 진행 중이던 화면 요청은 다시 넣어 두었다가 이어서 한다', () => {
    const gpu = { on: false }
    return withService({ hold: true, gpuBusy: gpu }, async ({ svc, servers, calls }) => {
      await svc.request(['AAA-001'], 'visible')
      await wait(60)
      expect(servers).toHaveLength(1)
      expect(calls).toHaveLength(1)
      gpu.on = true
      // 서버가 켜져 있는 동안은 가끔 다시 본다
      await wait(150)
      expect(servers[0].state).toBe('off')
      // 실패로 세지 않고 (멈추지 않음) 화면 요청은 남아 있다
      expect(svc.status()).toMatchObject({ server: 'off', held: true, message: HOLD_MESSAGE, pending: 1 })
      gpu.on = false
      await wait(150)
      expect(servers).toHaveLength(2)
      expect(calls).toHaveLength(2)
    })
  })

  it('자막 만들기로 보낸 직후: 서버를 끄고 잠깐 쉬었다가, 내 영상 미리 번역까지 이어서 한다 (지금 끄기와 다름)', () =>
    withService({ hold: true }, async ({ svc, settings, servers }) => {
      settings.translateOwned = true
      svc.setOwned(['AAA-001', 'AAA-003'])
      await wait(60)
      expect(servers).toHaveLength(1)
      svc.holdForSubtitles(100)
      await wait(20)
      expect(servers[0].state).toBe('off')
      expect(svc.status()).toMatchObject({ server: 'off', held: true, owned: { paused: false } })
      await wait(200)
      expect(servers).toHaveLength(2)
      expect(svc.status()).toMatchObject({ server: 'ready', held: false, owned: { paused: false } })
    }))

  it('팔로우한 배우 작품: 화면 요청·내 영상보다 뒤에, 자막 만드는 중이면 쉬고, 상한 없이 모두 (받은 순서대로)', () => {
    const gpu = { on: true }
    return withService({ gpuBusy: gpu }, async ({ svc, settings, servers, calls, store }) => {
      settings.translateOwned = true
      svc.setFollowed(['FOL-003', 'FOL-001', 'FOL-002', 'FOL-001'])
      svc.setOwned(['AAA-003'])
      await svc.request(['AAA-001'], 'visible')
      await wait(60)
      // 자막 만드는 중에는 서버를 켜지 않는다 (checkHold)
      expect(servers).toHaveLength(0)
      expect(svc.status()).toMatchObject({ held: true, followed: { total: 3, left: 3 } })
      gpu.on = false
      await wait(200)
      expect(servers).toHaveLength(1)
      // 화면 요청 → 내 영상 → 팔로우 (main이 준 발매일 최신 순 그대로)
      const order = calls.map((c) => ['秘密', '夏', '休日', '旅行', '冬'].find((w) => c.content?.includes(w)))
      expect(order).toEqual(['秘密', '夏', '冬', '休日', '旅行'])
      expect(store.get('FOL-003')?.ko).toBeTruthy()
      expect(svc.status()).toMatchObject({ followed: { total: 3, left: 0 }, pending: 0 })
    })
  })

  it('팔로우한 배우 작품이 아주 많아도 원제는 300편씩, 차례가 올 때 읽는다', () => {
    const sourceReads: { codes: number; calls: number }[] = []
    return withService({ sourceReads }, async ({ svc, calls, store }) => {
      svc.setFollowed(Array.from({ length: 700 }, (_, i) => bigCode(i)))
      for (let i = 0; i < 150 && !store.get(bigCode(699)); i++) await wait(20)
      expect(store.get(bigCode(699))?.ko).toBeTruthy()
      expect(svc.status().followed).toEqual({ total: 700, left: 0 })
      // 처음 세기는 300·300·100편씩 읽고 품번만 남긴다. 번역할 원제는 다시 300편씩, 앞 몫을 거의 다 번역한 뒤에 읽는다
      expect(sourceReads.map((r) => r.codes)).toEqual([300, 300, 100, 300, 300, 100])
      expect(sourceReads.slice(0, 4).map((r) => r.calls)).toEqual([0, 0, 0, 0])
      expect(sourceReads[4].calls).toBeGreaterThanOrEqual(298)
      expect(sourceReads[5].calls).toBeGreaterThanOrEqual(598)
      // 받은 순서(발매일 최신 순)대로 번역한다
      const big = calls.map((c) => c.content?.match(/休日 (\d+)/)?.[1])
      expect(big).toEqual(Array.from({ length: 700 }, (_, i) => bigCode(i).slice(4)))
    })
  })

  it('팔로우 미리 번역: 설정을 끄면 하지 않고, "지금 끄기"면 내 영상처럼 쉰다', () =>
    withService({ hold: true }, async ({ svc, settings, servers, calls }) => {
      settings.translateFollowed = false
      svc.setFollowed(['FOL-001'])
      await wait(60)
      expect(servers).toHaveLength(0)
      expect(svc.status().followed).toMatchObject({ left: 0 })
      const prev = { ...settings }
      settings.translateFollowed = true
      svc.settingsChanged(prev, settings)
      await wait(60)
      expect(servers).toHaveLength(1)
      expect(calls).toHaveLength(1)
      svc.stopNow()
      await wait(60)
      // 진행 중이던 것은 실패로 세지 않고 다시 넣어 두되, 서버를 다시 켤 때까지 쉰다
      expect(svc.status()).toMatchObject({ server: 'off', message: '', owned: { paused: true }, followed: { left: 1 } })
      expect(servers).toHaveLength(1)
    }))
})
