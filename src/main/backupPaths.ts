// 백업·되살리기가 같은 출처를 쓴다. 연결 폴더는 따라가지 않고 데이터 폴더 안에서만 연다.
import fs from 'node:fs'
import path from 'node:path'
import type { BackupInfo } from '@shared/backup'
import { DATA } from './dataFiles'

const DAY = /^\d{4}-\d{2}-\d{2}$/
const MONTH = /^\d{4}-\d{2}$/
const STAMP = /^\d{4}-\d{2}-\d{2}_\d{6}(?:-\d+)?$/
export const backupPrefix = (dir: string) => path.posix.relative(DATA.backupDir, dir)

export function backupKind(from: string): BackupInfo['kind'] | null {
  if (DAY.test(from)) return 'daily'
  const [prefix, name, extra] = from.split('/')
  if (!name || extra !== undefined) return null
  if (prefix === backupPrefix(DATA.monthlyBackupDir) && MONTH.test(name)) return 'monthly'
  if (prefix === backupPrefix(DATA.manualBackupDir) && STAMP.test(name)) return 'manual'
  if (prefix === backupPrefix(DATA.beforeRestoreDir) && STAMP.test(name)) return 'beforeRestore'
  return null
}

/** 이미 있는 모든 구간을 lstat으로 확인한다. 없는 구간은 만들기 전에도 쓸 수 있다. */
export function assertBackupPath(dataDir: string, target: string): void {
  const data = path.resolve(dataDir)
  const root = path.join(data, DATA.backupDir)
  const full = path.resolve(target)
  const rel = path.relative(root, full)
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error('백업 폴더 밖의 경로입니다')
  let current = data
  for (const part of ['', ...path.relative(data, full).split(path.sep)]) {
    current = path.join(current, part)
    try {
      if (fs.lstatSync(current).isSymbolicLink()) throw new Error('연결된 백업 경로는 사용할 수 없습니다')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    }
  }
}

export function backupSourceDir(dataDir: string, from: string): string {
  if (!backupKind(from)) throw new Error('고른 백업을 찾지 못했습니다')
  const dir = path.join(dataDir, DATA.backupDir, from)
  assertBackupPath(dataDir, dir)
  return dir
}

export function backupSources(dataDir: string): string[] {
  const read = (prefix: string) => {
    const dir = path.join(dataDir, DATA.backupDir, prefix)
    try {
      assertBackupPath(dataDir, dir)
      return fs
        .readdirSync(dir)
        .flatMap((n) => {
          const from = prefix ? `${prefix}/${n}` : n
          if (!backupKind(from)) return []
          try {
            return fs.lstatSync(backupSourceDir(dataDir, from)).isDirectory() ? [from] : []
          } catch {
            return []
          }
        })
        .sort()
        .reverse()
    } catch {
      return []
    }
  }
  return ['', backupPrefix(DATA.monthlyBackupDir), backupPrefix(DATA.manualBackupDir), backupPrefix(DATA.beforeRestoreDir)].flatMap(read)
}
