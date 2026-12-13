// 표지 디스크 캐시: 주소 해시로 저장·읽기, 하루 지난 것은 읽을 때 시각을 새로, 한도를 넘으면 오래 안 본 것부터 80%까지 지우기.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { DiskCache } from '../../src/main/covers'
import { cleanTmp, tmpDir } from './tmp'

const fileOf = (dir: string, url: string) => {
  const h = crypto.createHash('sha1').update(url).digest('hex')
  return path.join(dir, h.slice(0, 2), h)
}
const bytes = (n: number, fill = 1) => new Uint8Array(n).fill(fill)
const DAY = 86_400_000

afterAll(() => cleanTmp())

describe('표지 디스크 캐시', () => {
  it('주소의 sha1 앞 두 글자 폴더에 저장하고 읽는다 (없으면 null, 지우면 다시 null)', async () => {
    const dir = path.join(tmpDir('cache-'), 'covers')
    const cache = new DiskCache(dir)
    expect(await cache.read('https://a/1.jpg')).toBeNull()
    await cache.write('https://a/1.jpg', bytes(10, 7))
    expect(fs.readFileSync(fileOf(dir, 'https://a/1.jpg'))).toEqual(Buffer.from(bytes(10, 7)))
    const back = await cache.read('https://a/1.jpg')
    expect(back).toBeInstanceOf(Uint8Array)
    expect([...back!]).toEqual([...bytes(10, 7)])
    // 임시 파일은 남지 않는다
    expect(fs.readdirSync(path.dirname(fileOf(dir, 'https://a/1.jpg')))).toHaveLength(1)
    await cache.remove('https://a/1.jpg')
    expect(await cache.read('https://a/1.jpg')).toBeNull()
    // 없는 것을 지워도 괜찮다
    await cache.remove('https://a/none.jpg')
  })

  it('하루 넘게 안 읽은 파일은 읽을 때 수정 시각을 지금으로 바꾼다 (하루 안이면 그대로)', async () => {
    const dir = tmpDir('cache-touch-')
    const cache = new DiskCache(dir)
    await cache.write('old', bytes(3))
    await cache.write('new', bytes(3))
    const old = new Date(Date.now() - 3 * DAY)
    const recent = new Date(Date.now() - 3600_000)
    fs.utimesSync(fileOf(dir, 'old'), old, old)
    fs.utimesSync(fileOf(dir, 'new'), recent, recent)
    await cache.read('old')
    await cache.read('new')
    // 시각 바꾸기는 기다리지 않고 뒤에서 한다
    await expect.poll(() => fs.statSync(fileOf(dir, 'old')).mtimeMs).toBeGreaterThan(Date.now() - DAY)
    expect(Math.abs(fs.statSync(fileOf(dir, 'new')).mtimeMs - recent.getTime())).toBeLessThan(1000)
  })

  it('개수·크기를 세고, 한도를 넘으면 오래 안 본 것부터 한도의 80%까지 지우고, 비우면 지운 크기를 돌려준다', async () => {
    const dir = path.join(tmpDir('cache-trim-'), 'covers')
    const cache = new DiskCache(dir)
    expect(await cache.stats()).toEqual({ count: 0, bytes: 0 })
    for (let i = 0; i < 5; i++) {
      await cache.write(`u${i}`, bytes(100))
      const t = new Date(Date.now() - (10 - i) * DAY)
      fs.utimesSync(fileOf(dir, `u${i}`), t, t)
    }
    // 캐시 파일이 아닌 폴더 안의 하위 폴더는 세지 않는다
    fs.mkdirSync(path.join(dir, 'zz', 'sub'), { recursive: true })
    expect(await cache.stats()).toEqual({ count: 5, bytes: 500 })
    await cache.trim(500)
    expect(await cache.stats()).toEqual({ count: 5, bytes: 500 })
    // 450 한도: 80%(360) 이하가 될 때까지 가장 오래된 u0, u1을 지운다
    await cache.trim(450)
    expect(await cache.stats()).toEqual({ count: 3, bytes: 300 })
    expect(await cache.read('u0')).toBeNull()
    expect(await cache.read('u1')).toBeNull()
    expect(await cache.read('u2')).not.toBeNull()
    expect(await cache.clear()).toBe(300)
    expect(fs.existsSync(dir)).toBe(false)
    expect(await cache.stats()).toEqual({ count: 0, bytes: 0 })
  })

  it('쓰다 실패하면 임시 파일을 지우고 넘어간다', async () => {
    const dir = tmpDir('cache-fail-')
    const cache = new DiskCache(dir)
    // 같은 이름의 폴더가 있으면 이름 바꾸기가 실패한다
    fs.mkdirSync(path.join(fileOf(dir, 'x'), 'block'), { recursive: true })
    await cache.write('x', bytes(5))
    expect(fs.readdirSync(path.dirname(fileOf(dir, 'x')))).toEqual([path.basename(fileOf(dir, 'x'))])
  })
})
