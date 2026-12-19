import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db/db'
import { getUserFromReq } from '@/lib/auth/auth'
import { saveUpload, resolveUpload, resolveGameUpload, resolveUgcUpload } from '@/lib/social/uploads'
import { ensureGameSeq } from '@/lib/auth/seq'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

// "1" -> Game ID #1 (the first game ever published); cuid links keep working too
async function resolveGameParam(raw: string): Promise<string | null> {
  const p = (raw || '').trim()
  if (!p) return null
  if (/^\d+$/.test(p)) {
    const bySeq = await db.game.findUnique({ where: { seqId: Number(p) }, select: { id: true } })
    if (bySeq) return bySeq.id
  }
  return p
}

async function gameDetail(id: string | null, viewerId: string | null) {
  if (!id) return null
  const g = await db.game.findUnique({
    where: { id },
    include: {
      creator: { select: { id: true, username: true, seqId: true, avatarUrl: true, role: true, createdAt: true, lastSeen: true } },
      group: { select: { id: true, name: true } },
      likes: true,
      favorites: true,
      comments: {
        include: { user: { select: { id: true, username: true, seqId: true, avatarUrl: true, role: true, lastSeen: true } } },
        orderBy: { createdAt: 'desc' },
      },
    },
  })
  if (!g) return null
  // old games get their short numeric ID on first view (Game ID #1 = first published)
  await ensureGameSeq(g)
  const likes = g.likes.filter((l) => l.value === 1).length
  const dislikes = g.likes.filter((l) => l.value === -1).length
  const isOwner = viewerId === g.creatorId

  // Steam-style media gallery [{fileId, type: "video"|"image", name}]
  let media: { fileId: string; type: string; name: string }[] = []
  try {
    media = JSON.parse(g.mediaJson || '[]')
  } catch { /* keep [] */ }

  // Steam-style review stats (from reviews that carry a recommendation)
  const reviews = g.comments
  const rated = reviews.filter((c) => c.rec === 1 || c.rec === 0)
  const recCount = rated.filter((c) => c.rec === 1).length
  const starred = reviews.filter((c) => typeof c.rating === 'number')
  const avgRating = starred.length > 0
    ? Math.round((starred.reduce((s, c) => s + (c.rating || 0), 0) / starred.length) * 10) / 10
    : null
  const positivePct = rated.length > 0 ? Math.round((recCount / rated.length) * 100) : null

  // Steam-style playtime stats for this game ("12.4 hrs played by 8 players")
  const playAgg = await db.gamePlay.aggregate({
    where: { gameId: id },
    _sum: { seconds: true, playCount: true },
    _count: true,
  })
  const playtime = {
    totalSeconds: playAgg._sum.seconds || 0,
    players: playAgg._count || 0,
    sessions: playAgg._sum.playCount || 0,
    avgSeconds: playAgg._count > 0 ? Math.round((playAgg._sum.seconds || 0) / playAgg._count) : 0,
  }

  return {
    id: g.id,
    seqId: g.seqId,
    name: g.name,
    description: g.description,
    genre: g.genre,
    subgenre: g.subgenre,
    engine: g.engine,
    maturity: g.maturity,
    iconUrl: g.iconUrl,
    thumbnailUrl: g.thumbnailUrl,
    fileId: g.fileId,
    fileName: g.fileName,
    sourceFileId: g.sourceFileId,
    sourceFileName: g.sourceFileName,
    hasFile: !!g.fileId,
    // Web games: the playable code rides along (the play page + the creator's
    // "edit code" flow read it from here). Never sent for non-web games.
    webCode: g.engine === 'Web' ? g.webCode || null : null,
    downloads: g.downloads,
    views: g.views,
    gem: g.gem,
    media,
    group: g.group,
    createdAt: g.createdAt,
    updatedAt: g.updatedAt,
    creator: g.creator,
    likes,
    dislikes,
    rating: likes + dislikes > 0 ? Math.round((likes / (likes + dislikes)) * 100) : null,
    reviewStats: {
      avgRating, // 0-5, one decimal, or null
      positivePct, // % of reviews that recommend, or null
      reviewCount: rated.length,
      recCount,
      notRecCount: rated.length - recCount,
    },
    playtime,
    favorites: g.favorites.length,
    comments: g.comments,
    myLike: viewerId ? (g.likes.find((l) => l.userId === viewerId)?.value ?? 0) : 0,
    myFavorite: viewerId ? g.favorites.some((f) => f.userId === viewerId) : false,
    isOwner,
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await getUserFromReq(req)
  const detail = await gameDetail(await resolveGameParam(id), user?.id || null)
  if (!detail) return NextResponse.json({ error: 'Game not found' }, { status: 404 })
  return NextResponse.json({ game: detail })
}

// Update game: replace build file / source code / add media (updates "Updated" timestamp) or edit text fields
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await getUserFromReq(req)
  if (!user) return NextResponse.json({ error: 'Login required' }, { status: 401 })

  const gid = await resolveGameParam(id)
  if (!gid) return NextResponse.json({ error: 'Game not found' }, { status: 404 })

  const game = await db.game.findUnique({ where: { id: gid } })
  if (!game) return NextResponse.json({ error: 'Game not found' }, { status: 404 })
  // game devs own their games; the SITE OWNER (role admin) may edit any UI /
  // any game — everyone else gets the door
  if (game.creatorId !== user.id && user.role !== 'admin') return NextResponse.json({ error: 'Not your game!' }, { status: 403 })

  const form = await req.formData()
  const data: Record<string, unknown> = { updatedAt: new Date() }

  const name = form.get('name')
  if (typeof name === 'string') {
    const cleanName = name.trim()
    if (cleanName.length < 3 || cleanName.length > 60) {
      return NextResponse.json({ error: 'Game name must be 3-60 characters.' }, { status: 400 })
    }
    data.name = cleanName
  }

  const description = form.get('description')
  if (typeof description === 'string') {
    if (description.length > 10_000) return NextResponse.json({ error: 'Description is too long (max 10,000 characters).' }, { status: 400 })
    data.description = description.trim()
  }

  const genre = form.get('genre')
  if (typeof genre === 'string' && genre) data.genre = genre
  const subgenre = form.get('subgenre')
  if (typeof subgenre === 'string') data.subgenre = subgenre.trim()

  const maturity = form.get('maturity')
  if (typeof maturity === 'string' && ['Minimal', 'Mild', 'Moderate'].includes(maturity)) {
    data.maturity = maturity
  }


  // the creator can switch engines (e.g. a Web prototype -> the
  // full Godot/SDK build) — validated so nothing weird lands in the DB
  const engine = form.get('engine')
  if (typeof engine === 'string' && ['Godot', 'Unity', 'Unreal', 'Other', 'Web'].includes(engine)) {
    data.engine = engine
  }

  // gameFile can arrive directly (multipart, small) OR as a chunked upload id
  // ("gameUploadId" + "gameFileName") — big game builds (a real exported game
  // is 60MB+) KEEP their chunk rows as the storage: re-writing a blob that
  // big into a single Turso row blows the statement size limit.
  const gameUploadId = typeof form.get('gameUploadId') === 'string' ? String(form.get('gameUploadId')).trim() : ''
  if (gameUploadId && /^[a-zA-Z0-9_-]{8,64}$/.test(gameUploadId)) {
    try {
      const expectedRaw = Number(form.get('gameTotalChunks') || 0)
      const expected = Number.isInteger(expectedRaw) && expectedRaw > 0 ? expectedRaw : undefined
      const resolvedGame = await resolveGameUpload(null, gameUploadId, form.get('gameFileName'), user.id, expected)
      if (!resolvedGame) return NextResponse.json({ error: 'Chunked upload not found — upload the game again.' }, { status: 400 })
      data.fileId = resolvedGame.id
      const gn = form.get('gameFileName')
      data.fileName = typeof gn === 'string' && gn.trim() ? gn.trim().slice(-80) : resolvedGame.filename
    } catch (e) {
      return NextResponse.json({ error: 'Game build attach failed: ' + (e instanceof Error ? e.message : String(e)) }, { status: 500 })
    }
  } else {
    const gameFile = await resolveUpload(form.get('gameFile'), null)
    if (gameFile) {
      if (gameFile.size > 60 * 1024 * 1024) return NextResponse.json({ error: 'Game file too large (max 60MB direct; use the chunk uploader).' }, { status: 400 })
      const saved = await saveUpload(gameFile, user.id)
      data.fileId = saved.id
      data.fileName = gameFile.name
    }
  }

  const srcName = String(form.get('sourceName') || (form.get('sourceFile') instanceof File ? (form.get('sourceFile') as File).name : 'source.zip'))
  const resolvedSource = await resolveUgcUpload(form.get('sourceFile'), form.get('sourceUploadId'), user.id, srcName, 'application/zip')
  if (resolvedSource) {
    if (resolvedSource.size > 40 * 1024 * 1024) return NextResponse.json({ error: 'Source archive too large (max 40MB).' }, { status: 400 })
    data.sourceFileId = resolvedSource.fileId
    data.sourceFileName = srcName
  }

  // the owner can re-skin their game page: new icon / thumbnail (same limits
  // as publish) — patching art refreshes the card + the page header instantly
  const icon = form.get('icon')
  if (icon instanceof File && icon.size > 0) {
    if (icon.size > 2 * 1024 * 1024) return NextResponse.json({ error: 'Icon too large (max 2MB).' }, { status: 400 })
    data.iconUrl = await fileToDataUrl(icon)
  }
  const thumbnail = form.get('thumbnail')
  if (thumbnail instanceof File && thumbnail.size > 0) {
    if (thumbnail.size > 3 * 1024 * 1024) return NextResponse.json({ error: 'Thumbnail too large (max 3MB).' }, { status: 400 })
    data.thumbnailUrl = await fileToDataUrl(thumbnail)
  }

  // Web games: the creator can update their code (and switch a game to Web)
  const webCode = form.get('webCode')
  if (typeof webCode === 'string' && webCode.trim()) {
    if (webCode.length > 200_000) return NextResponse.json({ error: 'Web game code too large (max 200KB).' }, { status: 400 })
    data.webCode = webCode
    if (form.get('engine') === 'Web') data.engine = 'Web'
  }

  // the owner's published GAME UI — widget JSON the desktop player fetches
  // and spawns for EVERY player of this game
  const uiConfig = form.get('uiConfig')
  if (typeof uiConfig === 'string' && uiConfig.trim()) {
    if (uiConfig.length > 100_000) return NextResponse.json({ error: 'UI config too large (max 100KB).' }, { status: 400 })
    let parsed: unknown
    try { parsed = JSON.parse(uiConfig) } catch { return NextResponse.json({ error: 'UI config is not valid JSON.' }, { status: 400 }) }
    const obj = parsed as { widgets?: unknown }
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.widgets)) {
      return NextResponse.json({ error: 'UI config must be { widgets: [...] }.' }, { status: 400 })
    }
    if (obj.widgets.length > 120) return NextResponse.json({ error: 'Too many widgets (max 120).' }, { status: 400 })
    data.uiConfigJson = uiConfig
  }
  const clearUi = form.get('clearUiConfig')
  if (clearUi === '1') data.uiConfigJson = ''

  // append new media to the Steam-style gallery
  let current: { fileId: string; type: string; name: string }[] = []
  try {
    current = JSON.parse(game.mediaJson || '[]')
  } catch { /* keep [] */ }
  let added = false
  for (const entry of form.getAll('media')) {
    if (!(entry instanceof File) || entry.size === 0) continue
    if (current.length >= 8) return NextResponse.json({ error: 'Max 8 media items.' }, { status: 400 })
    const isVideo = entry.type.startsWith('video/')
    const isImage = entry.type.startsWith('image/')
    if (!isVideo && !isImage) return NextResponse.json({ error: 'Media must be videos or images.' }, { status: 400 })
    const maxMB = isVideo ? 100 : 8
    if (entry.size > maxMB * 1024 * 1024) {
      return NextResponse.json({ error: `"${entry.name}" is too large (max ${maxMB}MB).` }, { status: 400 })
    }
    const m = await saveUpload(entry, user.id)
    current.push({ fileId: m.id, type: isVideo ? 'video' : 'image', name: entry.name })
    added = true
  }
  const mediaUploadsRaw = form.get('mediaUploads')
  if (typeof mediaUploadsRaw === 'string' && mediaUploadsRaw.trim()) {
    let list: Array<{ uploadId: string; name: string; type: string }> = []
    try { list = JSON.parse(mediaUploadsRaw) } catch {}
    for (const item of Array.isArray(list) ? list : []) {
      if (current.length >= 8) return NextResponse.json({ error: 'Max 8 media items.' }, { status: 400 })
      const isVideo = String(item.type || '').startsWith('video/')
      const isImage = String(item.type || '').startsWith('image/')
      if (!isVideo && !isImage) continue
      const resolved = await resolveUgcUpload(null, item.uploadId, user.id, item.name || 'media.bin', item.type || 'application/octet-stream')
      if (resolved) {
        const maxMB = isVideo ? 100 : 8
        if (resolved.size > maxMB * 1024 * 1024) {
          return NextResponse.json({ error: `"${item.name}" is too large (max ${maxMB}MB).` }, { status: 400 })
        }
        current.push({ fileId: resolved.fileId, type: isVideo ? 'video' : 'image', name: item.name || 'media' })
        added = true
      }
    }
  }
  if (added) data.mediaJson = JSON.stringify(current)

  // owner can also remove one media item by fileId
  const removeMedia = form.get('removeMediaFileId')
  if (typeof removeMedia === 'string' && removeMedia) {
    current = current.filter((m) => m.fileId !== removeMedia)
    data.mediaJson = JSON.stringify(current)
  }

  await db.game.update({ where: { id: gid }, data: data as never })
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await getUserFromReq(req)
  if (!user) return NextResponse.json({ error: 'Login required' }, { status: 401 })
  const gid = await resolveGameParam(id)
  if (!gid) return NextResponse.json({ error: 'Game not found' }, { status: 404 })
  const game = await db.game.findUnique({ where: { id: gid } })
  if (!game) return NextResponse.json({ error: 'Game not found' }, { status: 404 })
  // the creator can delete their own game; an admin can delete ANY game
  if (game.creatorId !== user.id && user.role !== 'admin') {
    return NextResponse.json({ error: 'Not your game!' }, { status: 403 })
  }
  await db.game.delete({ where: { id: gid } })
  return NextResponse.json({ ok: true, deletedBy: user.role === 'admin' && game.creatorId !== user.id ? 'admin' : 'owner' })
}

// same data-url helper the publish route uses (icons/thumbnails ride the card
// directly — no extra file row, no extra request)
async function fileToDataUrl(file: File): Promise<string> {
  const buf = Buffer.from(await file.arrayBuffer())
  const mime = file.type && file.type.startsWith('image/') ? file.type : 'image/png'
  return `data:${mime};base64,${buf.toString('base64')}`
}
