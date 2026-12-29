// 데이터 폴더(CoverViewer\data) 안의 파일·폴더 이름 표. 기록 파일 이름은 여기에만 쓴다.
// 앱 시작(index.ts·stores.ts)·백업(backup.ts)·폴더 열기(ipc/app.ts)가 같은 표를 보므로, 이름을 바꿔도 백업에서 조용히 빠지지 않는다.
// 경로는 데이터 폴더 기준이고 '/'로 적는다 (path.join이 Windows에서 '\'로 바꾼다).

/** 내 영상 폴더(data\videos)의 이름 */
const VIDEOS_DIR = 'videos'

/**
 * 내 영상 폴더(data\videos) 안의 파일·폴더 이름. 내 영상 코드(videos/*.ts)는 폴더(deps.dir)만 받아 이 이름을 붙여 연다.
 * 이름은 여기 한곳에서만 정의하고, 아래 DATA의 videos*·played·plays·thumbsDir 등은 이 값으로 만든다 (백업 표와 코드가 어긋날 수 없다).
 */
export const VIDEO_FILES = {
  state: 'videos.json', // 폴더·규칙·직접 정한 품번·이름 바꾼 기록·정리·옮긴 기록·설정
  index: 'index.json', // 마지막으로 훑은 목록
  played: 'played.json', // 재생 기록 (열쇠마다 마지막 재생·횟수)
  plays: 'plays.jsonl', // 재생 로그 (재생할 때마다 한 줄)
  potplayer: 'potplayer.json', // PotPlayer에서 바로 연 재생 (PotPlayer 레지스트리 목록을 읽어 알아낸 것, videos/potplayer.ts)
  trashed: 'trashed.json', // 휴지통으로 보낸 작품 (품번마다 보낸 때·그때 평점, videos/trashed.ts)
  potplayerRead: 'potplayer-read.reg', // PotPlayer 레지스트리 목록을 reg export로 받는 임시 파일 (읽고 바로 지운다)
  media: 'media.json', // 영상 정보 (해상도·길이 …)
  thumbs: 'thumbs.json', // 썸네일 정보
  thumbsDir: 'thumbs', // 썸네일 jpg
  playlistsDir: 'playlists', // 이어서 재생하는 재생목록(.m3u8)
  autoSubtitleDir: 'autosubtitle', // 자막 만들기로 넘기는 파일
  subtitleHistory: 'subtitle-history.json', // 자막 전달 요청과 처음 자막을 발견한 시각
} as const

/** 내 영상 폴더 안의 이름을 데이터 폴더 기준 경로로 */
const inVideos = <K extends keyof typeof VIDEO_FILES>(k: K) => `${VIDEOS_DIR}/${VIDEO_FILES[k]}` as const

export const DATA = {
  // ---------- 손으로 쌓은 기록 (하루 한 번 백업한다) ----------
  library: 'library.json', // 즐겨찾기·확인·메모
  history: 'history.json', // 본 작품
  searches: 'searches.json', // 최근 검색
  savedSearches: 'saved-searches.json', // 이름 붙여 저장한 검색 조건
  searchAlerts: 'search-alerts.json', // 고른 저장 검색의 기준 결과·미확인 새 결과
  workLists: 'work-lists.json', // 보관함 › 내 목록 (이름 붙인 작품 목록과 손으로 정한 순서)
  names: 'names-ko.json', // 고친 한글 이름
  terms: 'ko-terms.json', // 내 용어집 (제목 번역 때 바꿔 넣을 원문 → 한국어)
  follows: 'follows.json', // 팔로우한 배우·시리즈·감독·레이블
  settings: 'settings.json',
  tabState: 'tabs.json', // 탭마다 하던 검색·필터·정렬·쪽·위치와 마지막 화면
  security: 'security.json', // PIN (해시)
  coverOverrides: 'cover-overrides.json', // 직접 지정한 표지 주소
  videos: inVideos('state'), // 내 영상 폴더·직접 정한 품번·이름 바꾼 기록
  played: inVideos('played'), // 내 영상 재생 기록
  plays: inVideos('plays'), // 내 영상 재생 로그 (재생할 때마다 한 줄)
  potplayer: inVideos('potplayer'), // 내 영상: PotPlayer에서 바로 연 재생 (날짜는 앱이 알아챈 때라 다시 만들 수 없다)
  trashed: inVideos('trashed'), // 내 영상: 휴지통으로 보낸 작품 (추천에서 빼고 카드에 "보고 버림"을 보인다)
  manualTitles: 'translate/manual-titles.json', // 직접 고친 번역 제목 (번역 DB titles.db는 다시 만들 수 있어 사본을 따로 둔다)
  operations: 'operations.json', // 중요한 작업 결과 (화면에는 최근 1000건)
  subtitleHistory: inVideos('subtitleHistory'), // AutoSubtitle 전달 내역 (최근 파일 1000개)

  // ---------- 다시 만들 수 있거나 잃어도 괜찮은 기록 ----------
  coverFound: 'cover-found.json', // 찾아낸 표지 주소
  catalogState: 'catalog-state.json', // 새 데이터 확인 시각·최신 덤프·실패한 확인을 다시 물을 때 (catalog/checkSchedule.ts)
  catalogWatch: 'catalog-watch.json', // 관심 작품 정보 변경: 업데이트 직전 관심 작품의 작은 사본과 마지막으로 견준 결과 (catalog/watch.ts, 잃어도 알림 하나만 사라진다)
  picks: 'picks.json', // 추천 › 새 작품을 마지막으로 본 상태
  torrents: 'torrents.json', // 받은 토렌트 폴더를 읽은 결과 (파일은 읽기만, 다시 만들 수 있음)
  window: 'window.json', // 창 위치·크기
  videoIndex: inVideos('index'), // 내 영상: 마지막으로 훑은 목록 (다시 훑으면 만들어진다)
  videoMedia: inVideos('media'), // 내 영상: 영상 정보 (ffprobe로 다시 읽는다)
  videoThumbs: inVideos('thumbs'), // 내 영상: 썸네일 정보 (jpg는 thumbsDir)
  appLog: 'logs/app.log', // 시작 실패·처리하지 못한 오류 (appLog.ts, 100MB를 넘으면 app.log.1로 한 번 돌린다: 소유자 결정 2026-10-12)
  videosLog: 'logs/videos.log', // 내 영상: 원본을 지운 것·끊긴 작업을 되찾은 것·기록만 버린 것 (videos/service.ts, 500MB를 넘으면 .1로 돌린다: 소유자 결정 2026-10-12, 원본을 지운 기록이 사라지지 않게)
  updateLog: 'logs/update.log', // 새 판으로 바꾼 기록 (update.ts가 시작 줄 "지금 판 → 새 판"을 쓸 때 app.log와 같은 상한(100MB)으로 돌리고, 띄운 PowerShell 스크립트가 결과 줄을 잇는다)
  searchTranslations: 'translate/searches-ja.json', // 한글 제목 검색어 → 일본어 (로컬 모델의 답, 다시 만들 수 있음)
  searchLog: 'logs/search.log', // 한글 제목 검색: 원래 검색어·일본어 번역·맞은 수 (appendLog, 기본 100MB)
  operationJournal: 'logs/operations.log', // 작업 결과 원문 (appendLog, 기본 100MB)

  // ---------- 폴더 ----------
  catalogDir: 'catalog', // 작품 데이터 (SQLite)
  coversDir: 'covers', // 표지 캐시. 'cache'는 Windows에서 Chromium의 Cache 폴더와 같은 폴더가 된다
  translateDir: 'translate', // 번역한 제목(titles.db)·번역 서버 파일
  videosDir: VIDEOS_DIR, // 내 영상 기록 (videos.json·index.json·played.json …)
  thumbsDir: inVideos('thumbsDir'), // 내 영상 썸네일 jpg
  playlistsDir: inVideos('playlistsDir'), // 이어서 재생하는 재생목록
  autoSubtitleDir: inVideos('autoSubtitleDir'), // 자막 만들기로 넘기는 파일
  backupDir: 'backup', // 하루 한 번 백업 (backup\날짜)
  monthlyBackupDir: 'backup/monthly', // 그달 처음 켤 때의 보관본 (자동으로 지우지 않음)
  manualBackupDir: 'backup/manual', // 지금 기록 보관 (시각별)
  restoreRequest: 'backup/restore-request.json', // 다음에 켤 때 되살릴 백업과 파일 (restore.ts, 켤 때 적용하고 지운다)
  beforeRestoreDir: 'backup/before-restore', // 되살리기 전 파일을 옆에 보관 (before-restore\시각, 자동으로 지우지 않는다)
  logsDir: 'logs', // app.log·videos.log·update.log·search.log
  updateDir: 'update', // 새 판으로 바꿔 끼우는 스크립트
} as const

/** 하루 한 번 백업하는 파일 (데이터 폴더 기준). 캐시·작품 데이터·번역(titles.db)처럼 다시 만들 수 있는 것은 넣지 않는다 (직접 고친 제목의 사본만 넣는다). */
export const BACKUP_FILES: readonly string[] = [
  DATA.library,
  DATA.history,
  DATA.searches,
  DATA.savedSearches,
  DATA.searchAlerts,
  DATA.workLists,
  DATA.names,
  DATA.terms,
  DATA.follows,
  DATA.settings,
  DATA.tabState,
  DATA.security,
  DATA.coverOverrides,
  DATA.videos,
  DATA.played,
  DATA.plays,
  DATA.potplayer,
  DATA.trashed,
  DATA.manualTitles,
  DATA.operations,
  DATA.subtitleHistory,
]
