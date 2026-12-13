// 영상 폴더 훑기 워커. 외장하드를 훑는 동안(처음 약 10초) 화면이 멈추지 않게 따로 돈다.
import { parentPort } from 'node:worker_threads'
import { CatalogReader } from './catalogReader'
import { scanRoot, type RootScan, type ScanOptions, type ScanRoot } from './scan'

const methods: Record<string, (...args: any[]) => unknown> = {
  /** catalogFile이 없으면(작품 데이터 없음) 품번을 확인하지 못한 채로 분류한다 */
  scan(roots: ScanRoot[], opts: ScanOptions, catalogFile: string | null): RootScan[] {
    let reader: CatalogReader | null = null
    try {
      if (catalogFile) reader = new CatalogReader(catalogFile)
    } catch {
      reader = null
    }
    try {
      return roots.map((r) => scanRoot(r, reader, opts))
    } finally {
      reader?.close()
    }
  },
}

parentPort!.on('message', async (m: { id: number; method: string; args: unknown[] }) => {
  try {
    const fn = methods[m.method]
    if (!fn) throw new Error(`알 수 없는 요청: ${m.method}`)
    parentPort!.postMessage({ id: m.id, value: await fn(...m.args) })
  } catch (e) {
    parentPort!.postMessage({ id: m.id, error: e instanceof Error ? e.message : String(e) })
  }
})
