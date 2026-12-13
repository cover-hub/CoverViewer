// IPC 처리기들이 함께 쓰는 작은 도구.
import fs from 'node:fs'

/** 저장 창의 기본 폴더가 없으면 만든다 (없는 폴더를 주면 Windows가 다른 폴더를 연다). */
export function ensureDir(dir: string): string {
  try {
    fs.mkdirSync(dir, { recursive: true })
  } catch {
    // 못 만들면 저장 창이 알아서 고른다
  }
  return dir
}
