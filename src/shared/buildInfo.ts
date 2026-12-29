// 빌드 정보: 이 앱이 어느 판인지 (커밋·빌드 시각). package.json의 버전은 공개 배포 때만 올리므로 판을 가리지 못한다.
// 빌드할 때 electron.vite.config.ts가 main에 define(__BUILD_INFO__)으로 넣고, scripts/dist.mjs가 dist-next\ready.json에도 같은 값을 쓴다.
// 이 파일은 값을 읽고 보일 글로 만드는 순수 함수뿐이다 (git을 읽는 쪽은 scripts/buildInfo.mjs, 앱에서 읽는 쪽은 main/buildInfo.ts).

export interface BuildInfo {
  /** 짧은 커밋 해시. git이 없거나 실패했으면 'unknown' */
  commit: string
  /** 커밋하지 않은 변경이 있는 채로 빌드했다 */
  dirty: boolean
  /** 빌드 시각 (ISO) */
  builtAt: string
}

export const UNKNOWN_COMMIT = 'unknown'

/** 알 수 없는 값(define·ready.json)을 읽는다. 모양이 맞지 않으면 null (앱이 이것 때문에 멈추지 않게) */
export function parseBuildInfo(raw: unknown): BuildInfo | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.commit !== 'string' || !/^[0-9a-z]{1,40}$/i.test(r.commit)) return null
  if (typeof r.builtAt !== 'string' || Number.isNaN(Date.parse(r.builtAt))) return null
  return { commit: r.commit, dirty: r.dirty === true, builtAt: r.builtAt }
}

/** 지역 시간 "2026-10-12 13:05" (seconds면 "…13:05:30") */
export function stampText(date: Date, seconds = false): string {
  const p = (n: number) => String(n).padStart(2, '0')
  const day = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`
  return `${day} ${p(date.getHours())}:${p(date.getMinutes())}${seconds ? `:${p(date.getSeconds())}` : ''}`
}

/** "abc1234", 커밋하지 않은 변경이 있으면 "abc1234-dirty", git을 못 읽었으면 "커밋 모름" */
export function commitText(info: BuildInfo): string {
  if (info.commit === UNKNOWN_COMMIT) return '커밋 모름'
  return info.dirty ? `${info.commit}-dirty` : info.commit
}

/** "abc1234 · 2026-10-12 13:05" */
export function buildText(info: BuildInfo): string {
  return `${commitText(info)} · ${stampText(new Date(info.builtAt))}`
}

/** 설정 › 정보의 버전 글: "0.1.0 · abc1234 · 2026-10-12 13:05" (빌드 정보가 없으면 버전만) */
export function versionText(version: string, info: BuildInfo | null): string {
  return info ? `${version} · ${buildText(info)}` : version
}

/** update.log에 남길 "지금 판 → 새 판" 줄 (모르는 쪽은 "알 수 없음") */
export function updateLogText(from: BuildInfo | null, to: BuildInfo | null): string {
  const one = (i: BuildInfo | null) => (i ? `${commitText(i)} (${stampText(new Date(i.builtAt))})` : '알 수 없음')
  return `새 판으로 바꿉니다: 지금 ${one(from)} → 새 ${one(to)}`
}
