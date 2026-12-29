// 내 영상 상태: 메인 프로세스의 목록을 받아 품번별로 묶어 둔다 (카드의 ▶ 표시·뷰어의 내 파일·내 영상 화면).
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import { snapshotStore, type SnapshotStore } from './snapshotStore'
import { useSnapshot } from './useSnapshot'
import { IMG_SCHEME } from '@shared/constants'
import type { WorkSummary } from '@shared/types'
import type { MoveEntry, RecentPlay, PlayEntry, VideoFile, VideoListing, VideoRootInfo, VideoStatus } from '@shared/videoTypes'
import { findActressFolders, type ActressFolder } from './actressFolders'
import { useConfirm } from './confirm'
import { confirmFiles } from './confirmFiles'
import { createDupIndex, findNoCodeGroups, type DupGroup } from './dups'
import { afterPlay, afterPlayRequest, EMPTY_AFTER_PLAY, ratingFeedback, runAfterPlayTrash, type AfterPlayPrompt, type RatingFeedback } from './ratingAfterPlay'
import { useApp } from './store'
import { errMsg } from './util'
import { workPlayback, isCardWork, subtitleSummary, TORRENT_RATING_WARNING, type Owned } from './videoFormat'
import { pickedFiles, runTrashPick } from './worksPick'
import { EMPTY_VIDEO_FILES, EMPTY_VIDEO_ROOTS, createOwnedIndex, withMedia, withThumb } from './videoListing'
import { EMPTY_HINTS, nameHints, type NameHints } from './nocodeView'

const api = window.api.videos

interface VideosState {
  listing: VideoListing | null
  status: VideoStatus | null
  roots: Map<string, VideoRootInfo>
  /** 품번 → 내 파일 (작품 데이터 안팎 모두) */
  owned: Map<string, Owned>
  /** 가진 품번 모음이 바뀔 때만 바뀌는 값 (검색을 다시 할지 정할 때) */
  ownedSig: string
  /** 재생 기록 (열쇠는 playKey: 품번, 품번 없는 파일은 이름·크기) */
  played: Map<string, PlayEntry>
  isOnline(f: VideoFile): boolean
  /** highFps이면 기본 플레이어 대신 tools\hfr의 mpv로 프레임을 2배로 만들어 연다 (고프레임 재생) */
  play(f: VideoFile, record?: RecentPlay, highFps?: boolean): Promise<void>
  /** 고프레임 재생 도구가 있는지 (없으면 단추를 보이지 않는다) */
  hfr: boolean
  /** 작품의 완본 또는 분할 순서 재생. 카드·뷰어·P 키가 같은 선택을 쓴다. */
  playWork(code: string): Promise<void>
  /** 이어서 재생: 파일들을 이 순서대로 재생목록으로 만들어 기본 플레이어로 연다 */
  playAll(fileIds: string[], name: string): Promise<void>
  reveal(f: VideoFile, record?: RecentPlay): Promise<void>
  thumbSrc(f: VideoFile): string | null
  reviewCount: number
  /** 내 평점(0~4)을 파일 이름의 ㅁ 부분에 쓴다. 토렌트 폴더 파일은 설정 켬이면 한 번 더 묻는다. */
  rate(files: VideoFile[], rating: number): Promise<RatingFeedback>
  /** 재생하고 돌아왔을 때의 평점·휴지통 알림 (실패·취소하면 남겨 둔다) */
  ratingPrompt: AfterPlayPrompt | null
  ratePrompt(prompt: AfterPlayPrompt, rating: number): Promise<void>
  trashPrompt(prompt: AfterPlayPrompt): Promise<void>
  /** 알림에서 연 옮기기 창이 그 파일을 옮겼다: 알림이 새 자리의 파일을 가리키게 한다 */
  movedPrompt(token: number, entry: MoveEntry): void
  dismissRatingPrompt(token: number): void
  /** 평점을 바꾸는 중인 파일 (새 목록이 올 때까지, 두 번 누르기 막기) */
  ratingBusy: Set<string>
  /** 중복 묶음 (중복 아님으로 둔 것은 빼고) */
  dups: DupGroup[]
  /** 품번 없는 영상의 중복 묶음 (크기까지 같음·비슷함, 중복 아님으로 둔 것은 빼고) */
  nocodeDups: DupGroup[]
  /** 자막 만들기: 파일들을 이 순서대로 AutoSubtitle 창의 대기열로 보낸다 (쉬고 있으면 바로 시작, 넣으면 번역은 쉰다) */
  makeSubtitles(fileIds: string[]): Promise<void>
  /** 자막 만들기를 보내는 중 (두 번 누르기 막기) */
  subtitleBusy: boolean
  /** 작품 단위 휴지통: 작품 탭과 카드가 같은 확인 글·요청을 쓴다. */
  trash(codes: readonly string[]): Promise<boolean>
  /** 확인 중·보내는 중에는 다른 카드나 작품 탭에서 다시 보내지 않는다. */
  trashBusy: boolean
}

const Ctx = createContext<SnapshotStore<VideosState> | null>(null)

export function useVideos<S>(select: (state: VideosState) => S): S
export function useVideos(): VideosState
export function useVideos<S = VideosState>(select: (state: VideosState) => S = (v) => v as S): S {
  const v = useContext(Ctx)
  if (!v) throw new Error('VideosProvider 밖에서 useVideos 사용')
  return useSnapshot(v, select)
}

/** 카드 명령은 호출할 때 최신 상태의 기존 함수를 따른다. 파일 작업·확인 흐름은 그대로 둔다. */
export function useVideoActions() {
  const store = useContext(Ctx)
  if (!store) throw new Error('VideosProvider 밖에서 useVideoActions 사용')
  return useMemo(
    () => ({
      playWork: (code: string) => store.get().playWork(code),
      trash: (codes: readonly string[]) => store.get().trash(codes),
    }),
    [store],
  )
}

export function VideosProvider({ children }: { children: ReactNode }) {
  const { toast, settings } = useApp()
  const [listing, setListing] = useState<VideoListing | null>(null)
  const listingNow = useRef(listing)
  useLayoutEffect(() => {
    listingNow.current = listing
  }, [listing])
  const confirm = useConfirm()
  const [status, setStatus] = useState<VideoStatus | null>(null)
  /** 썸네일이 새로 생긴 파일 (번호 → 판) */
  const [thumbs, setThumbs] = useState<Map<string, number>>(new Map())
  const [played, setPlayed] = useState<Map<string, PlayEntry>>(new Map())
  const [ratingBusy, setRatingBusy] = useState<Set<string>>(new Set())
  const [subtitleBusy, setSubtitleBusy] = useState(false)
  const [trashBusy, setTrashBusy] = useState(false)
  const trashLock = useRef(false)
  const [after, dispatchAfter] = useReducer(afterPlay, EMPTY_AFTER_PLAY)
  const playSeq = useRef(0)
  const [hfr, setHfr] = useState(false)

  useEffect(() => {
    api.hfrReady().then(setHfr, () => setHfr(false))
  }, [])

  useEffect(() => {
    if (!settings.ratingAfterPlay) dispatchAfter({ type: 'disable' })
  }, [settings.ratingAfterPlay])

  useEffect(() => {
    const blur = (e: FocusEvent) => {
      if (e.target === window) dispatchAfter({ type: 'blur' })
    }
    const focus = (e: FocusEvent) => {
      if (e.target === window) dispatchAfter({ type: 'focus' })
    }
    window.addEventListener('blur', blur)
    window.addEventListener('focus', focus)
    return () => {
      window.removeEventListener('blur', blur)
      window.removeEventListener('focus', focus)
    }
  }, [])

  useEffect(() => {
    api.list().then((l) => {
      setListing(l)
      setStatus(l.status)
    })
    api.played().then(
      (p) => setPlayed(new Map(Object.entries(p))),
      () => {},
    )
    const offs = [
      api.onPlayed((p) => setPlayed(new Map(Object.entries(p)))),
      api.onListing((l) => {
        setListing(l)
        // 이름이 바뀐 새 목록이 왔다 (파일 번호도 바뀌었다)
        setRatingBusy((b) => (b.size ? new Set() : b))
        setStatus(l.status)
      }),
      api.onStatus(setStatus),
      api.onThumb((id, duration) => {
        setThumbs((m) => new Map(m).set(id, Date.now()))
        setListing((l) => withThumb(l, id, duration))
      }),
      // 영상 정보(해상도·길이)는 2초마다 모아서 들어온다
      api.onMedia((batch) => setListing((l) => withMedia(l, batch))),
    ]
    return () => offs.forEach((off) => off())
  }, [])

  const files = listing?.files ?? EMPTY_VIDEO_FILES
  const rootList = listing?.roots ?? EMPTY_VIDEO_ROOTS
  const roots = useMemo(() => new Map(rootList.map((r) => [r.id, r])), [rootList])

  const isOnline = useCallback((f: VideoFile) => !!roots.get(f.root)?.online, [roots])

  const [ownedIndex] = useState(createOwnedIndex)
  const owned = useMemo(() => ownedIndex(files, roots), [ownedIndex, files, roots])

  const ownedSig = useMemo(() => [...owned.keys()].sort().join(','), [owned])

  const trash = useCallback(
    async (codes: readonly string[]) => {
      if (trashLock.current) return false
      trashLock.current = true
      setTrashBusy(true)
      try {
        const unchanged = confirmFiles(
          pickedFiles(codes, owned).filter((f) => isOnline(f) && !f.dvd),
          listingNow.current,
        )
        const valid = () => unchanged(listingNow.current)
        return await runTrashPick(codes, owned, roots, isOnline, {
          qbitConfirm: settings.qbitConfirm,
          confirm: (text) => confirm(text, valid),
          trash: (req) => api.trash(req),
          toast,
        })
      } finally {
        trashLock.current = false
        setTrashBusy(false)
      }
    },
    [owned, roots, isOnline, toast, settings.qbitConfirm, confirm],
  )

  const [dupIndex] = useState(createDupIndex)
  const dups = useMemo(() => dupIndex(owned, new Set(listing?.notDup ?? [])), [dupIndex, owned, listing?.notDup])
  const nocodeDups = useMemo(() => findNoCodeGroups(files, new Set(listing?.notDup ?? [])), [files, listing?.notDup])

  const play = useCallback(
    async (f: VideoFile, record?: RecentPlay, highFps = false) => {
      const token = ++playSeq.current
      dispatchAfter({ type: 'begin', token, file: f, enabled: settings.ratingAfterPlay })
      try {
        if (highFps) await api.playHfr(f.id)
        else if (record) await api.playRecent(record)
        else await api.play(f.id)
        dispatchAfter({ type: 'played', token })
      } catch (e) {
        dispatchAfter({ type: 'failed', token })
        toast(`재생하지 못했습니다: ${errMsg(e)}`)
      }
    },
    [toast, settings.ratingAfterPlay],
  )

  const playAll = useCallback(
    async (fileIds: string[], name: string) => {
      if (!fileIds.length) {
        toast('재생할 수 있는 파일이 없습니다 (드라이브가 연결돼 있는지 확인)')
        return
      }
      dispatchAfter({ type: 'playlist' })
      try {
        const r = await api.playlist(fileIds, name)
        toast(`${r.count.toLocaleString()}개를 이어서 재생합니다${r.skipped ? ` (재생할 수 없는 ${r.skipped}개는 뺐습니다)` : ''}`)
      } catch (e) {
        toast(`이어서 재생하지 못했습니다: ${errMsg(e)}`)
      }
    },
    [toast],
  )

  const playWork = useCallback(
    async (code: string) => {
      const files = workPlayback(owned.get(code), isOnline)
      if (files.length === 1) await play(files[0])
      else
        await playAll(
          files.map((f) => f.id),
          `${code} · 분할 이어 재생`,
        )
    },
    [owned, isOnline, play, playAll],
  )

  const reveal = useCallback(
    async (f: VideoFile, record?: RecentPlay) => {
      try {
        if (record) await api.revealRecent(record)
        else await api.reveal(f.id)
      } catch (e) {
        toast(errMsg(e))
      }
    },
    [toast],
  )

  const rate = useCallback(
    async (files: VideoFile[], rating: number): Promise<RatingFeedback> => {
      const list = files.filter((f) => !f.dvd && roots.get(f.root)?.online)
      if (!list.length) {
        const error = files.every((f) => f.dvd) ? 'DVD 폴더는 평점을 바꿀 수 없습니다' : '영상이 있는 드라이브가 연결돼 있지 않습니다'
        toast(error)
        return { ok: false, error }
      }
      const unchanged = confirmFiles(list, listingNow.current)
      const valid = () => unchanged(listingNow.current)
      if (settings.qbitConfirm && list.some((f) => f.torrent) && !(await confirm(TORRENT_RATING_WARNING, valid))) return { ok: false }
      if (!valid()) return { ok: false }
      setRatingBusy((b) => new Set([...b, ...list.map((f) => f.id)]))
      try {
        const r = await api.setRating(
          list.map((f) => f.id),
          rating,
        )
        if (!r.changed) setRatingBusy(new Set())
        const result = ratingFeedback(r)
        if (result.error || result.notice) toast([result.error, result.notice].filter(Boolean).join('\n'), undefined, 10000)
        else if (r.changed) toast(rating ? `평점 ${rating}점 (파일 이름에 ㅁ ${rating}개)` : '평점을 지웠습니다 (파일 이름의 ㅁ을 뺐습니다)')
        return list.length === files.length ? result : { ...result, ok: false }
      } catch (e) {
        setRatingBusy(new Set())
        const error = `평점을 바꾸지 못했습니다: ${errMsg(e)}`
        toast(error)
        return { ok: false, error }
      }
    },
    [roots, toast, settings.qbitConfirm, confirm],
  )

  const ratePrompt = useCallback(
    async (prompt: AfterPlayPrompt, rating: number) => {
      const request = afterPlayRequest(prompt.file, listing?.files ?? [], rating)
      const result = request
        ? await rate(request.files, request.rating)
        : { ok: false, error: '재생한 파일을 지금 목록에서 찾을 수 없습니다. 영상 폴더를 다시 연결하거나 훑은 뒤 다시 눌러 주세요.' }
      dispatchAfter({ type: 'rated', token: prompt.token, result })
    },
    [listing?.files, rate],
  )

  const trashPrompt = useCallback(
    async (prompt: AfterPlayPrompt) => {
      if (trashLock.current) return
      trashLock.current = true
      setTrashBusy(true)
      try {
        let valid: (() => boolean) | null = null
        const result = await runAfterPlayTrash(prompt.file, listingNow.current?.files ?? [], roots, isOnline, {
          qbitConfirm: settings.qbitConfirm,
          confirm: (text, file) => {
            if (!valid) {
              const unchanged = confirmFiles([file], listingNow.current)
              valid = () => unchanged(listingNow.current)
            }
            return confirm(text, valid)
          },
          trash: (req) => api.trash(req),
          toast,
        })
        dispatchAfter({ type: 'trashed', token: prompt.token, result })
      } finally {
        trashLock.current = false
        setTrashBusy(false)
      }
    },
    [roots, isOnline, settings.qbitConfirm, confirm, toast],
  )

  const movedPrompt = useCallback((token: number, entry: MoveEntry) => dispatchAfter({ type: 'moved', token, entry }), [])
  const dismissRatingPrompt = useCallback((token: number) => dispatchAfter({ type: 'dismiss', token }), [])

  const makeSubtitles = useCallback(
    async (fileIds: string[]) => {
      if (!fileIds.length) {
        toast('보낼 파일이 없습니다 (자막이 없고 드라이브가 연결된 영상만 보냅니다)')
        return
      }
      setSubtitleBusy(true)
      try {
        toast(subtitleSummary(await api.makeSubtitles(fileIds)))
      } catch (e) {
        toast(`자막 만들기: ${errMsg(e)}`)
      } finally {
        setSubtitleBusy(false)
      }
    },
    [toast],
  )

  const thumbSrc = useCallback((f: VideoFile) => (f.thumb || thumbs.has(f.id) ? `${IMG_SCHEME}://thumb/${f.id}?v=${thumbs.get(f.id) ?? 0}` : null), [thumbs])

  const reviewCount = useMemo(() => files.filter((f) => f.review).length, [files])

  const value = useMemo(
    () => ({
      listing,
      status,
      roots,
      owned,
      ownedSig,
      played,
      isOnline,
      play,
      hfr,
      playAll,
      playWork,
      reveal,
      thumbSrc,
      reviewCount,
      rate,
      ratingPrompt: settings.ratingAfterPlay ? after.prompt : null,
      ratePrompt,
      trashPrompt,
      movedPrompt,
      dismissRatingPrompt,
      ratingBusy,
      dups,
      nocodeDups,
      makeSubtitles,
      subtitleBusy,
      trash,
      trashBusy,
    }),
    [
      listing,
      status,
      roots,
      owned,
      ownedSig,
      played,
      isOnline,
      play,
      hfr,
      playAll,
      playWork,
      reveal,
      thumbSrc,
      reviewCount,
      rate,
      settings.ratingAfterPlay,
      after.prompt,
      ratePrompt,
      trashPrompt,
      movedPrompt,
      dismissRatingPrompt,
      ratingBusy,
      dups,
      nocodeDups,
      makeSubtitles,
      subtitleBusy,
      trash,
      trashBusy,
    ],
  )
  const [store] = useState(() => snapshotStore(value))
  useLayoutEffect(() => store.set(value), [store, value])
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>
}

// ---------- 품번 없는 영상의 이름 다듬기 (nocodeView.ts) ----------

/** 목록 하나에 한 번만 배운다 (타일마다 부르므로 목록 객체로 기억한다) */
const hintsCache = new WeakMap<VideoListing, NameHints>()

/** 품번 없는 영상의 이름에서 배운 사이트 꼬리·채널 */
export function useNameHints(): NameHints {
  const listing = useVideos((v) => v.listing)
  if (!listing) return EMPTY_HINTS
  let h = hintsCache.get(listing)
  if (!h) {
    h = nameHints(listing.files.filter((f) => f.kind !== 'catalog'))
    hintsCache.set(listing, h)
  }
  return h
}

// ---------- 가진 작품의 요약 (제목·배우·발매일) ----------

// 작품 탭·중복·통계가 함께 쓴다. 작품 데이터를 새로 넣으면 비운다.
const summaryCache = new Map<string, WorkSummary>()
let summaryVersion = 0

export function useOwnedSummaries(codes: string[], active: boolean): { map: Map<string, WorkSummary>; loading: boolean } {
  const { catalog, toast } = useApp()
  const [map, setMap] = useState<Map<string, WorkSummary>>(() => new Map(summaryCache))
  const [loading, setLoading] = useState(false)
  const key = codes.join(',')
  useEffect(() => {
    if (!active || !codes.length) return
    const version = catalog?.importedAt ?? 0
    if (version !== summaryVersion) {
      summaryCache.clear()
      summaryVersion = version
    }
    const missing = codes.filter((c) => !summaryCache.has(c))
    if (!missing.length) {
      setMap(new Map(summaryCache))
      return
    }
    let alive = true
    setLoading(true)
    ;(async () => {
      for (let i = 0; i < missing.length; i += 2000) for (const s of await window.api.byCodes(missing.slice(i, i + 2000))) summaryCache.set(s.code, s)
      if (alive) setMap(new Map(summaryCache))
    })()
      .catch((e) => toast(errMsg(e)))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, active, catalog?.importedAt])
  return { map, loading }
}

/** 배우 폴더와 그 배우의 다른 폴더 작품 (폴더별 보기·중복 탭). 가진 작품의 요약(배우)이 있어야 해서 그동안은 빈 목록. */
export function useActressFolders(active: boolean): { folders: ActressFolder[]; byKey: Map<string, ActressFolder>; summaries: Map<string, WorkSummary> } {
  const { listing, owned } = useVideos()
  const { names } = useApp()
  const codes = useMemo(() => [...owned.entries()].filter(([c, o]) => isCardWork(c, o)).map(([c]) => c), [owned])
  const { map: summaries } = useOwnedSummaries(codes, active)
  const files = listing?.files
  // 영상 정보(해상도)가 들어올 때마다 목록이 바뀌므로, 파일 번호(경로)·품번이 바뀔 때만 다시 센다
  const filesKey = useMemo(() => (files ?? []).map((f) => `${f.id}:${f.code ?? ''}`).join(','), [files])
  const folders = useMemo(
    () => (files && summaries.size ? findActressFolders(files, summaries, names) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filesKey, summaries, names],
  )
  const byKey = useMemo(() => new Map(folders.map((f) => [f.key, f])), [folders])
  return { folders, byKey, summaries }
}

// ---------- 표시 도우미 ----------

// 해상도·화질·평점·위치·자막 알림 글은 videoFormat.ts (순수 함수). 부르는 쪽이 바뀌지 않게 여기서 다시 내보낸다.
export * from './videoFormat'

export { dirOf, folderKey } from '@shared/videoPaths'
