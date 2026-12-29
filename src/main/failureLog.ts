// 같은 일이 연속으로 실패할 때 app.log가 넘치지 않게 하는 제한기. 기록 저장(JsonStore·TitleStore·PlayLog)과 훑기가 쓴다.
// appLog.ts 안이 아니라 따로 두는 까닭: logError를 가져와 부르므로, 시험이 appLog.logError를 가짜로 바꾸면 여기서 남기는 것도 보인다.
import { logError } from './appLog'

/** 연속 실패 중 app.log에 남기는 간격: 첫 번과 이후 이 횟수마다 */
export const FAIL_LOG_EVERY = 10
/** 다른 프로그램이 파일을 놓기를 5초마다 기다리는 예약(평점·휴지통)이 app.log에 남기는 간격 (재시도 횟수, 한 시간쯤). 며칠씩 공유 중인 파일이 다른 기록을 밀어내지 않게 한다 */
export const WAIT_LOG_EVERY = 720

/**
 * 연속 실패의 첫 번과 이후 every번째마다만 logError로 남긴다 (디스크가 가득 찬 채로 오래 두거나 파일이 잠긴 채 다시 시도하는 경우).
 * 성공하면 ok()로 알린다 (다음 실패는 다시 첫 번째로 센다).
 */
export class FailureLog {
  private n = 0

  constructor(private readonly every = FAIL_LOG_EVERY) {}

  /** 이어진 실패 횟수 (지금 것까지) */
  get count(): number {
    return this.n
  }

  /** 실패했다. 남겼으면 true. 두 번째부터는 where 뒤에 "(연속 n번째)"를 붙인다. 절대 예외를 던지지 않는다. */
  fail(where: string, e: unknown): boolean {
    this.n++
    if (this.n !== 1 && this.n % this.every !== 0) return false
    logError(this.n === 1 ? where : `${where} (연속 ${this.n}번째)`, e)
    return true
  }

  /** 성공했다: 횟수를 처음부터 센다 */
  ok(): void {
    this.n = 0
  }
}
