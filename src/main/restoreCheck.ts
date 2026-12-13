// 백업을 별도 사본으로 읽어 복사·해석·기록 모양을 점검한다. 앱 기록이나 복구 서비스를 열지 않는다.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createInterface } from 'node:readline'
import type { RestoreCheck } from '@shared/backup'
import { BACKUP_FILES, DATA } from './dataFiles'
import { assertBackupPath, backupSourceDir } from './backupPaths'
import { pendingWorkReason } from './restore'

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const ARRAY_FILES: readonly string[] = [DATA.history, DATA.searches, DATA.savedSearches, DATA.searchAlerts, DATA.workLists, DATA.terms, DATA.operations, DATA.subtitleHistory]

async function digest(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

/** 재생 로그는 오래 쌓일 수 있어 파일 전체를 메모리에 올리거나 줄 배열을 만들지 않는다. */
async function checkCopyShape(file: string, copy: string): Promise<void> {
  if (file !== DATA.plays) return checkRecordShape(file, await fs.promises.readFile(copy, 'utf8'))
  const input = fs.createReadStream(copy)
  const lines = createInterface({ input, crlfDelay: Infinity })
  let n = 0
  try {
    for await (const line of lines) {
      n++
      try {
        checkRecordShape(file, line)
      } catch (e) {
        throw new Error(`재생 날짜 기록 ${n}줄: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  } finally {
    lines.close()
    input.destroy()
  }
}

/** 예전 기록도 받을 수 있게 최상위 모양과 복구에 필요한 핵심 필드를 확인한다. */
export function checkRecordShape(file: string, text: string): void {
  const parse = (s: string) => JSON.parse(s.replace(/^\uFEFF/, '')) as unknown
  if (file === DATA.plays) {
    for (const [i, line] of text.split(/\r?\n/).entries()) {
      if (line.trim() && !record(parse(line))) throw new Error(`재생 날짜 기록 ${i + 1}줄의 모양이 다릅니다`)
    }
    return
  }
  const value = parse(text)
  if (file === DATA.security) {
    if (value === null) return
    if (!record(value) || typeof value.salt !== 'string' || !/^[a-f\d]{32}$/i.test(value.salt) || typeof value.hash !== 'string' || !/^[a-f\d]{64}$/i.test(value.hash))
      throw new Error('PIN 기록의 해시·소금값 모양이 다릅니다')
  } else if (ARRAY_FILES.includes(file)) {
    if (!Array.isArray(value)) throw new Error('목록 형태의 기록이 아닙니다')
  } else if (file === DATA.tabState && value === null) return
  else if (!record(value)) throw new Error('객체 형태의 기록이 아닙니다')
  if (file === DATA.videos) {
    if (!record(value) || !Array.isArray(value.roots)) throw new Error('내 영상 폴더 목록이 없습니다')
    const why = pendingWorkReason(value)
    if (why) throw new Error(`그 백업에 미완료 파일 작업이 있습니다: ${why}`)
  }
}

/** 파일마다 오류를 모으며 마지막에는 이 실행이 만든 사본 폴더만 지운다. */
export async function checkRestore(dataDir: string, from: string, files: string[], blocked: (withVideos: boolean) => string | null): Promise<RestoreCheck> {
  const source = backupSourceDir(dataDir, from)
  if (!files.length || files.some((f) => !BACKUP_FILES.includes(f))) throw new Error('점검할 백업 파일을 다시 고르세요')
  const pick = [...new Set(files)]
  const root = path.join(dataDir, DATA.backupDir)
  assertBackupPath(dataDir, root)
  const scratch = await fs.promises.mkdtemp(path.join(root, '.check-'))
  const keys = new Map(Object.entries(DATA).map(([key, file]) => [file as string, key]))
  const result: RestoreCheck = { from, at: Date.now(), ok: false, blocked: null, files: [] }
  try {
    for (const file of pick) {
      const row: RestoreCheck['files'][number] = { file, key: keys.get(file) ?? file, bytes: 0, ok: false, error: null }
      result.files.push(row)
      try {
        const original = path.join(source, file)
        const copy = path.join(scratch, file)
        assertBackupPath(dataDir, original)
        assertBackupPath(dataDir, copy)
        if (!(await fs.promises.lstat(original)).isFile()) throw new Error('일반 파일이 아닙니다')
        await fs.promises.mkdir(path.dirname(copy), { recursive: true })
        await fs.promises.copyFile(original, copy, fs.constants.COPYFILE_EXCL)
        const [before, after] = await Promise.all([digest(original), digest(copy)])
        if (before !== after) throw new Error('백업과 점검 사본의 내용이 다릅니다')
        row.bytes = (await fs.promises.stat(copy)).size
        await checkCopyShape(file, copy)
        row.ok = true
      } catch (e) {
        row.error = e instanceof Error ? e.message : String(e)
      }
    }
    result.blocked = blocked(pick.includes(DATA.videos))
    result.ok = !result.blocked && result.files.every((f) => f.ok)
    return result
  } finally {
    assertBackupPath(dataDir, scratch)
    await fs.promises.rm(scratch, { recursive: true, force: true })
  }
}
