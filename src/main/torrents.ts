import fs from 'node:fs'
import path from 'node:path'
import { findCodes } from '@shared/codes'
import type { TorrentEntry, TorrentSnapshot } from '@shared/torrents'

const MAX_BYTES = 4 * 1024 * 1024
const MAX_DEPTH = 32
const MAX_VALUES = 100_000

/** 이름 외의 값은 만들지 않고 건너뛴다. 깨진 길이·너무 깊은 중첩은 품번 없음으로 본다. */
function infoName(data: Buffer): string | null {
  let pos = 0
  let values = 0
  let name: string | null = null
  const invalid = (): never => {
    throw new Error('잘못된 토렌트 내용')
  }
  const limit = (depth: number): void => {
    if (depth > MAX_DEPTH || ++values > MAX_VALUES) invalid()
  }
  const string = (): Buffer => {
    limit(0)
    const start = pos
    while (pos < data.length && data[pos] >= 48 && data[pos] <= 57 && pos - start < 10) pos++
    if (pos === start || data[pos] !== 58 || (pos - start > 1 && data[start] === 48)) invalid()
    const length = Number(data.toString('ascii', start, pos++))
    if (!Number.isSafeInteger(length) || length > data.length - pos) invalid()
    const value = data.subarray(pos, pos + length)
    pos += length
    return value
  }
  const dictionary = (depth: number, entry: (key: string) => void): void => {
    limit(depth)
    if (data[pos++] !== 100) invalid()
    while (pos < data.length && data[pos] !== 101) entry(string().toString('utf8'))
    if (data[pos++] !== 101) invalid()
  }
  const skip = (depth: number): void => {
    limit(depth)
    const kind = data[pos]
    if (kind === 100) dictionary(depth, () => skip(depth + 1))
    else if (kind === 108) {
      pos++
      while (pos < data.length && data[pos] !== 101) skip(depth + 1)
      if (data[pos++] !== 101) invalid()
    } else if (kind === 105) {
      const start = ++pos
      while (pos < data.length && data[pos] !== 101 && pos - start < 40) pos++
      if (data[pos++] !== 101 || !/^(?:0|-?[1-9]\d*)$/.test(data.toString('ascii', start, pos - 1))) invalid()
    } else string()
  }
  try {
    let hasInfo = false
    dictionary(0, (key) => {
      if (key !== 'info') {
        skip(1)
        return
      }
      if (hasInfo) invalid()
      hasInfo = true
      dictionary(1, (infoKey) => {
        if (infoKey !== 'name') skip(2)
        else {
          if (name !== null) invalid()
          name = string().toString('utf8')
        }
      })
    })
    return pos === data.length ? name : null
  } catch {
    return null
  }
}

async function fallbackCodes(file: string, size: number): Promise<string[]> {
  if (size > MAX_BYTES) return []
  const handle = await fs.promises.open(file, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > MAX_BYTES) return []
    // 읽는 동안 파일이 커져도 한도를 넘겨 읽지 않는다.
    const data = Buffer.alloc(Math.min(stat.size + 1, MAX_BYTES + 1))
    let length = 0
    while (length < data.length) {
      const { bytesRead } = await handle.read(data, length, data.length - length, null)
      if (!bytesRead) break
      length += bytesRead
    }
    return length === data.length ? [] : findCodes(infoName(data.subarray(0, length)))
  } finally {
    await handle.close()
  }
}

/** 고른 폴더 바로 아래의 .torrent만 읽는다. 실패하면 지난 캐시를 그대로 둘 수 있게 예외를 돌린다. */
export async function scanTorrents(folder: string): Promise<TorrentSnapshot> {
  const root = await fs.promises.lstat(folder)
  if (!root.isDirectory() || root.isSymbolicLink()) throw new Error('토렌트 폴더를 읽을 수 없습니다.')
  const list = await fs.promises.readdir(folder, { withFileTypes: true })
  const entries = new Map<string, TorrentEntry>()
  let files = 0
  let unmatched = 0
  for (const item of list) {
    if (!item.isFile() || !/\.torrent$/i.test(item.name)) continue
    const file = path.join(folder, item.name)
    const stat = await fs.promises.lstat(file)
    if (!stat.isFile() || stat.isSymbolicLink()) continue
    files++
    let codes = findCodes(item.name)
    if (!codes.length) codes = await fallbackCodes(file, stat.size)
    if (!codes.length) unmatched++
    for (const code of codes) {
      const prev = entries.get(code)
      if (prev) {
        prev.at = Math.min(prev.at, stat.mtimeMs)
        prev.files++
      } else entries.set(code, { code, at: stat.mtimeMs, files: 1 })
    }
  }
  return { scannedAt: Date.now(), files, unmatched, entries: [...entries.values()].sort((a, b) => a.code.localeCompare(b.code)) }
}
