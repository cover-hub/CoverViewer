import { useCallback, useLayoutEffect, useRef } from 'react'
import type { VideoFile, VideoListing } from '@shared/videoTypes'
import { appConfirm, type ConfirmDetails } from './confirmController'
import { confirmFiles } from './confirmFiles'

/** 영상 파일을 확인하는 창은 최신 목록과 비교하고, 파일이 없는 확인은 일반 창처럼 쓴다. */
export function useFileConfirm(listing: VideoListing | null): (text: string, files?: readonly VideoFile[]) => Promise<boolean> {
  const listingNow = useRef(listing)
  useLayoutEffect(() => {
    listingNow.current = listing
  }, [listing])
  const confirm = useConfirm()
  return useCallback(
    (text: string, files?: readonly VideoFile[]) => {
      if (!files) return confirm(text)
      const unchanged = confirmFiles(files, listingNow.current)
      return confirm(text, () => unchanged(listingNow.current))
    },
    [confirm],
  )
}

/** 확인을 연 화면이 사라지면 취소한다. 호출하는 동안 같은 화면의 중복 요청도 취소한다. */
export function useConfirm(): (text: string, valid?: () => boolean, details?: ConfirmDetails) => Promise<boolean> {
  const scope = useRef({ alive: false, waiting: false, valid: null as (() => boolean) | null })
  useLayoutEffect(() => {
    const owner = scope.current
    if (owner.waiting && owner.valid && !owner.valid()) appConfirm.cancel(owner)
  })
  useLayoutEffect(() => {
    const owner = scope.current
    owner.alive = true
    return () => {
      owner.alive = false
      appConfirm.cancel(owner)
    }
  }, [])
  return useCallback(async (text: string, valid?: () => boolean, details?: ConfirmDetails) => {
    const owner = scope.current
    if (!owner.alive || owner.waiting || (valid && !valid())) return false
    owner.waiting = true
    owner.valid = valid ?? null
    // 여는 단추가 다음 렌더에서 disabled가 되기 전에 원래 초점을 잡아 둔다.
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null
    try {
      return (await appConfirm.request(owner, text, valid, origin, details)) === true && owner.alive && (!valid || valid())
    } finally {
      owner.waiting = false
      owner.valid = null
    }
  }, [])
}
