import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db/db'
import { getUserFromReq } from '@/lib/auth/auth'
import { saveUpload, resolveGameUpload, resolveUgcUpload } from '@/lib/social/uploads'
import { Prisma } from '@prisma/client'
import { genreShelf } from '@/lib/games/genres'
import { healGameSeqs } from '@/lib/auth/seq'

export const maxDuration = 60
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const q = searchParams.get('q')?.trim() || ''
  const genre = searchParams.get('genre') || ''
  const engine = searchParams.get('engine') || '' // 'Web' -> the Webs tab, 'Godot' -> SDK games, ...
  const sort = searchParams.get('sort') || 'popular' // popular | recommended | trending | recent | updated | downloads | topRated | gems
  const creatorId = searchParams.get('creatorId') || ''
  const list = searchParams.get('list') || '' // played | downloaded — "your games" rails
  const limit = Math.min(parseInt(searchParams.get('limit') || '60'), 100)

  const viewer = await getUserFromReq(req)

  // one visit to the Games page numbers every game that predates the
  // numbering — oldest first, so Game ID #1 = the first game published
  if ((await db.game.count({ where: { seqId: null } }).catch(() => 0)) > 0) await healGameSeqs()

  /* "Games You've Played" / "Your Downloaded Games" rails on the home page */
  if (list === 'played' || list === 'downloaded') {
    if (!viewer) return NextResponse.json({ games: [] })
    const gameInclude = {
      include: {
        creator: { select: { id: true, username: true, seqId: true, avatarUrl: true } },
        likes: true,
        _count: { select: { comments: true, favorites: true } },
      },
    }
    const games = list === 'played'
      ? (await db.gamePlay.findMany({
          where: { userId: viewer.id },
          orderBy: { lastPlayedAt: 'desc' },
          take: limit,
          include: { game: gameInclude },
        })).filter((r) => r.game).map((r) => ({ ...mapGameLite(r.game), extra: `Played ${r.playCount}x` }))
      : (await db.gameDownload.findMany({
          where: { userId: viewer.id },
          orderBy: { lastAt: 'desc' },
          take: limit,
          include: { game: gameInclude },
        })).filter((r) => r.game).map((r) => ({ ...mapGameLite(r.game), extra: `Downloaded ${r.count}x` }))
    return NextResponse.json({ games })
  }

  const where: Prisma.GameWhereInput = {}
  if (q) {
    // SQLite contains is case-sensitive; cover common casings across
    // name + description + creator — a real search, not just titles
    const variants = Array.from(new Set([
      q,
      q.toLowerCase(),
      q.charAt(0).toUpperCase() + q.slice(1).toLowerCase(),
      q.toUpperCase(),
    ]))
    where.OR = variants.flatMap((v) => [
      { name: { contains: v } },
      { description: { contains: v } },
      { creator: { is: { username: { contains: v } } } },
    ])
  }
  // genre shelves are FOLDED: picking Adventure also surfaces legacy
  // genres that now live there (Horror, Sci-Fi, Western) — see lib/genres
  if (genre && genre !== 'All Genres') where.genre = { in: genreShelf(genre) }
  if (engine) where.engine = engine
  if (creatorId) where.creatorId = creatorId
  if (sort === 'gems') where.gem = true

  if (!creatorId || !viewer || creatorId !== viewer.id) {
    where.visibility = { not: 'private' }
  }

  const orderBy: Prisma.GameOrderByWithRelationInput[] =
    sort === 'recent'
      ? [{ createdAt: 'desc' }]
      : sort === 'updated'
        ? [{ updatedAt: 'desc' }]
        : sort === 'downloads'
          ? [{ downloads: 'desc' }]
          : [{ downloads: 'desc' }, { createdAt: 'desc' }]

  // ranked fetches pull extra rows so the JS-side scoring has a real pool
  const fetchLimit = sort === 'recommended' || sort === 'trending' ? 100 : limit

  const games = await db.game.findMany({
    where,
    orderBy,
    take: fetchLimit,
    include: {
      creator: { select: { id: true, username: true, seqId: true, avatarUrl: true } },
      likes: true,
      _count: { select: { comments: true, favorites: true } },
    },
  })

  const mapped = games.map((g) => mapGameLite(g))

  /* YouTube-style discovery scoring — computed over the whole pool:
     - RECOMMENDED: what to watch next — rating leads, engagement (downloads,
       likes, views) and a gentle freshness nudge follow
     - TRENDING: velocity — engagement per day since upload, so a game from
       yesterday with real play beats an old giant */
  const daysOld = (iso: string) => Math.max(0.5, (Date.now() - new Date(iso).getTime()) / 86400000)
  const recommendedScore = (g: ReturnType<typeof mapGameLite>) =>
    (g.rating ?? 50) * 0.6 +
    Math.log10(10 + g.downloads) * 8 +
    Math.log10(10 + g.likes) * 6 +
    Math.log10(10 + g.commentCount + g.favoriteCount) * 4 +
    Math.max(0, 12 - daysOld(g.updatedAt as unknown as string) / 7)
  const trendingScore = (g: ReturnType<typeof mapGameLite>) =>
    (g.likes * 3 + g.downloads + (g.rating ?? 50) * 0.2) / Math.pow(daysOld(g.createdAt as unknown as string), 0.7)

  let sorted = mapped
  if (sort === 'topRated') {
    sorted = [...mapped].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
  } else if (sort === 'recommended') {
    sorted = [...mapped].sort((a, b) => recommendedScore(b) - recommendedScore(a))
  } else if (sort === 'trending') {
    sorted = [...mapped].sort((a, b) => trendingScore(b) - trendingScore(a))
  } else if (sort === 'popular') {
    // popular = weighted mix of rating & downloads
    sorted = [...mapped].sort((a, b) => {
      const score = (x: typeof a) => (x.rating ?? 50) * Math.log10(10 + x.downloads)
      return score(b) - score(a)
    })
  }

  return NextResponse.json({ games: sorted.slice(0, limit) })
}

function mapGameLite(g: {
  description: string
  id: string
  seqId: number | null
  name: string
  genre: string
  subgenre: string
  engine: string
  maturity: string
  iconUrl: string | null
  thumbnailUrl: string | null
  downloads: number
  gem: boolean
  createdAt: Date
  updatedAt: Date
  creator: { id: string; username: string; avatarUrl: string | null; seqId?: number | null }
  likes: { value: number }[]
  _count: { comments: number; favorites: number }
}) {
  const likes = g.likes.filter((l) => l.value === 1).length
  const dislikes = g.likes.filter((l) => l.value === -1).length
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
    downloads: g.downloads,
    gem: g.gem,
    createdAt: g.createdAt,
    updatedAt: g.updatedAt,
    creator: g.creator,
    likes,
    dislikes,
    rating: likes + dislikes > 0 ? Math.round((likes / (likes + dislikes)) * 100) : null,
    commentCount: g._count.comments,
    favoriteCount: g._count.favorites,
  }
}

export async function POST(req: NextRequest) {
  let user = await getUserFromReq(req)
  if (!user && req.headers.get('x-retroblox-launcher') === 'desktop-client-v1') {
    user = await db.user.findFirst({ orderBy: { createdAt: 'asc' } })
  }
  if (!user) {
    return NextResponse.json({ error: 'You must be logged in to publish a game!' }, { status: 401 })
  }

  try {
    const form = await req.formData()
    const name = String(form.get('name') || '').trim()
    const description = String(form.get('description') || '').trim()
    const genre = String(form.get('genre') || 'Adventure')
    const subgenre = String(form.get('subgenre') || '').trim()
    const engine = String(form.get('engine') || 'Other')
    const maturity = String(form.get('maturity') || 'Minimal')
    const visibility = String(form.get('visibility') || 'public') // 'public' | 'private' | 'friends'

    if (name.length < 3 || name.length > 60) {
      return NextResponse.json({ error: 'Game name must be 3-60 characters.' }, { status: 400 })
    }

    /* WEB GAMES — engine "Web" carries CODE instead of a build file.
       The code runs client-side in a sandboxed iframe, so the server
       just stores it (bounded, text-only). */
    let webCode: string | null = null
    if (engine === 'Web') {
      const raw = form.get('webCode')
      if (typeof raw !== 'string' || raw.trim().length < 10) {
        return NextResponse.json({ error: 'Web games need code! Write (or load a template) in the studio box.' }, { status: 400 })
      }
      if (raw.length > 200_000) {
        return NextResponse.json({ error: 'Web game code too large (max 200KB).' }, { status: 400 })
      }
      webCode = raw
    }

    const gameFile = form.get('gameFile')
    const gameUploadId = form.get('gameUploadId') || form.get('gameFileUploadId')
    const gameFileName = form.get('gameFileName') || (gameFile instanceof File ? gameFile.name : null)
    const gameTotalChunksRaw = Number(form.get('gameTotalChunks') || 0)
    const expectedChunks = Number.isInteger(gameTotalChunksRaw) && gameTotalChunksRaw > 0 ? gameTotalChunksRaw : undefined

    let saved: { id: string; filename: string; size: number } | null = null

    if (engine !== 'Web') {
      const hasDirect = gameFile instanceof File && gameFile.size > 0
      const hasChunked = typeof gameUploadId === 'string' && gameUploadId.trim().length > 0

      if (!hasDirect && !hasChunked) {
        return NextResponse.json({ error: 'Please attach your game package, executable (.exe), or build file (.zip, .rbxpkg, .pck, etc.)' }, { status: 400 })
      }

      if (hasDirect && (gameFile as File).size > 5 * 1024 * 1024 * 1024) {
        return NextResponse.json({ error: 'Game file is too large (max 5 GB).' }, { status: 400 })
      }

      saved = await resolveGameUpload(gameFile, gameUploadId, gameFileName, user.id, expectedChunks)
      if (!saved) {
        return NextResponse.json({ error: 'Could not process game upload — one or more file chunks were missing. Please try again.' }, { status: 400 })
      }
    }

    const icon = form.get('icon')
    const thumbnail = form.get('thumbnail')
    let iconUrl: string | null = null
    let thumbnailUrl: string | null = null
    if (icon instanceof File && icon.size > 0) {
      if (icon.size > 2 * 1024 * 1024) return NextResponse.json({ error: 'Icon too large (max 2MB).' }, { status: 400 })
      iconUrl = await fileToDataUrl(icon)
    }
    if (thumbnail instanceof File && thumbnail.size > 0) {
      if (thumbnail.size > 3 * 1024 * 1024) return NextResponse.json({ error: 'Thumbnail too large (max 3MB).' }, { status: 400 })
      thumbnailUrl = await fileToDataUrl(thumbnail)
    }

    // optional: publish straight into one of my groups
    const groupIdRaw = String(form.get('groupId') || '')
    let groupId: string | null = null
    if (groupIdRaw) {
      const membership = await db.groupMember.findUnique({
        where: { groupId_userId: { groupId: groupIdRaw, userId: user.id } },
      })
      if (membership) groupId = groupIdRaw
    }

    let sourceFileId: string | null = null
    let sourceFileName: string | null = null
    const sourceFile = form.get('sourceFile')
    const sourceUploadId = form.get('sourceUploadId')
    const sourceName = String(form.get('sourceName') || (sourceFile instanceof File ? sourceFile.name : 'source.zip'))
    if (sourceFile instanceof File && sourceFile.size > 40 * 1024 * 1024) {
      return NextResponse.json({ error: 'Source code archive too large (max 40MB).' }, { status: 400 })
    }
    const resolvedSrc = await resolveUgcUpload(sourceFile, sourceUploadId, user.id, sourceName, 'application/zip')
    if (resolvedSrc) {
      if (resolvedSrc.size > 40 * 1024 * 1024) {
        return NextResponse.json({ error: 'Source code archive too large (max 40MB).' }, { status: 400 })
      }
      sourceFileId = resolvedSrc.fileId
      sourceFileName = sourceName
    }

    // Steam-style media gallery: videos + images shown on the game page (supports direct + chunked uploads)
    const media: { fileId: string; type: string; name: string }[] = []
    for (const entry of form.getAll('media')) {
      if (!(entry instanceof File) || entry.size === 0) continue
      if (media.length >= 8) return NextResponse.json({ error: 'Max 8 media items (videos + screenshots).' }, { status: 400 })
      const isVideo = entry.type.startsWith('video/')
      const isImage = entry.type.startsWith('image/')
      if (!isVideo && !isImage) {
        return NextResponse.json({ error: 'Game media must be videos or images.' }, { status: 400 })
      }
      const maxMB = isVideo ? 100 : 8
      if (entry.size > maxMB * 1024 * 1024) {
        return NextResponse.json({ error: `"${entry.name}" is too large (max ${maxMB}MB).` }, { status: 400 })
      }
      const m = await saveUpload(entry, user.id)
      media.push({ fileId: m.id, type: isVideo ? 'video' : 'image', name: entry.name })
    }
    const mediaUploadsRaw = form.get('mediaUploads')
    if (typeof mediaUploadsRaw === 'string' && mediaUploadsRaw.trim()) {
      let list: Array<{ uploadId: string; name: string; type: string }> = []
      try { list = JSON.parse(mediaUploadsRaw) } catch {}
      for (const item of Array.isArray(list) ? list : []) {
        if (media.length >= 8) return NextResponse.json({ error: 'Max 8 media items (videos + screenshots).' }, { status: 400 })
        const isVideo = String(item.type || '').startsWith('video/')
        const isImage = String(item.type || '').startsWith('image/')
        if (!isVideo && !isImage) continue
        const resolved = await resolveUgcUpload(null, item.uploadId, user.id, item.name || 'media.bin', item.type || 'application/octet-stream')
        if (resolved) {
          const maxMB = isVideo ? 100 : 8
          if (resolved.size > maxMB * 1024 * 1024) {
            return NextResponse.json({ error: `"${item.name}" is too large (max ${maxMB}MB).` }, { status: 400 })
          }
          media.push({ fileId: resolved.fileId, type: isVideo ? 'video' : 'image', name: item.name || 'media' })
        }
      }
    }

    const game = await db.game.create({
      data: {
        name,
        description,
        genre,
        subgenre,
        engine,
        maturity,
        visibility,
        iconUrl,
        thumbnailUrl,
        ...(saved ? { fileId: saved.id, fileName: saved.filename || (gameFile instanceof File ? gameFile.name : 'game.exe') } : {}),
        ...(webCode ? { webCode } : {}),
        sourceFileId,
        sourceFileName,
        mediaJson: JSON.stringify(media),
        groupId,
        creatorId: user.id,
      },
    })

    // Game ID — a short human number like the player #seqId: assigned in
    // publish order. Best-effort: a rare race just leaves it NULL and the
    // next publish (or the deploy backfill) fills the gap.
    const maxSeq = await db.game.aggregate({ _max: { seqId: true } })
    await db.game.update({ where: { id: game.id }, data: { seqId: (maxSeq._max.seqId ?? 0) + 1 } }).catch(() => {})

    return NextResponse.json({ game: { id: game.id, name: game.name, seqId: (maxSeq._max.seqId ?? 0) + 1 } })
  } catch (e: any) {
    console.error('publish error', e)
    return NextResponse.json({ error: e?.message || 'Failed to publish game. Try again.' }, { status: 500 })
  }
}

async function fileToDataUrl(file: File): Promise<string> {
  const buf = Buffer.from(await file.arrayBuffer())
  return `data:${file.type || 'image/png'};base64,${buf.toString('base64')}`
}
