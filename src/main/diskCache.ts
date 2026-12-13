// 표지 이미지 디스크 캐시 (data\covers). 주소의 해시를 파일 이름으로 쓴다. 표지 찾기(covers.ts)가 읽고 쓰고, 설정·앱 IPC가 크기를 세고 줄이고 비운다.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** 표지 이미지 디스크 캐시 */
export class DiskCache {
  constructor(private dir: string) {}

  private file(url: string): string {
    const h = crypto.createHash('sha1').update(url).digest('hex')
    return path.join(this.dir, h.slice(0, 2), h)
  }

  async read(url: string): Promise<Uint8Array | null> {
    const file = this.file(url)
    try {
      const data = await fs.promises.readFile(file)
      // 오래된 것부터 지울 수 있게 읽은 시각을 남긴다 (하루에 한 번만).
      fs.promises
        .stat(file)
        .then((st) => (Date.now() - st.mtimeMs > 86_400_000 ? fs.promises.utimes(file, new Date(), new Date()) : undefined))
        .catch(() => {})
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    } catch {
      return null
    }
  }

  async write(url: string, data: Uint8Array): Promise<void> {
    const file = this.file(url)
    await fs.promises.mkdir(path.dirname(file), { recursive: true })
    const part = `${file}.${process.pid}.part`
    try {
      await fs.promises.writeFile(part, data)
      await fs.promises.rename(part, file)
    } catch {
      await fs.promises.rm(part, { force: true }).catch(() => {})
    }
  }

  async remove(url: string): Promise<void> {
    await fs.promises.rm(this.file(url), { force: true }).catch(() => {})
  }

  private async list(): Promise<{ file: string; size: number; mtime: number }[]> {
    const out: { file: string; size: number; mtime: number }[] = []
    let dirs: string[] = []
    try {
      dirs = await fs.promises.readdir(this.dir)
    } catch {
      return out
    }
    for (const d of dirs) {
      const sub = path.join(this.dir, d)
      let names: string[] = []
      try {
        names = await fs.promises.readdir(sub)
      } catch {
        continue
      }
      for (const n of names) {
        const st = await fs.promises.stat(path.join(sub, n)).catch(() => null)
        if (st?.isFile()) out.push({ file: path.join(sub, n), size: st.size, mtime: st.mtimeMs })
      }
    }
    return out
  }

  async stats(): Promise<{ count: number; bytes: number }> {
    const files = await this.list()
    return { count: files.length, bytes: files.reduce((a, f) => a + f.size, 0) }
  }

  /** 한도를 넘으면 오래 안 본 것부터 한도의 80%까지 지운다. */
  async trim(limitBytes: number): Promise<void> {
    const files = await this.list()
    let total = files.reduce((a, f) => a + f.size, 0)
    if (total <= limitBytes) return
    files.sort((a, b) => a.mtime - b.mtime)
    for (const f of files) {
      if (total <= limitBytes * 0.8) break
      await fs.promises.rm(f.file, { force: true }).catch(() => {})
      total -= f.size
    }
  }

  async clear(): Promise<number> {
    const { bytes } = await this.stats()
    await fs.promises.rm(this.dir, { recursive: true, force: true })
    return bytes
  }
}
