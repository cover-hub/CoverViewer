// 판 구분: 소유자 판(기본)과 공개 배포판. 빌드할 때 electron.vite.config.ts가 __EDITION__을 넣는다 (COVER_EDITION=public이면 'public').
// 정의가 없는 곳(vitest, 개발 도구)은 소유자 판이다. 공개 배포판은 소유자 PC에만 있는 다른 프로그램·도구와의 연결을 끈다:
//  - 자막 만들기(AutoSubtitle_v3 대기열로 넘기기): 받는 사람에게는 그 프로그램이 없다
//  - 고프레임 재생(tools\hfr의 mpv·RIFE): 배포 파일에 넣지 않는다
//  - 판 바꿔 끼우기(update.ts, npm run dist가 남긴 ready.json): 개발 PC용 장치다
//  - 제목 번역은 기본 끔 (도구·모델을 넣지 않으므로 받는 사람이 직접 준비해 켠다)

// 이 파일 안에 선언한다 (main/buildInfo.ts의 __BUILD_INFO__와 같은 방식).
declare const __EDITION__: unknown

/** 공개 배포판으로 빌드했는지 */
export const PUBLIC_EDITION: boolean = typeof __EDITION__ !== 'undefined' && __EDITION__ === 'public'

/** 판에 따라 켜고 끄는 기능 */
export const FEATURES = {
  /** 자막 만들기(AutoSubtitle 대기열)와 그 기록·설정 화면 */
  subtitles: !PUBLIC_EDITION,
  /** 고프레임 재생 (tools\hfr) */
  hfr: !PUBLIC_EDITION,
  /** dist-next\ready.json 바꿔 끼우기 */
  selfUpdate: !PUBLIC_EDITION,
} as const
