// 화면(Chromium)의 권한 요청: 쓰는 것만 허락한다. Electron은 처리기가 없으면 모든 권한(카메라·마이크·알림·위치 …)을 허락한다.
// 앱이 쓰는 것은 샘플 영상의 전체 화면(fullscreen)뿐이고, 그것도 앱 화면이 요청했을 때만이다.

export const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set(['fullscreen'])

/** 앱 화면(isAppUrl)이 요청한, 허락 목록에 있는 권한이면 true */
export function permissionAllowed(permission: string, requestingUrl: string, isAppUrl: (url: string) => boolean): boolean {
  return ALLOWED_PERMISSIONS.has(permission) && isAppUrl(requestingUrl)
}
