// qBittorrent 설정 읽기 (읽기만 한다): 받는 중 폴더는 훑지 않고, 저장 폴더의 파일은 이름을 바꾸기 전에 경고한다.
import fs from 'node:fs'
import path from 'node:path'
import type { QbitInfo } from '@shared/videoTypes'

export interface QbitPaths {
  /** 다 받은 파일을 두는 폴더 (공유 중일 수 있다) */
  save: string | null
  /** 분류별 저장 폴더 (기본 폴더 밖의 공유 파일도 보호한다) */
  categories?: string[]
  /** 받는 중인 파일을 두는 폴더 (켜져 있을 때만) */
  temp: string | null
}

/** Qt 설정 파일의 값: 역슬래시가 두 번씩 들어 있다 */
function iniValue(text: string, key: string): string | null {
  const line = text.split(/\r?\n/).find((l) => l.startsWith(`${key}=`))
  if (!line) return null
  const v = line
    .slice(key.length + 1)
    .trim()
    .replace(/^"|"$/g, '')
    .replace(/\\\\/g, '\\')
  return v ? path.normalize(v) : null
}

export function parseQbitIni(text: string): QbitPaths {
  const save = iniValue(text, 'Session\\DefaultSavePath')
  const tempOn = iniValue(text, 'Session\\TempPathEnabled') === 'true'
  return { save, temp: tempOn ? iniValue(text, 'Session\\TempPath') : null }
}

/** categories.json의 save_path. 상대 경로는 기본 폴더 아래, 빈 값은 상위 분류 아래다. */
export function parseQbitCategories(text: string, save: string | null, p: typeof path = path): string[] {
  const value: unknown = JSON.parse(text)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('분류 설정이 객체가 아닙니다')
  const entries = new Map<string, string>()
  for (const [name, options] of Object.entries(value)) {
    if (!name || !options || typeof options !== 'object' || Array.isArray(options)) throw new Error('분류 설정 모양이 다릅니다')
    const dir = (options as Record<string, unknown>).save_path
    if (dir !== undefined && typeof dir !== 'string') throw new Error('분류 저장 폴더가 글자가 아닙니다')
    entries.set(name, typeof dir === 'string' ? dir : '')
  }
  const resolved = new Map<string, string | null>()
  const resolve = (name: string): string | null => {
    if (!name) return save
    if (resolved.has(name)) return resolved.get(name)!
    const dir = entries.get(name) ?? ''
    let result: string | null
    if (dir) result = p.isAbsolute(dir) ? p.normalize(dir) : save ? p.resolve(save, dir) : null
    else {
      const split = name.lastIndexOf('/')
      const parent = resolve(split < 0 ? '' : name.slice(0, split))
      // Qt가 Windows 파일명으로 쓸 수 없는 글자를 바꾸는 분류는 상위 폴더 전체를 보호한다.
      const leaf = name.slice(split + 1)
      result = parent ? (/[<>:"\\|?*]/.test(leaf) ? parent : p.join(parent, leaf)) : null
    }
    resolved.set(name, result)
    return result
  }
  return [
    ...new Map(
      [...entries.keys()]
        .map(resolve)
        .filter((x): x is string => !!x)
        .map((x) => [x.toLowerCase(), x]),
    ).values(),
  ]
}

/** 기본·분류 저장 폴더를 같은 보호 판단에 쓴다. 목록 순서·중복·대소문자에 영향받지 않는다. */
export function qbitSavePaths(qbit: QbitPaths, p: typeof path = path): string[] {
  return [...new Set([qbit.save, ...(qbit.categories ?? [])].filter((x): x is string => !!x).map((x) => p.resolve(x).toLowerCase()))].sort()
}

export function saveChecker(qbit: QbitPaths, p: typeof path = path): (file: string) => boolean {
  const checks = qbitSavePaths(qbit, p).map((dir) => insideChecker(dir, p))
  return (file) => checks.some((check) => check(file))
}

/** 설정을 읽고 결과를 그대로 알린다 (설정 화면이 "읽음 / 못 읽음 (이유)"를 보인다). 읽기만 하고 절대 쓰지 않는다. */
export function readQbitInfo(appData = process.env.APPDATA, read: (file: string) => string = (f) => fs.readFileSync(f, 'utf8')): QbitInfo {
  if (!appData) return { state: 'noappdata', file: null, save: null, temp: null, error: null }
  const file = path.join(appData, 'qBittorrent', 'qBittorrent.ini')
  try {
    const p = parseQbitIni(read(file))
    let categories: string[] = []
    let categoryError: string | null = null
    try {
      categories = parseQbitCategories(read(path.join(appData, 'qBittorrent', 'categories.json')), p.save)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') categoryError = e instanceof Error ? e.message : String(e)
    }
    return { state: p.save || categories.length ? 'read' : 'nosave', file, ...p, categories, categoryError, error: null }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    return { state: code === 'ENOENT' ? 'missing' : 'error', file, save: null, temp: null, error: code === 'ENOENT' ? null : e instanceof Error ? e.message : String(e) }
  }
}

export function readQbitPaths(appData = process.env.APPDATA): QbitPaths {
  const { save, temp, categories } = readQbitInfo(appData)
  return { save, temp, categories }
}

/**
 * dir 안에 있는지 보는 함수를 만든다 (대소문자 무시). dir은 여기서 한 번만 resolve하고, 파일마다 file만 resolve한다.
 * 파일이 많은 곳(listing)에서 쓴다. p는 경로 모듈이다 (시험에서 path.win32를 넣어 리눅스에서도 Windows 규칙으로 본다. 기본은 이 시스템의 path).
 */
export function insideChecker(dir: string | null, p: typeof path = path): (file: string) => boolean {
  if (!dir) return () => false
  const root = p.resolve(dir).toLowerCase()
  // \\로 시작하는 경로(UNC 등)는 relative가 앞의 \\를 떼고 견주므로 글자 앞부분만으로 가르지 않고 아래에서 relative로 정한다
  const plain = root.charCodeAt(0) !== 92
  return (file) => {
    const f = p.resolve(file).toLowerCase()
    // 폴더 이름으로 시작하지 않으면 안일 수 없다 (relative는 '..'로 시작하거나 다른 드라이브의 절대 경로를 돌려준다). 대부분의 파일은 여기서 끝난다
    if (plain && f.charCodeAt(0) !== 92 && !f.startsWith(root)) return false
    const rel = p.relative(root, f)
    return !!rel && !rel.startsWith('..') && !p.isAbsolute(rel)
  }
}

/** file이 dir 안에 있는지 (대소문자 무시). 파일이 많으면 insideChecker로 폴더를 한 번만 처리한다 */
export function isInside(file: string, dir: string | null, p: typeof path = path): boolean {
  return insideChecker(dir, p)(file)
}
