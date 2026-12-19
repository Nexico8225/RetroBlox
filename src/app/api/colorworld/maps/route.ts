import { NextRequest, NextResponse } from 'next/server'
import { getUserFromReq } from '@/lib/auth/auth'
import {
  COLORWORLD_CORS,
  type ColorWorldMapEntry,
  buildMapIdFromTitle,
  finalizeMapAssetUpload,
  isValidExt,
  loadColorWorldCatalog,
  loadColorWorldVotes,
  parseUploadedScripts,
  sanitizeSpawn,
  saveColorWorldCatalog,
} from '@/lib/games/colorworldMaps'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: COLORWORLD_CORS })
}

export async function GET(req: NextRequest) {
  try {
    const [maps, votesByMap, viewer] = await Promise.all([
      loadColorWorldCatalog(),
      loadColorWorldVotes(),
      getUserFromReq(req).catch(() => null),
    ])

    const userVotes: Record<string, 'like' | 'dislike'> = {}
    if (viewer?.id) {
      for (const [mapId, voters] of Object.entries(votesByMap)) {
        const v = voters?.[viewer.id]
        if (v === 'like' || v === 'dislike') {
          userVotes[mapId] = v
        }
      }
    }

    return NextResponse.json(
      { ok: true, maps, userVotes },
      { headers: { ...COLORWORLD_CORS, 'Cache-Control': 'no-store' } }
    )
  } catch (err: any) {
    console.error('GET /api/colorworld/maps failed:', err)
    return NextResponse.json(
      { ok: false, error: err?.message || 'Failed to load community maps' },
      { status: 500, headers: COLORWORLD_CORS }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getUserFromReq(req)
    if (!user) {
      return NextResponse.json(
        { ok: false, error: 'Please sign in with your RetroBlox account password to publish maps online.' },
        { status: 401, headers: COLORWORLD_CORS }
      )
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ ok: false, error: 'Invalid request JSON' }, { status: 400, headers: COLORWORLD_CORS })
    }

    const rawTitle = typeof body.title === 'string' ? body.title.trim() : ''
    const title = rawTitle.slice(0, 80) || 'Community Map'
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 800) : ''
    const total = Math.max(1, Math.min(250000, Math.round(Number(body.total) || 1)))
    const theme = typeof body.theme === 'string' && body.theme.trim() ? body.theme.trim().slice(0, 32) : 'classic'
    const spawn = sanitizeSpawn(body.spawn)

    const rawExt = typeof body.ext === 'string' ? body.ext.trim().toLowerCase() : ''
    if (!rawExt || !isValidExt(rawExt)) {
      return NextResponse.json(
        { ok: false, error: 'Unsupported map format. Upload .tscn, .scn, .glb, or .gltf files.' },
        { status: 400, headers: COLORWORLD_CORS }
      )
    }
    const ext = rawExt
    const requestedName = typeof body.fileName === 'string' && body.fileName.trim() ? body.fileName.trim() : `map${ext}`

    const mainFile = await finalizeMapAssetUpload({
      uploadId: body.fileUploadId,
      b64: body.fileB64,
      fileName: requestedName,
      mimeType: ext === '.cwmap' ? 'application/json' : 'application/octet-stream',
      userId: user.id,
      expectedChunks: typeof body.expectedChunks === 'number' ? body.expectedChunks : undefined,
    })

    if (!mainFile) {
      return NextResponse.json(
        { ok: false, error: 'Missing or invalid uploaded map file.' },
        { status: 400, headers: COLORWORLD_CORS }
      )
    }

    const photoFileIds: string[] = []
    const photosInput = Array.isArray(body.photos) ? body.photos : []
    for (let i = 0; i < Math.min(8, photosInput.length); i++) {
      const pItem = photosInput[i] as Record<string, unknown> | null
      if (!pItem || typeof pItem !== 'object') continue
      const savedPhoto = await finalizeMapAssetUpload({
        uploadId: pItem.uploadId,
        b64: pItem.b64,
        fileName: typeof pItem.fileName === 'string' ? pItem.fileName : `thumb_${i}.png`,
        mimeType: 'image/png',
        userId: user.id,
      })
      if (savedPhoto) photoFileIds.push(savedPhoto.id)
    }

    if (Array.isArray(body.photoUploadIds)) {
      for (const pid of body.photoUploadIds.slice(0, 8)) {
        if (typeof pid === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(pid.trim()) && !photoFileIds.includes(pid.trim())) {
          const savedPhoto = await finalizeMapAssetUpload({
            uploadId: pid.trim(),
            fileName: 'thumb.png',
            mimeType: 'image/png',
            userId: user.id,
          })
          if (savedPhoto) photoFileIds.push(savedPhoto.id)
        }
      }
    }

    const scriptFiles = await parseUploadedScripts(body.scripts, user.id)

    const catalog = await loadColorWorldCatalog()
    const mapId = buildMapIdFromTitle(title, catalog)
    const now = Math.floor(Date.now() / 1000)

    const newEntry: ColorWorldMapEntry = {
      id: mapId,
      scene_map: mapId.replace(/^Comm_/, ''),
      title,
      author: user.username,
      authorId: user.id,
      description: description || 'A custom community map created for Color The World.',
      fileId: mainFile.id,
      fileName: mainFile.filename,
      ext,
      photoFileIds,
      scriptFiles,
      total,
      theme,
      spawn,
      likes: 0,
      dislikes: 0,
      comments: [],
      createdAt: now,
      updatedAt: now,
    }

    catalog.unshift(newEntry)
    await saveColorWorldCatalog(catalog)

    return NextResponse.json(
      { ok: true, map: newEntry },
      { status: 201, headers: COLORWORLD_CORS }
    )
  } catch (err: any) {
    console.error('POST /api/colorworld/maps failed:', err)
    return NextResponse.json(
      { ok: false, error: err?.message || 'Failed to publish community map' },
      { status: 500, headers: COLORWORLD_CORS }
    )
  }
}
