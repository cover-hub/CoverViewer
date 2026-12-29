// 앱 IPC: 바깥 링크·복사·빠른 숨기기, 이미지 캐시, 데이터 폴더·백업(되살리기 예약)·로그, 버전.
import path from 'node:path'
import { app, shell } from 'electron'
import type { Api } from '@shared/api'
import { versionText } from '@shared/buildInfo'
import { codeUrlFor } from '@shared/codeUrl'
import type { Settings } from '@shared/types'
import { cleanTabState, type TabState } from '@shared/tabState'
import { deleteBackups, listBackups, manualBackup } from '../backup'
import { buildInfo } from '../buildInfo'
import type { ClipboardWatch } from '../clipboardWatch'
import type { CoverResolver, DiskCache } from '../covers'
import { BACKUP_FILES, DATA } from '../dataFiles'
import { openedJsonStores, type JsonStore } from '../jsonStore'
import { gate } from '../net'
import type { QuickHide } from '../quickHide'
import { cancelRestore, restoreChoices, scheduleRestore } from '../restore'
import { checkRestore } from '../restoreCheck'
import type { StartupNotices } from '../startupNotices'
import type { VideoService } from '../videos/service'
import { flag, strList } from './args'
import type { Handlers } from './register'
import { ensureDir } from './util'

export interface AppIpcDeps {
  /** CoverViewer\data */
  userData: string
  cache: DiskCache
  resolver: CoverResolver
  quickHide: QuickHide
  clipboard: ClipboardWatch
  /** 켤 때 알릴 것 (읽지 못한 기록 파일 등). 화면이 한 번 가져간다 */
  notices: StartupNotices
  /** 품번 주소 틀(codeUrls)을 읽는다 */
  settings: JsonStore<Settings>
  tabState: JsonStore<TabState | null>
  /** 닫기 전에 화면이 마지막 상태를 보냈음을 알린다 */
  tabStateSaving: () => void
  tabStateSaved: (saved: boolean) => void
  /** 내 영상 (백업 되살리기를 막을지 본다. 아직 만들기 전이면 null) */
  videos: () => VideoService | null
}

export function appHandlers({
  userData,
  cache,
  resolver,
  quickHide,
  clipboard,
  notices,
  settings,
  tabState,
  tabStateSaving,
  tabStateSaved,
  videos,
}: AppIpcDeps): Pick<Handlers<Api>, 'app'> {
  // 옮기기·중복 정리가 도는 중이거나 끊긴 기록이 있으면 되살리기를 예약하지 않는다 (내 영상을 열기 전이면 확인할 수 없어 막는다)
  const restoreBlock = (withVideos: boolean) => {
    const v = videos()
    return v ? v.restoreBlock(withVideos) : '내 영상 기록을 여는 중입니다. 잠시 뒤에 다시 하세요'
  }
  return {
    app: {
      getTabState: () => tabState.get(),
      saveTabState: (state) => {
        const clean = cleanTabState(state)
        if (clean) tabState.set(clean)
      },
      savingTabState: () => tabStateSaving(),
      finishTabState: (state, saved) => {
        const clean = cleanTabState(state)
        if (clean) {
          tabState.set(clean)
          tabState.flush()
        }
        tabStateSaved(saved === true)
      },
      openExternal: (url) => {
        if (/^https:\/\//.test(String(url))) return shell.openExternal(String(url))
      },
      // 설정에 있는 주소 틀만 쓴다 (화면은 몇 번째 틀인지와 품번만 보낸다). 브라우저로 열기만 하고 앱은 그 사이트에 요청하지 않는다
      openCodeUrl: async (index, code) => {
        const url = codeUrlFor(settings.get().codeUrls, index, code)
        if (!url) return false
        await shell.openExternal(url)
        return true
      },
      copy: (text) => clipboard.copy(String(text)),
      hide: () => quickHide.toggle(),
      setLocked: (locked) => quickHide.setLocked(flag(locked)),
      shortcutStatus: () => quickHide.status(),
      cacheStats: async () => {
        const s = await cache.stats()
        return { images: s.count, imageBytes: s.bytes }
      },
      clearCache: () => cache.clear(),
      clearFailures: () => resolver.clearFailures(),
      coolingHosts: () => gate.coolingHosts(),
      paths: () => ({ data: userData, cache: path.join(userData, DATA.coversDir), catalog: path.join(userData, DATA.catalogDir) }),
      openFolder: (which) => {
        // 모르는 값은 데이터 폴더 (화면이 보낸 값을 믿지 않는다). 백업·로그 폴더는 아직 없을 수 있어 만들고 연다
        const dir =
          which === 'catalog'
            ? path.join(userData, DATA.catalogDir)
            : which === 'backup'
              ? ensureDir(path.join(userData, DATA.backupDir))
              : which === 'logs'
                ? ensureDir(path.join(userData, DATA.logsDir))
                : userData
        return shell.openPath(dir)
      },
      backups: () => listBackups(userData),
      backupNow: () => {
        // 아직 쓰지 않은 기록부터 저장한다. 실패하면 예전 기록을 지금 보관한 것처럼 남기지 않는다.
        for (const store of openedJsonStores()) {
          if (!BACKUP_FILES.includes(path.relative(userData, store.path).split(path.sep).join('/'))) continue
          if (store.readFailed || !store.flush()) throw new Error('기록을 저장하지 못해 지금 보관을 중단했습니다')
        }
        return manualBackup(userData)
      },
      deleteBackups: (sources) => {
        if (!Array.isArray(sources) || sources.length > 10000) throw new Error('지울 백업을 다시 고르세요')
        return deleteBackups(userData, sources.map(String))
      },
      restoreChoices: () => restoreChoices(userData, restoreBlock(false)),
      // 출처·파일은 restore.ts가 백업 목록·출처 폴더와 다시 맞춰 본다
      scheduleRestore: (from, files) => scheduleRestore(userData, String(from), strList(files, 50), restoreBlock),
      cancelRestore: () => cancelRestore(userData),
      checkRestore: (from, files) => checkRestore(userData, String(from), strList(files, 50), restoreBlock),
      // "0.2.0 · abc1234 · 2026-10-12 13:05" (버전은 공개 배포 때만 올리므로 커밋·빌드 시각을 붙여 어느 판인지 보인다)
      version: () => versionText(app.getVersion(), buildInfo()),
      takeNotices: () => notices.take(),
    },
  }
}
