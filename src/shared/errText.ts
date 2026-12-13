// 잡은 오류를 보일 글로: Error면 그 메시지, 아니면 글자로 바꾼 값.
export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
