// 영상 폴더가 있는 드라이브의 남은 공간 (폴더 관리·통계). 화면이 열릴 때와 폴더 연결 상태·훑은 때가 바뀔 때 main에서 다시 잰다.
import { useEffect, useState } from 'react'
import type { DriveSpace, QbitInfo } from '@shared/videoTypes'
import { useVideos } from './videos'

export function useDriveSpace(): Map<string, DriveSpace> {
  const { listing } = useVideos()
  const [map, setMap] = useState<Map<string, DriveSpace>>(new Map())
  // 연결 상태·훑은 때가 바뀌면(드라이브를 꽂음·훑기 끝) 다시 잰다. 영상 정보가 들어올 때마다 목록이 바뀌어도 다시 재지 않는다
  const key = (listing?.roots ?? []).map((r) => `${r.id}:${r.online ? 1 : 0}:${r.lastScan ?? 0}`).join(',')
  useEffect(() => {
    let alive = true
    window.api.videos.driveSpace().then(
      (l) => alive && setMap(new Map(l.map((s) => [s.root, s]))),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [key])
  return map
}

/** qBittorrent 설정을 읽은 결과 (화면이 열릴 때 한 번) */
export function useQbitInfo(): QbitInfo | null {
  const [info, setInfo] = useState<QbitInfo | null>(null)
  useEffect(() => {
    let alive = true
    window.api.videos.qbitInfo().then(
      (i) => alive && setInfo(i),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [])
  return info
}
