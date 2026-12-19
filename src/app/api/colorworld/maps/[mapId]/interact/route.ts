import { NextRequest, NextResponse } from 'next/server'
import { getUserFromReq } from '@/lib/auth/auth'
import {
  COLORWORLD_CORS,
  loadColorWorldCatalog,
  loadColorWorldVotes,
  saveColorWorldCatalog,
  saveColorWorldVotes,
} from '@/lib/games/colorworldMaps'

export const runtime = 'nodejs'

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: COLORWORLD_CORS })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ mapId: string }> }) {
  try {
    const user = await getUserFromReq(req)
    if (!user) {
      return NextResponse.json(
        { ok: false, error: 'Please sign in with your RetroBlox account password to vote or comment.' },
        { status: 401, headers: COLORWORLD_CORS }
      )
    }

    const { mapId } = await params
    const targetId = decodeURIComponent(mapId || '').trim()
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ ok: false, error: 'Invalid request JSON' }, { status: 400, headers: COLORWORLD_CORS })
    }

    const catalog = await loadColorWorldCatalog()
    const idx = catalog.findIndex((m) => m.id === targetId)
    if (idx < 0) {
      return NextResponse.json({ ok: false, error: 'Map not found' }, { status: 404, headers: COLORWORLD_CORS })
    }

    const entry = catalog[idx]
    const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : ''

    if (action === 'vote') {
      const voteType = body.voteType === 'dislike' ? 'dislike' : body.voteType === 'like' ? 'like' : ''
      if (!voteType) {
        return NextResponse.json({ ok: false, error: 'Invalid voteType' }, { status: 400, headers: COLORWORLD_CORS })
      }

      const votes = await loadColorWorldVotes()
      if (!votes[targetId] || typeof votes[targetId] !== 'object') {
        votes[targetId] = {}
      }
      const prev = votes[targetId][user.id] || ''
      let nextVote: 'like' | 'dislike' | '' = ''
      if (prev === voteType) {
        delete votes[targetId][user.id]
        nextVote = ''
      } else {
        votes[targetId][user.id] = voteType
        nextVote = voteType
      }

      let likes = 0
      let dislikes = 0
      for (const val of Object.values(votes[targetId])) {
        if (val === 'like') likes++
        else if (val === 'dislike') dislikes++
      }

      entry.likes = likes
      entry.dislikes = dislikes
      catalog[idx] = entry
      await Promise.all([saveColorWorldCatalog(catalog), saveColorWorldVotes(votes)])

      return NextResponse.json(
        { ok: true, likes, dislikes, user_vote: nextVote },
        { headers: COLORWORLD_CORS }
      )
    }

    if (action === 'comment') {
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 500) : ''
      if (!text) {
        return NextResponse.json({ ok: false, error: 'Comment text required' }, { status: 400, headers: COLORWORLD_CORS })
      }
      const pfp = typeof body.pfp === 'string' ? body.pfp.slice(0, 512) : ''
      const comment = {
        author: user.username,
        pfp,
        text,
        time: 'Just now',
        timestamp: Math.floor(Date.now() / 1000),
      }
      if (!Array.isArray(entry.comments)) entry.comments = []
      entry.comments.unshift(comment)
      if (entry.comments.length > 100) {
        entry.comments = entry.comments.slice(0, 100)
      }
      catalog[idx] = entry
      await saveColorWorldCatalog(catalog)

      return NextResponse.json(
        { ok: true, comment, comments: entry.comments },
        { headers: COLORWORLD_CORS }
      )
    }

    return NextResponse.json({ ok: false, error: 'Unsupported interact action' }, { status: 400, headers: COLORWORLD_CORS })
  } catch (err: any) {
    console.error('POST /api/colorworld/maps/[mapId]/interact failed:', err)
    return NextResponse.json(
      { ok: false, error: err?.message || 'Failed to save interaction' },
      { status: 500, headers: COLORWORLD_CORS }
    )
  }
}
