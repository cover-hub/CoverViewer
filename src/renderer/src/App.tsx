import { memo, useEffect, useRef, useState } from 'react'
import type { Settings } from '@shared/types'
import type { TabState } from '@shared/tabState'
import { ConfirmDialog } from './components/ConfirmDialog'
import { AppNotices } from './components/AppNotices'
import { SearchAlertBadge } from './components/SavedSearchNews'
import { CompareTray } from './components/CompareView'
import { ListPicker } from './components/WorkLists'
import { jobBusy } from './components/CatalogPanel'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Icon } from './components/Icon'
import { LockScreen } from './components/LockScreen'
import { MoveDialog, MoveNotices } from './components/MoveDialog'
import { RatingAfterPlay } from './components/RatingAfterPlay'
import { ShortcutHelp } from './components/ShortcutHelp'
import { Viewer } from './components/Viewer'
import { LibraryPage } from './pages/LibraryPage'
import { PicksPage } from './pages/PicksPage'
import { newVideosText } from './libraryView'
import { useFreshCount } from './picks'
import { SearchPage } from './pages/SearchPage'
import { SettingsPage } from './pages/SettingsPage'
import { VideosPage } from './pages/VideosPage'
import { OperationsPage } from './pages/OperationsPage'
import { OperationsProvider, useOperations } from './operations'
import { RouterProvider, routeToHash, startRoute, useRouter, type Route, type Section } from './router'
import { TabScopeProvider, TabScroll, TabStateProvider, useTabSession } from './tabState'
import { AppProvider, clearDetailCache, clearSimilarCache, useApp, useToasts, useTranslate, useViewer } from './store'
import { errMsg } from './util'
import { useVideos, VideosProvider } from './videos'
import { CompareProvider } from './compare'
import { WorkListsProvider } from './workLists'

const NAV: { section: Section; label: string; icon: string }[] = [
  { section: 'search', label: '검색', icon: 'search' },
  { section: 'library', label: '보관함', icon: 'star' },
  { section: 'videos', label: '내 영상', icon: 'film' },
  { section: 'picks', label: '추천', icon: 'sparkle' },
  { section: 'operations', label: '로그', icon: 'clipboard' },
  { section: 'settings', label: '설정', icon: 'settings' },
]

const RoutePage = memo(function RoutePage({ route, active }: { route: Route; active: boolean }) {
  switch (route.name) {
    case 'search':
      return <SearchPage route={route} active={active} />
    case 'library':
      return <LibraryPage key={route.tab} tab={route.tab} active={active} />
    case 'videos':
      return <VideosPage key={route.tab} tab={route.tab} folder={route.folder} recent={route.recent} record={route.record} active={active} />
    case 'picks':
      return <PicksPage key={route.tab} tab={route.tab} active={active} />
    case 'settings':
      return <SettingsPage />
    case 'operations':
      return <OperationsPage active={active} />
  }
})

/** 다른 곳에서 품번을 복사하고 돌아오면 표지 보기를 제안한다. */
function ClipboardPrompt() {
  const { clipCodes, closeClip } = useApp()
  const { searchFor } = useRouter()
  if (!clipCodes?.length) return null
  const shown = clipCodes.slice(0, 4).join(', ') + (clipCodes.length > 4 ? ` 외 ${clipCodes.length - 4}개` : '')
  return (
    <div className="clip-prompt">
      <Icon name="clipboard" size={18} />
      <span>
        복사한 품번 <b>{shown}</b>
      </span>
      <button
        className="btn small primary"
        onClick={() => {
          searchFor({ text: clipCodes.join(' ') })
          closeClip()
        }}
      >
        표지 보기
      </button>
      <button className="icon-btn tiny" title="닫기" onClick={closeClip}>
        <Icon name="close" size={14} />
      </button>
    </div>
  )
}

/** 새 영상 알림 (qBittorrent로 다 받았거나 훑다가 처음 본 파일). 보기를 누르면 내 영상 → 작품의 "새로 들어온 것" */
function NewVideosAlert() {
  const { toast, library } = useApp()
  const { push } = useRouter()
  // 즐겨찾기 표시는 알림이 뜰 때의 보관함으로 (보관함이 바뀔 때마다 구독을 다시 걸지 않는다)
  const libraryRef = useRef(library)
  useEffect(() => {
    libraryRef.current = library
  })
  useEffect(() => {
    // 알림 내용은 메인에 모아 두고 가져간다 (켜자마자 훑은 결과는 창이 뜨기 전에 나온다)
    const take = () =>
      window.api.videos.takeAdded().then(
        (a) => {
          if (!a) return
          toast(
            newVideosText(a, (code) => !!libraryRef.current.get(code)?.favorite),
            {
              label: '보기',
              run: () => push({ name: 'videos', tab: 'works', recent: true }),
            },
          )
        },
        () => {},
      )
    const off = window.api.videos.onAdded(() => void take())
    void take()
    return off
  }, [toast, push])
  return null
}

/** 작품 데이터를 받는 중이면 어디서든 보이는 작은 표시 */
function JobIndicator() {
  const { catalog } = useApp()
  const { section, go } = useRouter()
  const job = catalog?.job
  // 설정 화면과 데이터 받기 안내(검색 화면)에는 진행 표시가 이미 있다.
  if (!job || !jobBusy(job) || section === 'settings' || (section === 'search' && !catalog?.ready)) return null
  const pct = job.total ? Math.round((job.bytes / job.total) * 100) : null
  return (
    <button className="job-indicator" onClick={() => go('settings')} title="설정에서 자세히 보기">
      <span className="spinner" />
      <span>{job.message}</span>
      {pct !== null && <b>{pct}%</b>}
    </button>
  )
}

function ToastList() {
  const toasts = useToasts()
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          {t.msg}
          {t.action && (
            <button className="btn small" onClick={t.action.run}>
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

/** 사라지면 안 되는 저장 문제와 아직 읽지 않은 실패는 로그를 열 때까지 안내한다. */
function OperationAlert() {
  const { issues, unread, error } = useOperations()
  const { section, go } = useRouter()
  const { locked } = useApp()
  if (locked || section === 'operations' || (!issues.length && !unread && !error)) return null
  return (
    <button className="operation-alert" onClick={() => go('operations')}>
      {error ? '로그를 읽지 못했습니다' : issues.length ? `해결되지 않은 기록 문제 ${issues.length}건` : `확인할 작업 결과 ${unread}건`} · 로그 열기
    </button>
  )
}

function Shell() {
  const { stacks, section, current, go, push } = useRouter()
  const { settings, updateSettings, locked, lock, catalog, library, follows, toast, torrents } = useApp()
  const { viewer } = useViewer()
  const translate = useTranslate()
  const { reviewCount } = useVideos()
  const operations = useOperations()
  const translating = !!translate?.enabled && translate.server !== 'off' && translate.server !== 'error'

  // 작품 데이터를 새로 넣으면 작품 번호가 바뀌므로 상세 정보 캐시를 비운다.
  useEffect(() => clearDetailCache(), [catalog?.importedAt])
  // 가리기 설정이 바뀌면 비슷한 작품 목록을 다시 받는다
  const hideKey = JSON.stringify(settings.hide)
  useEffect(() => clearSimilarCache(), [hideKey])

  const favCount = [...library.values()].filter((e) => e.favorite).length
  // 추천 › 새 작품: 마지막으로 본 뒤 들어온 작품 중 취향 위쪽에 든 수 (작품 데이터를 새로 넣으면 다시 센다)
  const freshPicks = useFreshCount(
    JSON.stringify([
      catalog?.importedAt,
      settings.torrentTaste,
      settings.trashedTaste,
      torrents.folder,
      torrents.scannedAt,
      settings.tasteMuted,
      settings.tasteBoosted,
      settings.tasteBoostFactors,
      settings.tasteHidden,
      settings.hide,
    ]),
    !!catalog?.ready,
  )

  return (
    <div className={`app${settings.blurThumbs ? ' blur-thumbs' : ''}${viewer ? ' viewer-open' : ''}`}>
      <ConfirmDialog />
      <nav className="sidebar">
        <div className="logo">CV</div>
        {NAV.map((n) => (
          <button key={n.section} className={`nav-btn${section === n.section ? ' on' : ''}`} onClick={() => go(n.section)}>
            <Icon name={n.icon} size={22} />
            <span>{n.label}</span>
            {n.section === 'search' && <SearchAlertBadge />}
            {n.section === 'library' && !!follows?.fresh && (
              <em className="nav-count fresh" title={`팔로우의 새 작품 ${follows.fresh}편`}>
                {follows.fresh > 99 ? '99+' : follows.fresh}
              </em>
            )}
            {n.section === 'library' && !follows?.fresh && favCount > 0 && <em className="nav-count">{favCount > 999 ? '999+' : favCount}</em>}
            {n.section === 'videos' && reviewCount > 0 && <em className="nav-dot" title={`검수할 영상 ${reviewCount}개`} />}
            {n.section === 'operations' && (!!operations.issues.length || !!operations.unread || !!operations.error) && (
              <em className="nav-dot" title="확인할 작업 결과나 기록 문제가 있습니다" />
            )}
            {n.section === 'picks' && freshPicks > 0 && (
              <em className="nav-count fresh" title={`새로 들어온 작품 중 내 취향 위쪽 ${freshPicks}편`}>
                {freshPicks}
              </em>
            )}
            {n.section === 'settings' && catalog?.updateAvailable && <em className="nav-dot" title="새 작품 데이터 있음" />}
            {n.section === 'settings' && !catalog?.updateAvailable && translating && (
              <em
                className="nav-busy"
                title={
                  translate!.pending
                    ? `화면 제목 ${translate!.pending}개 번역 중`
                    : translate!.owned.left
                      ? `내 영상 제목 번역 중 (${translate!.owned.left}편 남음)`
                      : '제목 번역 서버 켜짐 (쉬면 꺼집니다)'
                }
              />
            )}
          </button>
        ))}
        <div className="spacer" />
        <div className="side-tools">
          <ShortcutHelp />
          {translating && (
            <button
              className="icon-btn translate-stop"
              title="번역 서버 지금 끄기 (그래픽 메모리 비우기). 내 영상 제목 미리 번역은 서버를 다시 켤 때까지 쉬고, 화면에 번역할 제목이 보이면 다시 켭니다"
              onClick={async () => {
                await window.api.titles.stopNow()
                toast('번역 서버를 껐습니다. 내 영상 제목 미리 번역은 서버를 다시 켤 때까지 쉽니다')
              }}
            >
              <Icon name="translate" size={20} />
              <em className="stop-mark" />
            </button>
          )}
          {!translating && !!translate?.enabled && !!translate.model && (
            <button
              className="icon-btn translate-start"
              title={
                translate.held ? translate.message : '번역 서버 켜기 (그래픽 메모리 약 10GB). 쉬던 내 영상 제목 미리 번역을 이어서 하고, 할 일이 없으면 쉬는 시간 뒤 다시 꺼집니다'
              }
              onClick={async () => {
                try {
                  await window.api.titles.startNow()
                  toast('번역 서버를 켜는 중입니다')
                } catch (e) {
                  toast(`번역 서버를 켜지 못했습니다: ${errMsg(e)}`)
                }
              }}
            >
              <Icon name="translate" size={20} />
            </button>
          )}
          <button
            className={`icon-btn${settings.blurThumbs ? ' on' : ''}`}
            title={settings.blurThumbs ? '표지 흐림 끄기' : '표지 흐리게'}
            onClick={() => updateSettings({ blurThumbs: !settings.blurThumbs })}
          >
            <Icon name={settings.blurThumbs ? 'eyeOff' : 'eye'} size={20} />
          </button>
          {settings.pinEnabled && (
            <button className="icon-btn" title="지금 잠그기" onClick={lock}>
              <Icon name="lock" size={20} />
            </button>
          )}
          <button className="icon-btn" title={`창 숨기기${settings.hideShortcut ? ` (${settings.hideShortcut})` : ''}`} onClick={() => window.api.app.hide()}>
            <Icon name="close" size={20} />
          </button>
        </div>
      </nav>
      <main className="content">
        {(Object.keys(stacks) as Section[]).map((sec) =>
          (stacks[sec] ?? []).map((entry, i, arr) => {
            const active = sec === section && i === arr.length - 1
            const scope = 'tab' in entry.route ? `${sec}:${entry.route.tab}` : sec
            return (
              // display:none은 스크롤 위치를 잃으므로 visibility로 숨긴다.
              <TabScroll
                key={entry.key}
                scope={scope}
                route={routeToHash(entry.route.name === 'videos' ? { ...entry.route, recent: undefined } : entry.route)}
                active={active}
                covered={!!viewer}
              >
                {/* 화면 한 장이 그리다 터져도 다른 화면·옆 메뉴는 살아 있게 */}
                <ErrorBoundary>
                  <TabScopeProvider scope={scope} active={active}>
                    <RoutePage route={entry.route} active={active} />
                  </TabScopeProvider>
                </ErrorBoundary>
              </TabScroll>
            )
          }),
        )}
      </main>
      {/* 목록에 넣기 창은 뷰어보다 먼저 키를 받는다 (열려 있는 동안 Esc는 이 창만 닫는다) */}
      <ListPicker />
      <Viewer />
      <MoveDialog />
      <MoveNotices />
      <AppNotices />
      <ClipboardPrompt />
      <NewVideosAlert />
      <RatingAfterPlay />
      <JobIndicator />
      <CompareTray hidden={!!viewer || (current.name === 'library' && current.tab === 'compare')} onOpen={() => push({ name: 'library', tab: 'compare' })} />
      <OperationAlert />
      <ToastList />
      {locked && <LockScreen />}
    </div>
  )
}

/** 화면 이동: 첫 화면은 주소 해시(그냥 켰으면 검색 기본값을 붙인 첫 화면), 새 검색에는 지금 설정의 검색 기본값 */
function Routed() {
  const { settings } = useApp()
  const session = useTabSession()
  const [initial] = useState(() => startRoute(location.hash, settings.searchDefaults))
  return (
    <RouterProvider initial={initial} searchDefaults={settings.searchDefaults} restored={session?.initial}>
      <Shell />
    </RouterProvider>
  )
}

export function App() {
  const [loaded, setLoaded] = useState<{ settings: Settings; tabs: TabState | null } | null>(null)
  useEffect(() => {
    void Promise.all([window.api.settings.get(), window.api.app.getTabState().catch(() => null)]).then(([settings, tabs]) => setLoaded({ settings, tabs }))
  }, [])
  if (!loaded) return null
  return (
    <TabStateProvider initial={loaded.tabs}>
      <AppProvider initialSettings={loaded.settings}>
        <OperationsProvider>
          <VideosProvider>
            <CompareProvider>
              <WorkListsProvider>
                <Routed />
              </WorkListsProvider>
            </CompareProvider>
          </VideosProvider>
        </OperationsProvider>
      </AppProvider>
    </TabStateProvider>
  )
}
