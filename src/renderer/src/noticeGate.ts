// 켤 때 알림(main이 모아 둔 읽지 못한 기록·되찾은 파일 등)을 언제 가져갈지의 순수 판단.
// window.api를 읽지 않아 node 테스트가 가져올 수 있다 (AppNotices·MoveNotices가 쓴다).

/**
 * 지금 알림을 가져갈지. 잠금이 풀렸고 아직 가져가지 않았을 때만이다.
 * PIN을 켜 두면 시작할 때 잠금 화면(z-index 200, 불투명)이 화면을 덮으므로, 그때 가져가 toast(z-index 100)를 띄우면 소유자가 보기 전에 사라진다.
 * 가져가기는 main에서 한 번뿐이라(둘째 호출은 빈 목록) 가져가겠다고 정한 순간 표시해 둔다 (개발 모드의 StrictMode는 효과를 두 번 돌린다).
 */
export function shouldTakeNotices(locked: boolean, taken: boolean): boolean {
  return !locked && !taken
}
