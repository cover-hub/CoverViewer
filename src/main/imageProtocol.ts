// 이미지 프로토콜 (화면의 <img>가 쓴다):
//   cimg://work/<작품 번호>   작품 표지
//   cimg://code/<품번>        데이터에 없는 품번의 표지 (ShowCover 규칙으로 찾기)
//   cimg://url/<주소>         DMM 이미지 서버의 그림 (배우 사진, 샘플 이미지)
//   cimg://thumb/<파일 번호>   내 영상의 장면 썸네일 (data\videos\thumbs)
import { protocol } from 'electron'
import { IMAGE_HOSTS, IMG_SCHEME } from '@shared/constants'
import type { CoverHit, CoverResolver } from './covers'
import { MIME } from './imageSize'

/** 앱이 준비되기 전에 불러야 한다 */
export function registerImageScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: IMG_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])
}

const imageResponse = (hit: Pick<CoverHit, 'data' | 'type'>) =>
  new Response(hit.data as unknown as BodyInit, { headers: { 'Content-Type': MIME[hit.type], 'Cache-Control': 'max-age=3600' } })

/** thumb: 내 영상 썸네일 jpg (없으면 null·undefined. 메인 스레드를 막지 않게 비동기로 읽는다) */
export function handleImageProtocol(resolver: CoverResolver, thumb: (id: string) => Promise<Buffer | null> | null | undefined): void {
  protocol.handle(IMG_SCHEME, async (req) => {
    try {
      const u = new URL(req.url)
      const arg = decodeURIComponent(u.pathname.replace(/^\/+/, ''))
      const force = u.searchParams.has('r')
      switch (u.hostname) {
        case 'work':
          return imageResponse(await resolver.forWork(Number(arg), force))
        case 'code':
          return imageResponse(await resolver.forCode(arg, force))
        case 'url': {
          const target = new URL(Buffer.from(arg, 'base64url').toString('utf8'))
          if (target.protocol !== 'https:' || !IMAGE_HOSTS.includes(target.hostname)) return new Response('허용하지 않은 주소', { status: 403 })
          return imageResponse(await resolver.load(target.href, { any: true }))
        }
        case 'thumb': {
          const data = await thumb(arg)
          if (!data) return new Response('not found', { status: 404 })
          return new Response(data as unknown as BodyInit, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-cache' } })
        }
        default:
          return new Response('not found', { status: 404 })
      }
    } catch (e) {
      return new Response(e instanceof Error ? e.message : String(e), { status: 404 })
    }
  })
}
