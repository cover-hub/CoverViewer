// 테스트용 임시 폴더. 시스템 임시 폴더(%TEMP%)가 아니라 프로젝트 안 tests/.tmp에 만들고 끝나면 지운다.
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve('tests/.tmp/unit')
const made: string[] = []

export function tmpDir(prefix: string): string {
  fs.mkdirSync(ROOT, { recursive: true })
  const dir = fs.mkdtempSync(path.join(ROOT, prefix))
  made.push(dir)
  return dir
}

/** 이 테스트 파일이 만든 폴더를 지우고, 비었으면 tests/.tmp도 지운다. */
export function cleanTmp(): void {
  // OneDrive·백신이 방금 만든 파일을 잠깐 잡고 있으면 EBUSY가 나므로 몇 번 다시 시도한다.
  // 하나를 못 지워도 나머지는 지운다 (예전에는 첫 실패에서 멈춰 나머지 폴더가 남았다)
  const failed: string[] = []
  for (const dir of made.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    } catch {
      failed.push(dir)
    }
  }
  for (const dir of [ROOT, path.dirname(ROOT)]) {
    try {
      fs.rmdirSync(dir)
    } catch {
      // 다른 테스트 파일이 아직 쓰는 중이거나 비어 있지 않음
    }
  }
  // 남은 폴더는 숨기지 않고 알린다 (테스트가 실패로 끝난다)
  if (failed.length) throw new Error(`테스트 폴더를 지우지 못했습니다: ${failed.join(', ')}`)
}
