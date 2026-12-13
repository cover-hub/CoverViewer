// 한글 검색어를 한 번 일본어로 바꾸고 기존 한글 제목 검색과 함께 찾는다. 캐시는 다시 만들 수 있는 기록이다.
import type { SearchRequest, SearchResult } from '@shared/types'
import { cleanJapaneseQuery, koreanSearchText } from '@shared/titleSearch'
import { appendLog } from '../appLog'
import type { JsonStore } from '../jsonStore'
import type { TranslateService } from './service'
import type { TasteRequest } from '../catalog/query/taste'

export type SearchTranslations = Record<string, string>

export function cleanSearchTranslations(loaded: unknown): SearchTranslations {
  const out: SearchTranslations = Object.create(null)
  if (loaded && typeof loaded === 'object' && !Array.isArray(loaded))
    for (const [ko, ja] of Object.entries(loaded)) {
      if (!ko || ko.length > 500 || typeof ja !== 'string') continue
      const cleaned = cleanJapaneseQuery(ja)
      if (cleaned) out[ko] = cleaned
    }
  return out
}

export class TitleSearch {
  private inflight = new Map<string, Promise<string | null>>()

  constructor(
    private deps: {
      cache: JsonStore<SearchTranslations>
      translate: () => Pick<TranslateService, 'canSearchQuery' | 'searchQuery'> | null
      catalog: {
        readonly isReady: boolean
        search(req: SearchRequest, exclude: string[], japanese?: string | null, taste?: TasteRequest): Promise<SearchResult>
      }
      logFile: string
    },
  ) {}

  async search(req: SearchRequest, exclude: string[], taste?: TasteRequest): Promise<SearchResult> {
    const ko = koreanSearchText(req)
    if (!ko || !this.deps.catalog.isReady) return taste ? this.deps.catalog.search(req, exclude, null, taste) : this.deps.catalog.search(req, exclude)
    const translator = this.deps.translate()
    let japanese: string | null = null
    let source = 'unavailable'
    if (translator?.canSearchQuery()) {
      const cache = this.deps.cache.get()
      japanese = Object.hasOwn(cache, ko) ? cache[ko] : null
      if (japanese) source = 'cache'
      else {
        let pending = this.inflight.get(ko)
        if (!pending) {
          pending = translator.searchQuery(ko).then(
            (ja) => {
              const result = ja ? cleanJapaneseQuery(ja) : null
              if (result) this.deps.cache.update((v) => ({ ...v, [ko]: result }))
              return result
            },
            () => null,
          )
          this.inflight.set(ko, pending)
          void pending.finally(() => this.inflight.delete(ko))
        }
        japanese = await pending
        source = japanese ? 'model' : 'failed'
      }
      // 기다리는 동안 소유자가 껐거나 자막 만들기를 시작했으면 기존 검색으로 돌아간다.
      if (!translator.canSearchQuery()) {
        japanese = null
        source = 'unavailable'
      }
    }
    const result = await (taste ? this.deps.catalog.search(req, exclude, japanese, taste) : this.deps.catalog.search(req, exclude, japanese))
    if (!result.catalogReady) {
      japanese = null
      source = 'unavailable'
    }
    appendLog(this.deps.logFile, JSON.stringify({ at: new Date().toISOString(), query: req.text, japanese, total: result.total, source }))
    return japanese ? { ...result, titleJapanese: japanese, notice: [result.notice, `일본어 원제도 찾음: ${japanese}`].filter(Boolean).join(' · ') } : result
  }
}
