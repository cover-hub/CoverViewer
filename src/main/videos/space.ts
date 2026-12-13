// 영상 폴더가 있는 드라이브의 남은 공간 (폴더 관리·통계). 옮기기가 옮길 곳에 남기는 여유(RESERVE)와 같은 값을 함께 알린다.
import fs from 'node:fs'
import type { DriveSpace, VideoRootInfo } from '@shared/videoTypes'
import { realMoveFs, RESERVE } from './move'

/** 그 폴더가 있는 드라이브의 전체 크기 (모르면 null) */
export function totalSpace(dir: string): number | null {
  try {
    const s = fs.statfsSync(dir)
    return Number(s.blocks) * Number(s.bsize)
  } catch {
    return null
  }
}

/**
 * 연결된 영상 폴더마다 남은 공간. 연결 안 된 폴더는 재지 않는다 (빠진 드라이브를 건드리지 않는다).
 * 남은 공간은 옮기기와 같은 함수(realMoveFs.freeSpace)로 잰다.
 */
export function driveSpaces(
  roots: Pick<VideoRootInfo, 'id' | 'label' | 'current'>[],
  freeSpace: (dir: string) => number | null = realMoveFs.freeSpace,
  total: (dir: string) => number | null = totalSpace,
): DriveSpace[] {
  return roots.map((r) => ({
    root: r.id,
    label: r.label,
    free: r.current ? freeSpace(r.current) : null,
    total: r.current ? total(r.current) : null,
    reserve: RESERVE,
  }))
}
