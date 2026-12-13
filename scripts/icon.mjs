// npm run icon: build/icon.svg로 앱 아이콘을 만든다 (build/icon.ico 16~256px, build/icon.png 1024px).
// 그림은 Electron 화면 엔진이 그린다 (따로 받는 도구 없음). ICO는 크기마다 PNG를 그대로 넣는다 (Windows Vista 이후 읽는다).
// 32px 이하는 SVG의 .detail(뒤 표지·제목 줄)을 빼고 돋보기를 굵게 그려 작아도 알아보게 한다.
// --preview <파일>: 작은 크기를 실제 크기·8배로 늘어놓은 확인용 그림 (커밋하지 않는다)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow } from 'electron'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const svg = fs.readFileSync(path.join(root, 'build', 'icon.svg'), 'utf8')
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
const PNG_SIZE = 1024
const SMALL = 32
const SMALL_CSS = '.detail{display:none}.ring{stroke-width:96px}.handle{stroke-width:128px}'
const previewAt = process.argv.indexOf('--preview')
const preview = previewAt > 0 ? path.resolve(process.argv[previewAt + 1]) : null

// Electron이 %APPDATA%에 기록 폴더를 만들지 않게 프로젝트 안의 임시 폴더(tests/.tmp, 커밋하지 않음)를 쓴다.
// 이 프로세스 안에서는 지우지 않는다: GPU·네트워크 하위 프로세스가 아직 파일을 잡고 있어 EPERM이 난다.
const profile = path.join(root, 'tests', '.tmp', 'icon-render')
app.setPath('userData', profile)
app.setPath('sessionData', profile)

// 어떤 오류도 오류 창(모달)을 띄우지 않고 기록만 하고 끝낸다 (다른 사람이 쓰는 화면에 뜨지 않게)
const fail = (e) => {
  console.error(e)
  app.exit(1)
}
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)

/** 화면 안에서 돈다: SVG를 그 크기로 그려 PNG data URL로 */
function rasterize(source, size, css) {
  return new Promise((resolve, reject) => {
    const sized = source.replace(/<svg([^>]*)>/, `<svg$1 width="${size}" height="${size}">${css ? `<style>${css}</style>` : ''}`)
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = size
      canvas.getContext('2d').drawImage(img, 0, 0, size, size)
      resolve(canvas.toDataURL('image/png'))
    }
    img.onerror = () => reject(new Error(`SVG를 그리지 못했습니다 (${size}px)`))
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sized)}`
  })
}

/** PNG들을 ICO 하나로: 머리(6바이트) + 크기마다 16바이트 목록 + PNG 데이터 */
function packIco(images) {
  const head = Buffer.alloc(6)
  head.writeUInt16LE(0, 0)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(images.length, 4)
  const dir = Buffer.alloc(16 * images.length)
  let offset = head.length + dir.length
  images.forEach(({ size, png }, i) => {
    const o = i * 16
    dir.writeUInt8(size >= 256 ? 0 : size, o) // 256은 0으로 적는다
    dir.writeUInt8(size >= 256 ? 0 : size, o + 1)
    dir.writeUInt16LE(1, o + 4) // 색 평면
    dir.writeUInt16LE(32, o + 6) // 색 깊이
    dir.writeUInt32LE(png.length, o + 8)
    dir.writeUInt32LE(offset, o + 12)
    offset += png.length
  })
  return Buffer.concat([head, dir, ...images.map((x) => x.png)])
}

/** 확인용: 작은 크기들을 어두운·밝은 바탕에 실제 크기와 8배(픽셀 그대로)로 */
function previewHtml(images) {
  const cell = ({ size, png }) => {
    const src = `data:image/png;base64,${png.toString('base64')}`
    const zoom = Math.min(8, Math.floor(256 / size))
    return `<div class="cell"><img src="${src}" width="${size}" height="${size}"><img class="zoom" src="${src}" width="${size * zoom}" height="${size * zoom}"><span>${size}px</span></div>`
  }
  const row = (bg) => `<div class="row" style="background:${bg}">${images.map(cell).join('')}</div>`
  return `<!doctype html><meta charset="utf-8"><style>body{margin:0;font:12px sans-serif;color:#888}.row{display:flex;gap:24px;padding:16px;align-items:flex-end}.cell{display:flex;flex-direction:column;gap:8px;align-items:center}.zoom{image-rendering:pixelated}</style>${row('#111317')}${row('#f3f3f3')}`
}

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({ show: false, width: 1600, height: 900, webPreferences: { sandbox: true } })
    await win.loadURL('data:text/html;charset=utf-8,<!doctype html><title>icon</title>')
    const render = async (size) => {
      const url = await win.webContents.executeJavaScript(`(${rasterize})(${JSON.stringify(svg)}, ${size}, ${JSON.stringify(size <= SMALL ? SMALL_CSS : '')})`)
      return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
    }
    const images = []
    for (const size of ICO_SIZES) images.push({ size, png: await render(size) })
    fs.writeFileSync(path.join(root, 'build', 'icon.ico'), packIco(images))
    fs.writeFileSync(path.join(root, 'build', 'icon.png'), await render(PNG_SIZE))
    console.log(`build/icon.ico (${ICO_SIZES.join('·')}px), build/icon.png (${PNG_SIZE}px)`)
    if (preview) {
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(previewHtml(images.filter((x) => x.size <= 64)))}`)
      await new Promise((r) => setTimeout(r, 300))
      fs.writeFileSync(preview, (await win.webContents.capturePage()).toPNG())
      console.log(preview)
    }
    app.exit(0)
  } catch (e) {
    fail(e)
  }
})
