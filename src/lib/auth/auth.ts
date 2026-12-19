import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'crypto'
import { db } from '@/lib/db/db'
import { ensureUserSeq } from '@/lib/auth/seq'
import { NextRequest, NextResponse } from 'next/server'

/* ------------------------------------------------------------------
   STATELESS SIGNED SESSION TOKENS — the second half of the
   "nobody can log in on Netlify" fix.

   Old tokens were random strings stored in the Session TABLE. On
   serverless hosts every function instance gets its own EPHEMERAL
   copy of the bundled SQLite file, so a session row written by the
   login function may not exist for the /api/me function — instant
   "logged out" even though login returned 200.

   v2 tokens are SELF-CONTAINED: "v2.<base64url payload>.<hmac>".
   Verification = HMAC check + one User READ (works on a read-only
   filesystem, consistent across every instance). Legacy random
   tokens still validate through the Session table so existing
   browser sessions keep working on the real host.
------------------------------------------------------------------ */

const AUTH_SECRET =
  process.env.AUTH_SECRET || 'retroblox-auth-v2-blocky-secret-change-in-env'
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 180 // 180 days, matches the cookie

function signPayload(payload: string): string {
  return createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url')
}

/** Self-contained signed token for a user id. */
export function makeSignedToken(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, iat: Date.now() })
  ).toString('base64url')
  return `v2.${payload}.${signPayload(payload)}`
}

/** Verify a v2 token -> userId, or null if tampered/expired. */
function parseSignedToken(token: string): string | null {
  const parts = token.split('.')
  if (parts.length !== 3 || parts[0] !== 'v2' || !parts[1] || !parts[2]) return null
  const [, payload, sig] = parts
  const expected = signPayload(payload)
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid?: string
      iat?: number
    }
    if (!data.uid || typeof data.iat !== 'number') return null
    if (Date.now() - data.iat > TOKEN_TTL_MS) return null
    return data.uid
  } catch {
    return null
  }
}

/**
 * Session cookie options that work EVERYWHERE:
 * - public https hosts (the preview panel embeds the site in a cross-site
 *   iframe, where SameSite=Lax cookies are silently dropped -> "not logged in")
 *   -> SameSite=None + Secure
 * - localhost dev -> classic Lax
 */
export function setSessionCookie(res: NextResponse, req: NextRequest, token: string) {
  const host = (req.headers.get('host') || '').toLowerCase()
  const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?$/.test(host)
  res.cookies.set('rb_session', token, {
    httpOnly: true,
    sameSite: isLocal ? 'lax' : 'none',
    secure: !isLocal,
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  })
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':')
  if (!salt || !hash) return false
  const test = scryptSync(password, salt, 64)
  const orig = Buffer.from(hash, 'hex')
  return test.length === orig.length && timingSafeEqual(test, orig)
}

/**
 * Session token factory. Now takes the userId and returns a signed,
 * stateless token (see the block above for why). The optional Session
 * row is best-effort only — hosts with read-only filesystems skip it.
 */
export function makeToken(userId: string): string {
  return makeSignedToken(userId)
}

export function extractTokensFromReq(req: NextRequest): string[] {
  const out: string[] = []
  const cookieTok = req.cookies.get('rb_session')?.value || ''
  if (cookieTok) out.push(cookieTok)
  const auth = req.headers.get('authorization') || ''
  if (auth.startsWith('Bearer ')) {
    const bearerTok = auth.slice(7).trim()
    if (bearerTok && !out.includes(bearerTok)) out.push(bearerTok)
  }
  return out
}

/** Fast stateless verification of v2 signed tokens (zero DB roundtrips). */
export function getVerifiedUserIdFromReq(req: NextRequest): string | null {
  for (const token of extractTokensFromReq(req)) {
    const uid = parseSignedToken(token)
    if (uid) return uid
  }
  return null
}

async function withDbRetry<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn()
  } catch {
    await new Promise((r) => setTimeout(r, 200))
    try {
      return await fn()
    } catch {
      return null
    }
  }
}

export async function getUserFromReq(req: NextRequest) {
  const tokens = extractTokensFromReq(req)
  if (tokens.length === 0) return null

  for (const token of tokens) {
    // v2 signed tokens verify with ZERO database writes — serverless safe
    const uid = parseSignedToken(token)
    if (uid) {
      const u = await withDbRetry(() => db.user.findUnique({ where: { id: uid } }))
      if (!u) continue
      const lower = u.username.toLowerCase()
      if ((lower === 'nexico8225' || lower === 'neixco8225') && u.role !== 'admin') {
        u.role = 'admin'
        db.user.update({ where: { id: u.id }, data: { role: 'admin' } }).catch(() => {})
      }
      return await ensureUserSeq(u)
    }

    // legacy random tokens -> Session table (still works on a real host)
    const session = await withDbRetry(() =>
      db.session.findUnique({
        where: { token },
        include: { user: true },
      })
    )
    if (session?.user) {
      const u = session.user
      const lower = u.username.toLowerCase()
      if ((lower === 'nexico8225' || lower === 'neixco8225') && u.role !== 'admin') {
        u.role = 'admin'
        db.user.update({ where: { id: u.id }, data: { role: 'admin' } }).catch(() => {})
      }
      return await ensureUserSeq(u)
    }
  }
  return null
}

export function isUserAdmin(u: { role?: string; username?: string } | null | undefined): boolean {
  if (!u) return false
  if (u.role === 'admin') return true
  const lower = (u.username || '').trim().toLowerCase()
  return lower === 'nexico8225' || lower === 'neixco8225'
}

export function isOnline(lastSeen: Date | string): boolean {
  const t = typeof lastSeen === 'string' ? new Date(lastSeen) : lastSeen
  return Date.now() - t.getTime() < 3 * 60 * 1000 // online within last 3 min
}

/**
 * Resolve a `/users/[id]`-style route param to a user id.
 * Accepts, in order:
 *   1. the literal "me"       -> the signed-in viewer (or null)
 *   2. a user id (cuid)       -> exact lookup
 *   3. a username             -> case-insensitive lookup
 * This is what kills the "User not found" walls: profile pages, avatar
 * configs and stats all work whether a caller passes an id, a username,
 * any letter-casing of it, or "me" — one resolver, same rule everywhere.
 * Returns the canonical user id, or null when nothing matches.
 */
export async function resolveUserIdParam(raw: string, viewerId?: string | null): Promise<string | null> {
  const param = decodeURIComponent(raw || '').trim()
  if (!param) return null
  if (param === 'me') return viewerId || null
  // a plain number is a PLAYER ID (#1, #2 ...) — /users/1 is the first
  // person who joined; cuid links and usernames keep working below
  if (/^\d+$/.test(param)) {
    const bySeq = await db.user.findUnique({ where: { seqId: Number(param) }, select: { id: true } })
    if (bySeq) return bySeq.id
  }
  const byId = await db.user.findUnique({ where: { id: param }, select: { id: true } })
  if (byId) return byId.id
  // not an id (or a stale one) — treat it as a username, case-insensitively
  // (same OR trick the login route uses; usernameLower backfills the casing)
  const byName = await db.user.findFirst({
    where: { OR: [{ username: param }, { usernameLower: param.toLowerCase() }] },
    select: { id: true },
  })
  return byName?.id || null
}

export function publicUser(u: {
  id: string
  username: string
  seqId?: number | null
  avatarUrl: string | null
  role?: string
  gender?: string | null
  bio?: string | null
  createdAt: Date | string
  lastSeen: Date | string
  rbxBalance?: number
}) {
  return {
    id: u.id,
    username: u.username,
    seqId: typeof u.seqId === 'number' ? u.seqId : null,
    avatarUrl: u.avatarUrl,
    role: u.role ?? 'user',
    gender: u.gender ?? null,
    bio: u.bio ?? '',
    createdAt: u.createdAt,
    lastSeen: u.lastSeen,
    online: isOnline(u.lastSeen),
    rbxBalance: typeof u.rbxBalance === 'number' ? u.rbxBalance : 0,
  }
}
