// 한글 이름·제목 IPC: 사용자가 고친 한글 이름, 제목 번역 (화면에 보이는 것만 · 다시 번역 · 직접 고치기).
import type { Api } from '@shared/api'
import { IPC } from '@shared/ipc'
import type { NameOverrides } from '@shared/types'
import { cleanUserTerms, TERM_IMPACT_LIST, TERM_IMPACT_SOURCES, USER_TERM_LEN, type UserTerm } from '@shared/userTerms'
import type { CatalogService } from '../catalog/service'
import type { JsonStore } from '../jsonStore'
import type { TranslateService } from '../translate/service'
import type { TitleStore } from '../translate/store'
import { oneOf, str, strList } from './args'
import type { Handlers, Send } from './register'

export interface TitleIpcDeps {
  names: JsonStore<NameOverrides>
  /** 내 용어집 */
  terms: JsonStore<UserTerm[]>
  catalog: CatalogService
  titleStore: TitleStore
  /** 작품 데이터를 연 뒤에 만든다 (그 전에는 null) */
  translate: () => TranslateService | null
  send: Send
}

export function titleHandlers({ names, terms, catalog, titleStore, translate, send }: TitleIpcDeps): Pick<Handlers<Api>, 'names' | 'terms' | 'titles'> {
  /** 번역 서비스 (작품 데이터를 열기 전이면 알린다) */
  const need = (): TranslateService => {
    const t = translate()
    if (!t) throw new Error('번역을 아직 준비하지 못했습니다')
    return t
  }

  return {
    names: {
      list: () => names.get(),
      set: async (kind, id, name) => {
        if (!['actress', 'actor', 'director'].includes(kind)) throw new Error('이름을 고칠 수 없는 종류입니다')
        const key = `${kind}:${Number(id)}`
        const value = typeof name === 'string' ? name.trim().slice(0, 100) : ''
        const next = { ...names.get() }
        if (value) next[key] = value
        else delete next[key]
        names.set(next)
        await catalog.setNames(next)
        send(IPC.names.onChanged, next)
        return next
      },
    },

    terms: {
      list: () => terms.get(),
      // 저장하면 새로 번역하는 제목부터 적용된다 (이미 번역해 둔 제목은 다시 번역해야 바뀐다)
      set: (list) => {
        const next = cleanUserTerms(list)
        terms.set(next)
        return next
      },
      // 원문은 용어처럼 다듬고 개수를 자른다 (번역 캐시와 작품 데이터를 읽기만 한다)
      impact: (sources) => catalog.termImpact([...new Set(strList(sources, TERM_IMPACT_SOURCES).map((s) => s.trim().slice(0, USER_TERM_LEN)))].filter(Boolean), TERM_IMPACT_LIST),
    },

    titles: {
      status: () => translate()?.status() ?? null,
      request: (codes, prio) => translate()?.request(strList(codes, 300), oneOf(prio, ['viewer', 'visible'] as const, 'visible')),
      retry: () => translate()?.retry(),
      stopNow: () => translate()?.stopNow(),
      startNow: () => need().startNow(),
      retranslate: (code) => need().retranslate(String(code)),
      edit: (code, ko) => need().setManual(String(code), str(ko)),
      info: (code) => translate()?.info(String(code)) ?? null,
      clear: () => translate()?.clear(),
      bytes: () => titleStore.bytes(),
    },
  }
}
