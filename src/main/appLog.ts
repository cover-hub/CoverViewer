// 앱 오류 기록 (data\logs\app.log). 배포판에서는 console.error가 보이지 않으므로 시작 실패·처리하지 못한 오류를 여기에 남긴다.
// 기록하다 실패해도 예외를 던지지 않는다 (오류를 처리하는 곳에서 부르므로).
// 기록 파일에 한 줄 덧붙이며 크기 상한을 지키는 도구(appendLog)는 videos.log(videos/service.ts, 상한 VIDEOS_LOG_MAX)와 update.log·search.log(app.log와 같은 LOG_MAX)도 같이 쓴다.
import fs from 'node:fs'
import path from 'node:path'
import { DATA } from './dataFiles'

/**
 * app.log·update.log의 상한 (100MB, 소유자가 2026-10-12에 정했다. 예전에는 1MB였다).
 * 이보다 커지면 .1로 한 번 돌린다 (예전 .1은 지운다). appendLog에 상한을 주지 않으면 이 값이다.
 */
export const LOG_MAX = 100 * 1024 * 1024

/**
 * videos.log의 상한 (500MB). 소유자가 2026-10-12에 정했다: 원본을 지운 기록 같은 감사 기록이 돌리기로 사라지지 않게 한다.
 * 한 줄이 100바이트쯤이라 사실상 돌리지 않고 계속 이어 쓴다. 넘으면 그때 .1로 한 번 돌리는 것은 같다.
 */
export const VIDEOS_LOG_MAX = 500 * 1024 * 1024

let logFile: string | null = null

/** 기록할 데이터 폴더를 정한다. 정하기 전에는 console.error로만 남긴다. */
export function setAppLogDir(dataDir: string | null): void {
  logFile = dataDir ? path.join(dataDir, DATA.appLog) : null
}

/** app.log 경로 (정하지 않았으면 null) */
export function appLogFile(): string | null {
  return logFile
}

/** 오류를 시각과 함께 한 줄(스택은 들여 쓴 다음 줄들)로 남긴다. 절대 예외를 던지지 않는다. */
export function logError(where: string, e: unknown): void {
  let text: string
  try {
    text = e instanceof Error ? (e.stack ?? `${e.name}: ${e.message}`) : String(e)
  } catch {
    text = '(오류를 글로 바꾸지 못함)'
  }
  try {
    console.error(`[${where}]`, e)
  } catch {
    // 콘솔이 없음
  }
  if (logFile) appendLog(logFile, `${new Date().toISOString()} [${where}] ${text.replace(/\r?\n/g, '\n    ')}`)
}

/**
 * 기록 파일 끝에 한 줄(줄바꿈은 알아서 붙인다)을 덧붙인다. 파일이 max보다 크면 먼저 file.1로 한 번 돌리고(예전 .1은 지운다) 새 파일에 이어 쓴다.
 * 돌리지 못하면(다른 프로그램이 파일을 열어 둠) 그냥 이어 쓴다. 절대 예외를 던지지 않는다. 덧붙였으면 true.
 */
export function appendLog(file: string, line: string, max = LOG_MAX): boolean {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    try {
      if (fs.statSync(file).size > max) {
        fs.rmSync(`${file}.1`, { force: true })
        fs.renameSync(file, `${file}.1`)
      }
    } catch {
      // 아직 없거나 돌리지 못함: 그냥 이어 쓴다
    }
    fs.appendFileSync(file, `${line}\n`)
    return true
  } catch {
    // 기록도 못 하면 어쩔 수 없다
    return false
  }
}
