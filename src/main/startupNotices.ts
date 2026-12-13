// 켤 때 소유자에게 알릴 것을 모아 둔다. app.log에만 남기면 소유자가 모르므로 화면 알림(toast)으로도 보낸다:
// main이 켜는 동안 add로 모아 두고, 화면이 뜨면 app:takeNotices로 한 번 가져가 알림으로 보인다 (내 영상의 videos:takeNotices와 같은 방식).
// 글은 여기서 만든다 (electron을 가져오지 않아 node 테스트가 직접 확인한다). 화면은 받은 글을 그대로 보인다.
import { buildText, type BuildInfo } from '@shared/buildInfo'

/** 알림에 이름을 늘어놓을 파일 수 (나머지는 "외 n개") */
const SHOWN = 4

/** 켤 때 알림 모음. 화면이 take로 한 번 가져가면 비운다 (화면을 다시 읽어도 같은 알림이 또 뜨지 않게) */
export class StartupNotices {
  private list: string[] = []

  /** 알림 하나를 모은다 (null·빈 글은 무시: unreadableNotice처럼 알릴 것이 없을 때 null을 돌려주는 함수를 바로 넘긴다) */
  add(msg: string | null): void {
    if (msg) this.list.push(msg)
  }

  take(): string[] {
    return this.list.splice(0)
  }
}

/**
 * 읽지 못해 기본값으로 시작한 기록 파일(JsonStore의 readFailed)의 알림 글. 없으면 null.
 * 그 파일은 진짜 기록을 덮어쓰지 않도록 이번에 켠 동안 쓰지 않는다 (그래서 이번에 바꾼 내용은 그 파일에 저장되지 않는다).
 */
export function unreadableNotice(files: readonly string[]): string | null {
  const names = [...new Set(files)]
  if (!names.length) return null
  const shown = names.slice(0, SHOWN).join(', ') + (names.length > SHOWN ? ` 외 ${names.length - SHOWN}개` : '')
  return `기록 파일을 읽지 못해 기본값으로 시작했습니다: ${shown}. 이 파일은 덮어쓰지 않으며 이번에 바꾼 내용은 저장되지 않습니다. 앱을 다시 켜 보세요 (계속되면 로그 폴더의 app.log를 확인하세요)`
}

/**
 * npm run dist로 만든 새 판으로 바꾸지 못했다는 알림 글 (dist-next\failed.json이 남아 있을 때). build: 그 새 판의 빌드 정보 (읽지 못했으면 null).
 * 사실대로 쓴다: 교체 스크립트가 robocopy를 3번 시도하고 포기한 것이라 dist\win-unpacked는 옛 판 그대로이거나 일부만 바뀐 상태일 수 있고,
 * failed.json은 켤 때 다시 시도하지 않는다 (stagedUpdate가 보지 않는다). 다시 바꾸는 길은 npm run dist를 다시 하는 것뿐이다. 이유는 update.log에 있다.
 */
export function failedUpdateNotice(build: BuildInfo | null): string {
  const which = build ? ` (빌드 ${buildText(build)})` : ''
  return `새 판으로 바꾸지 못했습니다${which}. 지금 켜진 것은 옛 판이거나 일부만 바뀐 판일 수 있습니다. 앱을 다시 켜도 자동으로 다시 시도하지 않으니 npm run dist를 다시 하세요 (이유는 로그 폴더의 update.log에 있습니다)`
}
