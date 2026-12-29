/**
 * The native player's parts for Export App in a browser (`src/renderer/services/exportApp/parts.ts`), handed
 * on from LATCH's GitHub releases, whose files no page can read. Nothing else can be fetched through it.
 *
 *   /player/latest            what the newest release has
 *   /player/v1.2.3/<file>     one of a release's parts, which never change
 */
const RELEASES = 'https://github.com/lumencanvas/latch/releases'

export default async function player(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url)
  const part = /^\/player\/(v\d+\.\d+\.\d+)\/(player-[a-z0-9-]+\.part)$/.exec(pathname)
  if (!part && pathname !== '/player/latest') return new Response('Not found', { status: 404 })
  const from = part ? `${RELEASES}/download/${part[1]}/${part[2]}` : `${RELEASES}/latest/download/player-parts.json`
  const found = await fetch(from)
  if (!found.ok || !found.body) return new Response('Not found', { status: found.status === 404 ? 404 : 502 })
  return new Response(found.body, {
    headers: {
      'Content-Type': part ? 'application/zip' : 'application/json',
      'Cache-Control': part ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
    },
  })
}

export const config = { path: '/player/*', method: 'GET', cache: 'manual' }
