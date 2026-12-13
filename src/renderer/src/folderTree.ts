// 폴더별 보기의 폴더 나무: 파일 목록으로 영상 폴더 › 폴더 › … 를 만들고 폴더마다 영상 수·크기를 센다 (FolderBrowser).
// 화면과 상관없는 순수 함수.
import { dirOf, folderKey } from '@shared/videoPaths'
import type { VideoFile, VideoRootInfo } from '@shared/videoTypes'

export interface FolderNode {
  key: string
  root: string
  rel: string
  name: string
  depth: number
  /** 하위 폴더까지 센 영상 수·크기 */
  count: number
  bytes: number
  children: FolderNode[]
  parent: FolderNode | null
}

/** 파일 목록으로 폴더 나무를 만든다 (영상이 있는 폴더만) */
export function buildTree(files: VideoFile[], roots: VideoRootInfo[]): { tops: FolderNode[]; byKey: Map<string, FolderNode> } {
  const byKey = new Map<string, FolderNode>()
  const tops: FolderNode[] = []
  for (const r of roots) {
    const node: FolderNode = { key: folderKey(r.id, ''), root: r.id, rel: '', name: r.label, depth: 0, count: 0, bytes: 0, children: [], parent: null }
    byKey.set(node.key, node)
    tops.push(node)
  }
  for (const f of files) {
    let node = byKey.get(folderKey(f.root, ''))
    if (!node) continue
    node.count++
    node.bytes += f.size
    let rel = ''
    for (const part of dirOf(f).split('\\').filter(Boolean)) {
      rel = rel ? `${rel}\\${part}` : part
      const key = folderKey(f.root, rel)
      let child = byKey.get(key)
      if (!child) {
        child = { key, root: f.root, rel, name: part, depth: node.depth + 1, count: 0, bytes: 0, children: [], parent: node }
        byKey.set(key, child)
        node.children.push(child)
      }
      child.count++
      child.bytes += f.size
      node = child
    }
  }
  const sort = (n: FolderNode) => {
    n.children.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }))
    n.children.forEach(sort)
  }
  tops.forEach(sort)
  return { tops, byKey }
}
