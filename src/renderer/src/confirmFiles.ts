import type { VideoFile, VideoListing } from '@shared/videoTypes'

/** 확인한 파일이 목록에서 바뀌거나 드라이브 연결이 달라지면 그 확인은 다시 받는다. */
export function confirmFiles(files: readonly VideoFile[], listing: VideoListing | null): (current: VideoListing | null) => boolean {
  const snapshots = files.map((file) => ({ ...file }))
  const roots = new Map(listing?.roots.map((root) => [root.id, { ...root }]))
  return (current) => {
    if (!current) return false
    const now = new Map(current.files.map((file) => [file.id, file]))
    const nowRoots = new Map(current.roots.map((root) => [root.id, root]))
    return snapshots.every((before) => {
      const after = now.get(before.id)
      const root = roots.get(before.root)
      const nextRoot = nowRoots.get(before.root)
      return (
        !!after &&
        before.root === after.root &&
        before.rel === after.rel &&
        before.size === after.size &&
        before.mtime === after.mtime &&
        before.code === after.code &&
        before.dvd === after.dvd &&
        !!before.torrent === !!after.torrent &&
        !!root?.online &&
        !!nextRoot?.online &&
        root.path === nextRoot.path &&
        root.current === nextRoot.current &&
        root.volume === nextRoot.volume
      )
    })
  }
}
