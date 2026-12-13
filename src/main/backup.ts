// 손으로 쌓은 기록의 하루·월별·수동 백업. 자동으로 지우지 않고 소유자가 고른 백업만 정리한다.
import fs from 'node:fs'
import path from 'node:path'
import type { BackupInfo } from '@shared/backup'
import { assertBackupPath, backupKind, backupPrefix, backupSourceDir, backupSources } from './backupPaths'
import { BACKUP_FILES, DATA } from './dataFiles'
import { protectedRestoreSources } from './restore'

export { BACKUP_FILES }

function localDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 연결을 따라가지 않고 폴더 안 파일을 센다. 삭제 전 전체 검사에도 쓴다. */
function inspect(dataDir: string, dir: string): { files: number; bytes: number } {
  assertBackupPath(dataDir, dir)
  const st = fs.lstatSync(dir)
  if (st.isFile()) return { files: 1, bytes: st.size }
  if (!st.isDirectory()) throw new Error('일반 파일이 아닌 백업 항목이 있습니다')
  const total = { files: 0, bytes: 0 }
  for (const name of fs.readdirSync(dir)) {
    const child = inspect(dataDir, path.join(dir, name))
    total.files += child.files
    total.bytes += child.bytes
  }
  return total
}

/** 지우는 각 항목도 다시 확인한다. 재귀 rm으로 연결 폴더를 따라가지 않는다. */
function removeTree(dataDir: string, target: string): void {
  assertBackupPath(dataDir, target)
  const st = fs.lstatSync(target)
  if (st.isDirectory()) {
    for (const name of fs.readdirSync(target)) removeTree(dataDir, path.join(target, name))
    assertBackupPath(dataDir, target)
    fs.rmdirSync(target)
  } else if (st.isFile()) fs.unlinkSync(target)
  else throw new Error('일반 파일이 아닌 백업 항목이 있습니다')
}

function createBackup(dataDir: string, from: string): string | null {
  const dir = backupSourceDir(dataDir, from)
  if (fs.existsSync(dir)) return null
  const files = BACKUP_FILES.filter((f) => fs.existsSync(path.join(dataDir, f)))
  if (!files.length) return null
  const tmp = `${dir}.tmp`
  assertBackupPath(dataDir, tmp)
  if (fs.existsSync(tmp)) {
    inspect(dataDir, tmp)
    removeTree(dataDir, tmp)
  }
  try {
    for (const f of files) {
      const source = path.join(dataDir, f)
      // 기록 폴더에 연결이 들어 있어도 다른 곳의 파일을 백업하지 않는다.
      let part = path.resolve(dataDir)
      for (const segment of f.split('/')) {
        part = path.join(part, segment)
        if (fs.lstatSync(part).isSymbolicLink()) throw new Error('연결된 기록은 백업하지 않습니다')
      }
      if (!fs.statSync(source).isFile()) throw new Error('백업할 기록이 일반 파일이 아닙니다')
      const to = path.join(tmp, f)
      assertBackupPath(dataDir, to)
      fs.mkdirSync(path.dirname(to), { recursive: true })
      fs.copyFileSync(source, to, fs.constants.COPYFILE_EXCL)
      const fd = fs.openSync(to, 'r+')
      try {
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      if (fs.statSync(to).size !== fs.statSync(source).size) throw new Error('복사한 백업 크기가 다릅니다')
    }
    renameRetry(tmp, dir)
  } catch (e) {
    // 이번 복사본만 정리한다. 정리에 실패해도 원래 실패를 알리고 기록 원본은 그대로 둔다.
    try {
      if (fs.existsSync(tmp)) {
        inspect(dataDir, tmp)
        removeTree(dataDir, tmp)
      }
    } catch {
      // 연결이 생겼거나 잡힌 임시 폴더는 건드리지 않는다.
    }
    throw e
  }
  return dir
}

/** 하루와 그달의 첫 보관본을 만든다. 이전 백업은 개수·기간에 관계없이 모두 남긴다. */
export function dailyBackup(dataDir: string, now = new Date()): string | null {
  const day = localDay(now)
  const made = createBackup(dataDir, day)
  createBackup(dataDir, `${backupPrefix(DATA.monthlyBackupDir)}/${day.slice(0, 7)}`)
  return made
}

/** 켜 둔 동안에는 호출자가 기록을 먼저 저장한 뒤 부른다. 같은 초에도 예전 보관을 덮어쓰지 않는다. */
export function manualBackup(dataDir: string, now = new Date()): string | null {
  const p = (n: number) => String(n).padStart(2, '0')
  const base = `${backupPrefix(DATA.manualBackupDir)}/${localDay(now)}_${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
  let from = base
  for (let i = 2; fs.existsSync(backupSourceDir(dataDir, from)); i++) from = `${base}-${i}`
  return createBackup(dataDir, from)
}

/** OneDrive·백신이 잠깐 잡고 있으면 조금 쉬며 다시 한다. */
function renameRetry(from: string, to: string, tries = 10): void {
  for (let i = 1; ; i++) {
    try {
      fs.renameSync(from, to)
      return
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (i >= tries || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * i)
    }
  }
}

export function listBackups(dataDir: string): BackupInfo[] {
  const protectedSources = protectedRestoreSources(dataDir)
  return backupSources(dataDir)
    .flatMap((day) => {
      try {
        const total = inspect(dataDir, backupSourceDir(dataDir, day))
        return [{ day, kind: backupKind(day)!, date: path.posix.basename(day).slice(0, 10), ...total, protected: protectedSources === null || protectedSources.includes(day) }]
      } catch {
        // 연결된 항목·읽을 수 없는 백업은 정리 대상으로 내놓지 않는다.
        return []
      }
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.day.localeCompare(a.day))
}

/** 화면에서 확인한 목록만 받는다. 날짜나 절대 경로를 받아 실행 중에 대상을 늘리지 않는다. */
export function deleteBackups(dataDir: string, sources: string[]): { deleted: string[]; failed: { day: string; error: string }[] } {
  if (!sources.length || sources.length > 10000 || sources.some((s) => typeof s !== 'string' || !backupKind(s))) throw new Error('지울 백업을 다시 고르세요')
  const protectedSources = protectedRestoreSources(dataDir)
  if (protectedSources === null) throw new Error('되살리기 예약을 읽지 못해 백업을 지우지 않습니다')
  const targets = [...new Set(sources)].map((day) => {
    if (protectedSources.includes(day)) throw new Error('되살리기에 예약된 백업은 지울 수 없습니다. 예약을 먼저 취소하세요')
    const dir = backupSourceDir(dataDir, day)
    if (!fs.lstatSync(dir).isDirectory()) throw new Error('백업 폴더가 아닙니다')
    inspect(dataDir, dir)
    return { day, dir }
  })
  const deleted: string[] = []
  const failed: { day: string; error: string }[] = []
  for (const { day, dir } of targets) {
    try {
      removeTree(dataDir, dir)
      deleted.push(day)
    } catch (e) {
      failed.push({ day, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return { deleted, failed }
}
