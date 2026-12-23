import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db/db'
import { getUserFromReq, publicUser, setSessionCookie } from '@/lib/auth/auth'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}))
    const token = String(body?.token || '').trim()
    if (!token) {
      return NextResponse.json({ error: 'Missing account token.' }, { status: 400 })
    }

    // Validate the provided token using the exact same auth verifier as every API route.
    const authReq = new NextRequest(req.url, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
    })
    const user = await getUserFromReq(authReq)
    if (!user) {
      return NextResponse.json(
        { error: 'Saved session expired. Please sign into this account again.' },
        { status: 401 }
      )
    }

    const lastSeen = new Date()
    await db.user
      .update({ where: { id: user.id }, data: { lastSeen } })
      .catch(() => {})

    const res = NextResponse.json({ user: publicUser({ ...user, lastSeen }), token })
    setSessionCookie(res, req, token)
    return res
  } catch (e) {
    console.error('switch account error', e)
    return NextResponse.json({ error: 'Could not switch account.' }, { status: 500 })
  }
}
