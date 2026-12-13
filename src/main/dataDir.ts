import fs from 'node:fs'
import path from 'node:path'

// 모든 데이터(설정·보관함·작품 데이터·표지 캐시·Chromium 캐시)를 CoverViewer 폴더 안에 둔다.
// 다른 폴더(%APPDATA% 등)에는 기록을 남기지 않는다.

/**
 * 데이터 폴더.
 *  - 빌드 결과(CoverViewer\dist\win-unpacked\CoverViewer.exe)에서 실행: CoverViewer\data
 *    (다시 빌드하면 win-unpacked가 새로 만들어지므로 그 바깥에 둔다)
 *  - 실행 파일을 다른 곳으로 옮겼으면: 실행 파일 옆 data
 *  - 개발 모드: 프로젝트의 data-dev
 */
export function dataDirFor(exePath: string, packaged: boolean, appPath: string): string {
  if (!packaged) return path.join(appPath, 'data-dev')
  const exeDir = path.dirname(exePath)
  const parent = path.dirname(exeDir)
  if (path.basename(exeDir).toLowerCase() === 'win-unpacked' && path.basename(parent).toLowerCase() === 'dist') {
    return path.join(path.dirname(parent), 'data')
  }
  return path.join(exeDir, 'data')
}

/**
 * 예전 버전(0.1.0 처음 판)이 %APPDATA%\CoverViewer에 만든 데이터가 있으면 옮기고 그 폴더를 지운다.
 * 같은 드라이브면 이름만 바꾸므로 1GB가 넘어도 바로 끝난다. 옮겼으면 true.
 */
export function moveOldData(oldDir: string, dataDir: string): boolean {
  if (!fs.existsSync(oldDir) || path.resolve(oldDir) === path.resolve(dataDir)) return false
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(path.dirname(dataDir), { recursive: true })
    try {
      fs.renameSync(oldDir, dataDir)
      return true
    } catch {
      // 다른 드라이브면 복사한다.
    }
  }
  fs.cpSync(oldDir, dataDir, { recursive: true, force: false, errorOnExist: false })
  fs.rmSync(oldDir, { recursive: true, force: true })
  return true
}
