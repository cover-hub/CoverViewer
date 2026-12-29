import fs from 'node:fs'
import path from 'node:path'
import type { BrowserWindow } from 'electron'
import type { CatalogStatus } from '../../src/shared/types'
import { IPC } from '../../src/shared/ipc'
import type { Send } from '../../src/main/ipc/register'
import type { fixture } from './fixture'

interface Context {
  win: BrowserWindow
  run: string
  name: string
  calls: { method: string; args: unknown[] }[]
  state: ReturnType<typeof fixture>['state']
  send: Send
  check(name: string, passed: boolean): void
}

export async function scenarios({ win, run, name, calls, state, send, check }: Context) {
  const firstCall = calls.length
  const js = async <T = boolean>(expression: string): Promise<T> => {
    try {
      return await win.webContents.executeJavaScript(expression)
    } catch (error) {
      throw new Error(`화면 조작 실패: ${expression}`, { cause: error })
    }
  }
  const until = async (expression: string) => {
    const end = Date.now() + 6000
    while (Date.now() < end) {
      if (await js(expression)) return
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error(`기다림 실패: ${expression}`)
  }
  const click = (selector: string) =>
    js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)throw Error('누를 수 없음: '+${JSON.stringify(selector)});e.click()})()`)
  const button = (selector: string, label: string) =>
    js(
      `(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.trim()===${JSON.stringify(label)});if(!e||e.disabled)throw Error('버튼 없음: '+${JSON.stringify(label)});e.click()})()`,
    )
  const input = (selector: string, value: string) =>
    js(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('입력 없음');Object.getOwnPropertyDescriptor(e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`,
    )
  const KEY_CODES = { Escape: 27, Enter: 13, f: 70, c: 67 }
  /** repeats: 누르고 있어 되풀이되는 keydown의 수 */
  const key = async (value: keyof typeof KEY_CODES, repeats = 0) => {
    // Chromium 입력 경로를 쓰되 OS 초점은 옮기지 않는다. Enter의 기본 버튼 동작도 포함한다.
    win.webContents.debugger.attach('1.3')
    try {
      const event = { key: value, code: value.length === 1 ? `Key${value.toUpperCase()}` : value, windowsVirtualKeyCode: KEY_CODES[value] }
      for (let i = 0; i <= repeats; i++) await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', autoRepeat: i > 0, ...event })
      await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
    } finally {
      win.webContents.debugger.detach()
    }
  }
  const count = (method: string) => calls.slice(firstCall).filter((c) => c.method === method).length
  const shot = async (label: string) => {
    await js(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))`)
    fs.writeFileSync(path.join(run, `${name}-${label}.png`), (await win.webContents.capturePage()).toPNG())
  }
  const roundTrip = async () => {
    // OS 초점을 옮기지 않고 앱이 받는 창 이벤트만 보낸다. 실제 플레이어는 띄우지 않는다.
    await js(`window.dispatchEvent(new FocusEvent('blur'));window.dispatchEvent(new FocusEvent('focus'))`)
  }
  const active = '.route:not(.route-hidden)'
  await until(`!!document.querySelector('${active} .searchbar input')`)
  await input(`${active} .searchbar input`, 'FLOW-001')
  // 검색 입력은 DOM으로 값을 넣었으므로 키의 대상도 명시한다.
  await js(`document.querySelector('${active} .searchbar input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`)
  await until(`document.querySelectorAll('${active} [data-card]').length===1`)
  check(
    '검색 요청·결과 한 장',
    calls.slice(firstCall).some((c) => c.method === 'search' && (c.args[0] as { text: string }).text === 'FLOW-001'),
  )
  // 작품 데이터 교체: 보이는 검색만 바로 다시 찾고, 쌓인(숨긴) 첫 화면은 다시 보일 때 찾는다
  const searchCalls = () => calls.slice(firstCall).filter((c) => c.method === 'search')
  const settle = async (want: number) => {
    const end = Date.now() + 6000
    while (Date.now() < end && searchCalls().length < want) await new Promise((resolve) => setTimeout(resolve, 50))
    // 늦게 오는 요청이 더 없는지 잠깐 더 본다
    await new Promise((resolve) => setTimeout(resolve, 400))
    return searchCalls().length
  }
  const beforeSwap = searchCalls().length
  const swapped: CatalogStatus = {
    ready: true,
    works: 2,
    actresses: 0,
    dumpDate: null,
    importedAt: 2,
    dbBytes: 0,
    job: null,
    latest: null,
    lastCheck: null,
    lastOk: null,
    checkFailed: null,
    updateAvailable: false,
  }
  send(IPC.catalog.onStatus, swapped)
  check('데이터 교체 때 보이는 검색만 다시 조회', (await settle(beforeSwap + 1)) === beforeSwap + 1 && (searchCalls().at(-1)?.args[0] as { text: string }).text === 'FLOW-001')
  await js(`window.dispatchEvent(new MouseEvent('mouseup',{button:3}))`)
  // 첫 화면은 합성 작품 두 편을 모두 보인다
  await until(`document.querySelectorAll('${active} [data-card]').length===2`)
  check('숨겼던 검색은 다시 보일 때 조회', (await settle(beforeSwap + 2)) === beforeSwap + 2 && (searchCalls().at(-1)?.args[0] as { text: string }).text === '')
  await js(`window.dispatchEvent(new MouseEvent('mouseup',{button:4}))`)
  await until(`document.querySelectorAll('${active} [data-card]').length===1 && !!document.querySelector('${active} [data-card="FLOW-001"]')`)

  await click(`${active} [data-card="FLOW-001"]`)
  await until(`!!document.querySelector('.viewer')`)
  if (!(await js(`!!document.querySelector('.viewer-panel')`))) await click('.viewer [title="작품 정보 (I)"]')
  await until(`!!document.querySelector('.viewer-panel textarea.note')`)
  check('상세 IPC·작품 표시', count('detail') > 0 && (await js(`document.querySelector('.viewer-panel').textContent.includes('합성 시험 작품 1')`)))
  await shot('viewer')

  let before = count('videos.play')
  await click('.viewer .own-play')
  await until(`document.body.textContent.includes('시험 재생 실패')`)
  await roundTrip()
  check('재생 실패 알림·평점 알림 제외', count('videos.play') === before + 1 && (await js(`!document.querySelector('.rating-after-play') && !!document.querySelector('.viewer')`)))
  state.playFails = false
  before = count('videos.play')
  await click('.viewer .own-play')
  await until(`!!document.querySelector('.viewer .own-play')`)
  await roundTrip()
  await until(`!!document.querySelector('.rating-after-play')`)
  check('재생 재시도 성공 뒤에만 평점 표시', count('videos.play') === before + 1)
  before = count('videos.setRating')
  await click('.rating-after-play button[aria-label="3점"]')
  await until(`document.querySelector('.rating-after-play .err')?.textContent.includes('시험 평점 잠금 실패')`)
  check(
    '평점 실패 뒤 같은 파일·재시도 버튼 유지',
    count('videos.setRating') === before + 1 &&
      (await js(
        `!document.querySelector('.rating-after-play button[aria-label="3점"]').disabled && document.querySelector('.rating-after-play').textContent.includes('FLOW-001')`,
      )),
  )
  await shot('rating-failed')
  state.ratingFails = false
  await click('.rating-after-play button[aria-label="3점"]')
  await until(`!document.querySelector('.rating-after-play')`)
  check(
    '평점 재시도 성공 뒤 알림 닫기·요청 대상 유지',
    count('videos.setRating') === before + 2 &&
      calls
        .filter((c) => c.method === 'videos.setRating')
        .slice(-2)
        .every((c) => JSON.stringify(c.args) === JSON.stringify([['123456abcdef'], 3])),
  )

  await input('.viewer textarea.note', '실패해도 남아야 하는 합성 메모')
  await key('Escape')
  await until(`document.querySelector('.viewer [role="alert"]')?.textContent.includes('메모를 저장하지 못했습니다')`)
  check(
    '메모 저장 실패 시 닫기 중단·초안 유지·저장 안 됨',
    !state.library.size && (await js(`document.querySelector('.viewer textarea.note').value==='실패해도 남아야 하는 합성 메모'`)),
  )
  await shot('note-failed')
  state.noteFails = false
  await button('.viewer button', '메모 다시 저장')
  await until(`!document.querySelector('.viewer [role="alert"]') && ![...document.querySelectorAll('.viewer button')].some(b=>b.textContent==='메모 다시 저장')`)
  check('메모 재시도 성공·초안 내용 보관', state.library.get('FLOW-001')?.note === '실패해도 남아야 하는 합성 메모')
  await key('Escape')
  await until(`!document.querySelector('.viewer')`)
  await click(`${active} [data-card="FLOW-001"]`)
  await until(`document.querySelector('.viewer textarea.note')?.value==='실패해도 남아야 하는 합성 메모'`)
  check('뷰어 다시 열어도 저장한 메모 표시', true)
  await input('.viewer textarea.note', '앱 종료 때 저장할 초점 있는 메모')
  await js(`document.querySelector('.viewer textarea.note').focus()`)
  state.noteFails = true
  let finished = count('app.finishTabState')
  send(IPC.app.onSaveTabState)
  await until(`document.querySelector('.viewer [role="alert"]')?.textContent.includes('메모를 저장하지 못했습니다')`)
  while (count('app.finishTabState') === finished) await new Promise((resolve) => setTimeout(resolve, 20))
  check(
    '종료 저장 실패 응답·초점 있는 초안 유지',
    calls.at(-1)?.args[1] === false && (await js(`document.querySelector('.viewer textarea.note').value==='앱 종료 때 저장할 초점 있는 메모'`)),
  )
  await shot('quit-note-failed')
  state.noteFails = false
  finished = count('app.finishTabState')
  send(IPC.app.onSaveTabState)
  await until(`![...document.querySelectorAll('.viewer button')].some(b=>b.textContent==='메모 다시 저장')`)
  while (count('app.finishTabState') === finished) await new Promise((resolve) => setTimeout(resolve, 20))
  check(
    '종료 재시도는 메모 저장 뒤 성공 응답',
    state.library.get('FLOW-001')?.note === '앱 종료 때 저장할 초점 있는 메모' && calls.filter((c) => c.method === 'app.finishTabState').at(-1)?.args[1] === true,
  )
  await shot('quit-note-saved')
  await js(`document.querySelector('.viewer textarea.note').blur()`)

  // 뷰어를 연 채 작품 데이터가 바뀌면 작품 번호가 밀린다: 두 작품의 번호를 맞바꾼 새 데이터
  const patches = () => calls.slice(firstCall).filter((c) => c.method === 'library.patch')
  const renumber = (importedAt: number) => {
    const [a, b] = state.works
    ;[a.id, b.id] = [b.id, a.id]
    send(IPC.catalog.onStatus, { ...swapped, importedAt })
  }
  const panelText = `document.querySelector('.viewer-panel').textContent`
  renumber(3)
  await until(`document.querySelector('.viewer-stage img')?.src.startsWith('cimg://work/2')`)
  await until(`${panelText}.includes('합성 시험 작품 1')`)
  check('데이터 교체 뒤 뷰어가 품번으로 번호를 다시 찾음', count('byCodes') > 0 && (await js(`!${panelText}.includes('합성 시험 작품 2')`)))
  const beforeKeys = patches().length
  await key('f', 5)
  await new Promise((resolve) => setTimeout(resolve, 300))
  check(
    'F를 누르고 있어도 한 번만, 옳은 제목으로 저장',
    patches().length === beforeKeys + 1 &&
      patches().at(-1)?.args[0] === 'FLOW-001' &&
      (patches().at(-1)?.args[1] as { title: string; favorite: boolean }).title === '합성 시험 작품 1' &&
      state.library.get('FLOW-001')?.favorite === true,
  )
  await key('f')
  await until(`!document.querySelector('.viewer [title="즐겨찾기 (F)"].on')`)
  renumber(4)
  await until(`document.querySelector('.viewer-stage img')?.src.startsWith('cimg://work/1')`)

  await key('Escape')
  await until(`!document.querySelector('.viewer')`)

  await button('.sidebar .nav-btn', '내 영상')
  await until(`!!document.querySelector('${active} [data-card="FLOW-001"]')`)
  check(
    '내 영상 조건 버튼이 창 너비 안에 모두 보임',
    await js(`(() => {
    const bar=document.querySelector('${active} .video-works-filters');
    return !!bar && [...bar.querySelectorAll('.seg-group.sub button')].every(b=>{const r=b.getBoundingClientRect();return r.left>=bar.getBoundingClientRect().left-1 && r.right<=innerWidth-1});
  })()`),
  )
  await shot('video-filters')

  await js(`document.querySelector('${active} [data-card="FLOW-001"]').dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true}))`)
  await until(`!!document.querySelector('${active} .pick-bar')`)
  await button(`${active} .pick-bar button`, '옮기기')
  await button('.move-roots button', '시험 대상 폴더')
  await until(`!!document.querySelector('.move-foot button.primary:not(:disabled)')`)
  check('가짜 옮기기 계획만 요청', count('videos.movePlan') > 0 && count('videos.move') === 0)
  await click('.move-foot button.primary')
  await until(`!!document.querySelector('.app-confirm')`)
  check(
    '옮기기 실행 전 원본 경고·취소 기본 초점',
    await js(`document.querySelector('.app-confirm-body').textContent.includes('원본') && document.activeElement.dataset.confirm==='cancel'`),
  )
  check(
    '작은 창에서도 확인 버튼·본문 표시',
    await js(
      `(()=>{const b=document.querySelector('[data-confirm="cancel"]').getBoundingClientRect();const d=document.querySelector('.app-confirm');return b.top>=0&&b.bottom<=innerHeight&&d.scrollWidth<=d.clientWidth})()`,
    ),
  )
  await shot('move-confirm')
  await key('Enter')
  await until(`!document.querySelector('.app-confirm')`)
  check('기본 취소 초점 Enter로도 실행 요청 없음', count('videos.move') === 0)
  await click('.move-foot button.primary')
  await until(`!!document.querySelector('.app-confirm')`)
  await key('Escape')
  await until(`!document.querySelector('.app-confirm')`)
  check('확인 Esc 뒤 옮기기 창 유지·실행 요청 없음', count('videos.move') === 0 && (await js(`!!document.querySelector('.move-dialog')`)))
  await click('.move-head button[title="닫기 (Esc)"]')
  await until(`!document.querySelector('.move-dialog')`)
  check('옮기기 창 닫기 뒤 실행·취소 작업 요청 없음', count('videos.move') === 0 && count('videos.cancelMove') === 0)

  await button(`${active} button`, '폴더별')
  await until(`!!document.querySelector('${active} .browse-main')`)
  // 폴더별 보기: 빈 곳에서 끌어 범위로 고르기 → 고른 카드를 왼쪽 나무의 다른 영상 폴더에 놓으면 그 폴더로 옮기기 창 (실행 요청 없음)
  const card = `${active} .browse-main [data-card="FLOW-001"]`
  await until(`!!document.querySelector('${card}[draggable="true"]')`)
  await js(`(()=>{
    const main=document.querySelector('${active} .browse-main');
    const r=document.querySelector('${card}').getBoundingClientRect();
    const at=(type,x,y,el)=>el.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,button:0,pointerId:1,clientX:x,clientY:y}));
    at('pointerdown',r.left-4,r.top-4,main);
    at('pointermove',r.left+10,r.top+10,window);
    at('pointermove',r.left+r.width/2,r.top+r.height/2,window);
  })()`)
  await until(`!!document.querySelector('${active} .box-pick') && !!document.querySelector('${card}.picked')`)
  await shot('box-pick')
  await js(`window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1}))`)
  await until(`!document.querySelector('${active} .box-pick') && !!document.querySelector('${active} .browse-main .pick-bar')`)
  check('빈 곳에서 끌어 범위로 고르면 카드가 골라지고 고른 것 막대가 보임', await js(`!!document.querySelector('${card}.picked')`))
  const plans = count('videos.movePlan')
  // 앱 전체의 놓기 막기(main.tsx)가 모든 dragover를 막으므로 놓을 수 있는지는 칸 표시로 본다
  const row = (label: string) => `[...document.querySelectorAll('${active} .browse-tree .tree-row')].find(r=>r.textContent.includes('${label}'))`
  const drag = (type: string, target: string) => js(`${target}.dispatchEvent(new DragEvent('${type}',{bubbles:true,cancelable:true,dataTransfer:window.__flowDt}))`)
  await js(`(()=>{window.__flowDt=new DataTransfer();return true})()`)
  await drag('dragstart', `document.querySelector('${card}')`)
  await drag('dragover', row('시험 원본 폴더'))
  await until(`${row('시험 원본 폴더')}.classList.contains('drop-no')`)
  check('같은 폴더에는 놓을 수 없다고 표시', await js(`${row('시험 원본 폴더')}.textContent.includes('이미 이 폴더')`))
  await drag('dragover', row('시험 대상 폴더'))
  await until(`${row('시험 대상 폴더')}.classList.contains('drop-ok') && !${row('시험 원본 폴더')}.classList.contains('drop-no')`)
  await shot('drag-over')
  await drag('drop', row('시험 대상 폴더'))
  await drag('dragend', `document.querySelector('${card}')`)
  await until(`!!document.querySelector('.move-foot button.primary:not(:disabled)')`)
  check(
    '놓은 폴더가 옮길 곳으로 정해져 계획만 요청',
    count('videos.movePlan') > plans &&
      count('videos.move') === 0 &&
      (calls.filter((c) => c.method === 'videos.movePlan').at(-1)?.args[0] as { root?: string } | undefined)?.root === 'target',
  )
  await shot('drag-move')
  await click('.move-head button[title="닫기 (Esc)"]')
  await until(`!document.querySelector('.move-dialog')`)
  await button(`${active} .browse-main .pick-bar button`, '고르기 풀기')
  await until(`!document.querySelector('${active} .browse-main .pick-bar')`)
  check('끌어 옮기기는 옮기기 실행 요청을 보내지 않음', count('videos.move') === 0)
  await button(`${active} .browse-main button`, '품번 이름으로')
  await until(`!!document.querySelector('.app-confirm-details button')`)
  check(
    '품번 이름 확인은 취소 기본 초점·꼬리표 안내·목록 접힘',
    await js(
      `document.activeElement.dataset.confirm==='cancel' && document.querySelector('.app-confirm-body').textContent.includes('UC·LTX·자막·-C·4K') && !document.querySelector('#app-confirm-list')`,
    ),
  )
  await js(`document.querySelector('.app-confirm-details button').focus()`)
  await key('Enter')
  await until(`!!document.querySelector('#app-confirm-list')`)
  check(
    'Enter로 전체 목록 펼치기는 실행하지 않고 이번·다음·건너뜀 모두 표시',
    count('videos.codeNames') === 0 &&
      (await js(
        `(()=>{const t=document.querySelector('#app-confirm-list').textContent;return t.includes('이번에 바꿈 → FLOW-001 UC.mp4')&&t.includes('다음 묶음 → FLOW-002.mp4')&&t.includes('그대로 — 품번 없음')})()`,
      )),
  )
  check(
    '작은 창에서도 전체 목록·취소 버튼 가로 넘침 없음',
    await js(
      `(()=>{const b=document.querySelector('[data-confirm="cancel"]').getBoundingClientRect();const d=document.querySelector('.app-confirm');return b.top>=0&&b.bottom<=innerHeight&&d.scrollWidth<=d.clientWidth})()`,
    ),
  )
  await js(`document.querySelector('#app-confirm-list').scrollIntoView({block:'end'})`)
  await shot('codename-list')
  await key('Escape')
  await until(`!document.querySelector('.app-confirm')`)
  check('전체 목록 Esc 취소 뒤 이름 변경 요청 없음', count('videos.codeNames') === 0)
  // 휴지통 예약: 내 영상 위쪽에 보이고, 취소하면 사라진다 (휴지통 보내기를 요청하지 않는다)
  state.listing.pendingTrash = ['FLOW-001.mp4', `${'아주 긴 이름의 영상 파일입니다 '.repeat(12)}.mp4`].map((name, i) => ({
    id: `pending-${i}`,
    name,
    path: path.join(run, 'source', name),
    at: Date.now(),
  }))
  send(IPC.videos.onListing, state.listing)
  await until(`document.querySelectorAll('${active} .pending-trash li').length===2`)
  check(
    '휴지통 예약 목록이 취소 단추와 함께 보이고 긴 이름이 넘치지 않음',
    await js(
      `(()=>{const b=document.querySelector('${active} .pending-trash');return b.scrollWidth<=b.clientWidth&&b.querySelectorAll('li button').length===2&&b.textContent.includes('파일 2개')})()`,
    ),
  )
  await shot('pending-trash')
  await click(`${active} .pending-trash li button`)
  await until(`document.querySelector('${active} .pending-trash li button')?.disabled===false`)
  send(IPC.videos.onListing, state.listing)
  await until(`document.querySelectorAll('${active} .pending-trash li').length===1`)
  check('예약 하나만 취소하고 휴지통 보내기는 요청하지 않음', count('videos.cancelTrash') === 1 && count('videos.trash') === 0)
  state.listing.pendingTrash = []
  send(IPC.videos.onListing, state.listing)
  await until(`!document.querySelector('${active} .pending-trash')`)
  state.listing.pendingDedupe = { keep: path.join(run, 'source', 'FLOW-001.mp4'), staged: path.join(run, 'target', 'FLOW-001.cv-abc123.tmp'), copied: false, at: 1 }
  state.listing.dedupeToken = 'a'.repeat(64)
  send(IPC.videos.onListing, state.listing)
  await button(`${active} button`, '되돌리기 기록')
  await button(`${active} button`, '중복 정리 기록 보기')
  await until(`!!document.querySelector('${active} .dup-recovery')`)
  check(
    '미완료 중복 정리 경로와 재시작 안내가 정리 기록에 유지됨',
    await js(`(()=>{const t=document.querySelector('${active} .dup-recovery').textContent;return t.includes('FLOW-001.cv-abc123.tmp')&&t.includes('다시 켜면')})()`),
  )
  await shot('dedupe-recovery')
  check('미완료 중복 정리 표시는 파일 작업을 요청하지 않음', count('videos.dedupe') === 0 && count('videos.trash') === 0)
  await click(`${active} .dup-pending button`)
  await until(`!!document.querySelector('.app-confirm')`)
  check(
    '정리 기록 해제는 취소 기본 초점과 파일 보존·위치 안내를 보인다',
    await js(
      `document.activeElement.dataset.confirm==='cancel' && document.querySelector('.app-confirm-body').textContent.includes('이름을 바꾸지 않습니다') && document.querySelector('.app-confirm-body').textContent.includes('FLOW-001.cv-abc123.tmp')`,
    ),
  )
  await shot('dedupe-discard-confirm')
  await key('Enter')
  await until(`!document.querySelector('.app-confirm')`)
  check('정리 기록 해제 기본 Enter 취소는 요청을 보내지 않음', count('videos.discardDedupeJournal') === 0)
  await click(`${active} .dup-pending button`)
  await until(`!!document.querySelector('.app-confirm')`)
  await key('Escape')
  await until(`!document.querySelector('.app-confirm')`)
  check('정리 기록 해제 Esc 취소는 요청을 보내지 않음', count('videos.discardDedupeJournal') === 0)
  await click(`${active} .dup-pending button`)
  await until(`!!document.querySelector('.app-confirm')`)
  state.listing.pendingDedupe = { ...state.listing.pendingDedupe!, at: 2 }
  state.listing.dedupeToken = 'b'.repeat(64)
  send(IPC.videos.onListing, state.listing)
  await until(`!document.querySelector('.app-confirm')`)
  check('확인 중 기록이 바뀌면 이전 확인을 취소함', count('videos.discardDedupeJournal') === 0)
  await click(`${active} .dup-pending button`)
  await until(`!!document.querySelector('.app-confirm')`)
  await click('[data-confirm="accept"]')
  await until(`document.body.textContent.includes('중복 정리 진행 기록만 버렸습니다')`)
  send(IPC.videos.onListing, state.listing)
  await until(`!document.querySelector('${active} .dup-pending') && !!document.querySelector('${active} .dup-archives')`)
  await click(`${active} .dup-archives summary`)
  check(
    '확인한 기록 하나만 해제하고 임시 파일 위치는 화면에 보관함',
    count('videos.discardDedupeJournal') === 1 &&
      calls.find((c) => c.method === 'videos.discardDedupeJournal')?.args[0] === 'b'.repeat(64) &&
      (await js(`document.querySelector('${active} .dup-archives').textContent.includes('FLOW-001.cv-abc123.tmp')`)),
  )
  check('기록만 버리기는 정리·휴지통·옮기기 요청을 보내지 않음', count('videos.dedupe') === 0 && count('videos.trash') === 0 && count('videos.move') === 0)
  await shot('dedupe-discarded')
  await until(`!document.querySelector('.toast')`)
  await button('.sidebar button', '검색')
  check('저장한 검색은 접혀 있고 보일 것이 없으면 줄도 없음', await js(`!document.querySelector('${active} .saved-searches')`))
  await button(`${active} .toolbar button`, '저장한 검색')
  await until(`!!document.querySelector('${active} input[aria-label="저장할 검색 이름"]')`)
  await input(`${active} input[aria-label="저장할 검색 이름"]`, '시험 검색 알림')
  await button(`${active} .saved-searches button`, '검색 저장')
  await until(`document.querySelector('${active} select[aria-label="저장한 검색"]').value==='시험 검색 알림'`)
  await click(`${active} input[aria-label="저장 검색 새 결과 알림"]`)
  await until(`document.querySelector('${active} input[aria-label="저장 검색 새 결과 알림"]').checked`)
  check('저장 검색을 골라 알림을 켜며 기존 결과는 새 결과로 표시하지 않음', count('savedSearches.setAlert') === 1 && state.alerts[0]?.fresh.length === 0)
  check(
    '작은 창에서도 검색 알림 체크박스와 글이 한 줄로 표시됨',
    await js(
      `(()=>{const e=document.querySelector('${active} .search-alert-toggle');const b=e.querySelector('input').getBoundingClientRect();return b.width<30&&e.getBoundingClientRect().height<40})()`,
    ),
  )
  state.alerts = [{ name: '시험 검색 알림', fresh: ['FLOW-002'], at: 2, error: null }]
  send(IPC.savedSearches.onChanged)
  await until(`document.querySelector('.sidebar .nav-count[title="저장 검색의 새 결과 1편"]')`)
  await button(`${active} .toolbar button`, '저장한 검색')
  await until(`!document.querySelector('${active} input[aria-label="저장할 검색 이름"]')`)
  check('접어도 새 결과 단추는 남음', await js(`document.querySelector('${active} .saved-searches').textContent.includes('새 결과 1편')`))
  await button(`${active} .saved-searches button`, '시험 검색 알림 · 새 결과 1편')
  await until(`document.querySelectorAll('${active} .saved-search-news [data-card]').length===1`)
  check(
    '알림의 새 결과만 열고 읽음 처리는 별도 버튼으로 함',
    count('savedSearches.seenAlerts') === 0 && (await js(`document.querySelector('${active} .saved-search-news').textContent.includes('FLOW-002')`)),
  )
  await until(`!document.querySelector('.toast')`)
  await shot('search-alerts')
  await button(`${active} .saved-searches button`, '“시험 검색 알림” 새 결과 확인함')
  await until(`!document.querySelector('${active} .saved-search-news')`)
  check('새 결과 확인함은 해당 알림만 확인 처리', count('savedSearches.seenAlerts') === 1)
  send(IPC.savedSearches.onChanged)
  await button('.sidebar button', '내 영상')
  await button(`${active} .toolbar button`, '자막 전달')
  await until(`document.querySelector('${active} .subtitle-history')?.textContent.includes('자막 기다림')`)
  state.subtitleFound = true
  await button(`${active} .subtitle-history button`, '자막 다시 확인')
  await until(`document.querySelector('${active} .subtitle-history')?.textContent.includes('처음 자막 발견')`)
  check('자막 전달 내역은 발견 여부를 새로 읽으며 재전송하지 않음', count('videos.makeSubtitles') === 0 && count('videos.subtitleHistory') >= 2)
  await shot('subtitle-history')
  // 정리 후보: 평점·재생 기록 없이 오래된 작품을 점수·크기와 함께 보이고, 보기만 해서는 아무것도 보내지 않는다
  await button(`${active} .toolbar button`, '정리 후보')
  await until(`document.querySelector('${active} [data-card="FLOW-001"] .card-note')?.textContent.includes('취향 12')`)
  check(
    '정리 후보는 점수와 받은 때를 보이고 휴지통 요청은 하지 않음',
    count('ownedTaste') >= 1 && count('videos.trash') === 0 && (await js(`document.querySelector('${active} .card-note').textContent.includes('에 받음')`)),
  )
  check(
    '카드의 재생 표시는 화질만 보이고 파일 이름은 마우스를 올릴 때 보임',
    await js(`(()=>{const b=document.querySelector('${active} [data-card="FLOW-001"] .own-badge');return b.textContent.trim()==='1080p'&&b.title.includes('FLOW-001.mp4')})()`),
  )
  // 설정에서 고른 글로 바뀐다 (파일 이름만)
  await button('.sidebar button', '설정')
  await until(`document.querySelector('${active}')?.textContent.includes('카드 재생 버튼')`)
  const labelBox = (text: string) =>
    `[...[...document.querySelectorAll('${active} .row')].find(r=>r.firstElementChild?.textContent==='카드 재생 버튼').querySelectorAll('label.check')].find(l=>l.textContent==='${text}').querySelector('input')`
  await js(`${labelBox('화질')}.click()`)
  await until(`!${labelBox('화질')}.checked`)
  await js(`${labelBox('파일 이름')}.click()`)
  await until(`${labelBox('파일 이름')}.checked`)
  await js(`${labelBox('파일 이름')}.scrollIntoView({block:'center'})`)
  await shot('play-label-settings')
  await button('.sidebar button', '내 영상')
  await until(`document.querySelector('${active} [data-card="FLOW-001"] .own-badge')?.textContent.trim()==='FLOW-001.mp4'`)
  check('카드 재생 버튼을 파일 이름으로 바꾸면 카드에 바로 보임', true)
  await shot('cleanup')
  // 다음 창 크기의 시험이 기본값(화질만)에서 시작하게 되돌린다
  await js(`window.api.settings.set({playLabel:['quality']}).then(()=>true)`)
  // 재생 뒤 알림의 배우 폴더: 그 배우의 폴더가 있을 때만 보이고, 옮기기 창을 그 폴더로 열기만 한다
  state.listing.files.push({
    ...state.listing.files[0],
    id: 'abcdef123456',
    root: 'target',
    rel: '합성 배우\\FLOW-002.mp4',
    name: 'FLOW-002.mp4',
    dir: '합성 배우',
    code: 'FLOW-002',
  })
  send(IPC.videos.onListing, state.listing)
  await until(`!!document.querySelector('${active} [data-card="FLOW-002"]')`)
  await click(`${active} [data-card="FLOW-001"] .own-badge`)
  await roundTrip()
  await until(`[...document.querySelectorAll('.rating-after-play button')].some(b=>b.textContent.includes('배우 폴더로 옮기기'))`)
  check('재생 뒤 알림의 단추가 알림 안에 모두 보임', await js(`(()=>{const a=document.querySelector('.rating-after-play');return a.scrollWidth<=a.clientWidth})()`))
  await shot('after-play-move')
  await button('.rating-after-play button', '배우 폴더로 옮기기')
  await until(`!!document.querySelector('.move-foot button.primary:not(:disabled)')`)
  const asked = calls.filter((c) => c.method === 'videos.movePlan').at(-1)?.args[0] as { ids: string[]; root: string; dir: string }
  check(
    '옮길 곳이 배우 폴더로 정해지고 옮기기는 요청하지 않음',
    JSON.stringify(asked) === JSON.stringify({ ids: ['123456abcdef'], root: 'target', dir: '합성 배우' }) && count('videos.move') === 0,
  )
  await click('.move-head button[title="닫기 (Esc)"]')
  await until(`!document.querySelector('.move-dialog') && !!document.querySelector('.rating-after-play')`)
  await click('.rating-after-play button[aria-label="평점 알림 닫기"]')
  state.listing.files.pop()
  send(IPC.videos.onListing, state.listing)
  await button('.sidebar button', '설정')
  await until(`!!document.querySelector('${active} .backup-manager')`)
  await button(`${active} .backup-manager button`, '되살리기…')
  await until(`!!document.querySelector('${active} .restore-files input[type="checkbox"]')`)
  await click(`${active} .restore-files input[type="checkbox"]`)
  await button(`${active} .restore-box button`, '복원 사전 점검 (1개)')
  await until(`document.querySelector('${active} .restore-box')?.textContent.includes('사전 점검 통과')`)
  check('복원 사전 점검은 선택한 파일만 요청하고 예약하지 않음', count('app.checkRestore') === 1 && count('app.scheduleRestore') === 0 && count('app.cancelRestore') === 0)
  state.checkFails = true
  await button(`${active} .restore-box button`, '복원 사전 점검 (1개)')
  await until(`document.querySelector('${active} .restore-box')?.textContent.includes('시험 백업 형식 오류')`)
  check(
    '백업 점검 실패는 파일별 이유를 보이며 예약 버튼을 막음',
    count('app.checkRestore') === 2 && count('app.scheduleRestore') === 0 && (await js(`document.querySelector('${active} .restore-box button.primary').disabled`)),
  )
  await js(`document.querySelector('${active} .restore-box').scrollIntoView({block:'center'})`)
  await shot('restore-check')
  await click(`${active} .restore-files input[type="checkbox"]`)
  check('점검 대상 선택을 바꾸면 이전 결과를 숨김', await js(`!document.querySelector('${active} .restore-box').textContent.includes('시험 백업 형식 오류')`))
  check('화면 오류·가로 넘침 없음', await js(`window.__flowErrors.length===0 && document.documentElement.scrollWidth<=innerWidth`))
  check('시험 창이 OS 입력 초점을 받지 않음', !win.isFocused() && !win.isFocusable())
  await shot('final')
}
