'use client'

import { create } from 'zustand'
import { saveSessionToken, clearSessionToken, getStoredToken } from '@/lib/auth/session'
import { GENRES as SHORT_GENRES, GENRE_FOLD } from '@/lib/games/genres'

export interface RetroUser {
  id: string
  username: string
  seqId?: number | null
  avatarUrl: string | null
  role: string
  gender: string | null
  bio: string
  createdAt: string
  lastSeen: string
  online: boolean
  rbxBalance?: number
}

/** Check if user is admin (by role or owner username) */
export function isClientAdmin(u: { role?: string; username?: string } | null | undefined): boolean {
  if (!u) return false
  if (u.role === 'admin') return true
  const lower = (u.username || '').trim().toLowerCase()
  return lower === 'nexico8225' || lower === 'neixco8225'
}

interface RetroState {
  booted: boolean
  user: RetroUser | null
  pendingRequests: number
  unreadChats: number
  toast: string | null
  setToast: (t: string | null) => void
  setUser: (u: RetroUser | null) => void
  setPendingRequests: (n: number) => void
  setUnreadChats: (n: number) => void
  setBooted: (b: boolean) => void
}

export const useRetro = create<RetroState>((set) => ({
  booted: false,
  user: null,
  pendingRequests: 0,
  unreadChats: 0,
  toast: null,
  setToast: (t) => set({ toast: t }),
  setUser: (u) => set({ user: u }),
  setPendingRequests: (n) => set({ pendingRequests: n }),
  setUnreadChats: (n) => set({ unreadChats: n }),
  setBooted: (b) => set({ booted: b }),
}))

/* Flash a retro toast that auto-dismisses */
export function flash(setToast: (t: string | null) => void, msg: string, ms = 2600) {
  setToast(msg)
  setTimeout(() => setToast(null), ms)
}

/** Re-pull the wallet balance into the header chip (after buys, grants, payments). */
export async function refreshBalance() {
  try {
    const res = await api<{ user: { rbxBalance?: number } | null }>('/api/me')
    const u = useRetro.getState().user
    if (u && res.user) useRetro.getState().setUser({ ...u, rbxBalance: res.user.rbxBalance ?? 0 })
  } catch { /* ignore */ }
}

// ---- client-side helpers ----

/* ------------------------------------------------------------------
   Auth token belt-and-braces — now powered by lib/session.ts which
   keeps the token in localStorage AND a JS cookie AND benefits from
   the httpOnly server cookie, plus Storage Access API support for
   the cross-site preview iframe. login/signup also return the raw
   session token and api() sends it as an Authorization header on
   every call — the fallback that ALWAYS works.
------------------------------------------------------------------ */

export function saveAuthToken(token?: string | null) {
  saveSessionToken(token)
}

export function clearAuthToken() {
  clearSessionToken()
}

export function getAuthToken(): string {
  return getStoredToken()
}

export async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const token = getAuthToken()
  const baseHeaders: Record<string, string> = { ...(options?.headers as Record<string, string>) }
  if (!(options?.body instanceof FormData)) baseHeaders['Content-Type'] = 'application/json'
  if (token) baseHeaders['Authorization'] = `Bearer ${token}`
  const res = await fetch(url, { ...options, headers: baseHeaders })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg = (data as { error?: string; message?: string }).error || (data as { message?: string }).message || `Server request failed (${res.status})`
    throw new Error(msg)
  }
  return data as T
}

/* ------------------------------------------------------------------
   Big-file uploads — Vercel serverless rejects request bodies over
   4.5MB, but creators can publish models up to 24MB. Files over
   DIRECT_UPLOAD_MAX go up first as ~2.5MB base64 chunks (see
   /api/uploads/chunk); the API route then assembles them.
   attachUpload() appends EITHER the file itself (small) OR an
   uploadId reference (`<field>UploadId`) to any FormData.
------------------------------------------------------------------ */

export const DIRECT_UPLOAD_MAX = 2 * 1024 * 1024
const CHUNK_BYTES = Math.floor(2.8 * 1024 * 1024)

export interface ChunkUploadProgress {
  uploadId: string
  completedChunks: number
  totalChunks: number
  uploadedBytes: number
  totalBytes: number
  pct: number
  bytesPerSec?: number
  retrying?: number
}

export function makeUploadId(): string {
  try {
    return crypto.randomUUID().replace(/-/g, '')
  } catch {
    return `up${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`.slice(0, 40)
  }
}

async function postChunkWithRetry(
  uploadId: string,
  idx: number,
  chunk: Blob,
  name: string,
  mime: string,
  onRetry?: (attempt: number) => void
): Promise<void> {
  const maxAttempts = 5
  const token = getAuthToken()
  let lastErr: Error | null = null

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0) {
      onRetry?.(attempt)
      await new Promise((r) => setTimeout(r, Math.min(6000, 600 * Math.pow(2, attempt - 1))))
    }
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 45_000)
    try {
      const chunkFd = new FormData()
      chunkFd.append('uploadId', uploadId)
      chunkFd.append('idx', String(idx))
      chunkFd.append('name', name)
      chunkFd.append('mime', mime || 'application/octet-stream')
      chunkFd.append('file', chunk, 'chunk.bin')

      const headers: Record<string, string> = {}
      if (token) headers['Authorization'] = `Bearer ${token}`
      if (attempt > 0) headers['x-chunk-retry'] = '1'

      const res = await fetch('/api/uploads/chunk', {
        method: 'POST',
        headers,
        body: chunkFd,
        credentials: 'same-origin',
        signal: ctrl.signal,
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = (data as { error?: string; message?: string }).error || (data as { message?: string }).message || `Server error (${res.status})`
        // Do not retry permanent client validation failures
        if (res.status === 403 || res.status === 400 || res.status === 413) {
          throw new Error(msg)
        }
        // Only abort immediately on 401 if this is the very first chunk and first attempt
        if (res.status === 401 && idx === 0 && attempt >= 1) {
          throw new Error(msg)
        }
        throw new Error(msg)
      }
      return
    } catch (err) {
      const msg = err instanceof Error
        ? (err.name === 'AbortError' ? 'Chunk request timed out (45s)' : err.message)
        : 'Network error'
      lastErr = new Error(msg)
      if (/too large|bad upload|bad chunk/i.test(msg)) throw lastErr
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastErr || new Error('Chunk upload failed after retries')
}

export async function uploadChunkedFile(
  blob: Blob,
  name: string,
  mime: string,
  options?: {
    chunkBytes?: number
    concurrency?: number
    onProgress?: (p: ChunkUploadProgress) => void
  }
): Promise<{ uploadId: string; totalChunks: number; name: string }> {
  if (blob.size > 5 * 1024 * 1024 * 1024) {
    throw new Error(`"${name}" is too large (max 5 GB).`)
  }
  const chunkSize = options?.chunkBytes ?? CHUNK_BYTES
  const concurrency = Math.max(1, Math.min(6, options?.concurrency ?? 4))
  const uploadId = makeUploadId()
  const totalChunks = Math.ceil(blob.size / chunkSize)
  let completedChunks = 0
  let uploadedBytes = 0
  const startedAt = Date.now()
  const queue: number[] = Array.from({ length: totalChunks }, (_, i) => i)

  const worker = async () => {
    while (queue.length > 0) {
      const idx = queue.shift()
      if (idx === undefined) break
      const start = idx * chunkSize
      const end = Math.min(blob.size, start + chunkSize)
      const chunk = blob.slice(start, end)
      try {
        await postChunkWithRetry(uploadId, idx, chunk, name, mime, (attempt) => {
          const elapsed = Math.max(0.1, (Date.now() - startedAt) / 1000)
          options?.onProgress?.({
            uploadId,
            completedChunks,
            totalChunks,
            uploadedBytes,
            totalBytes: blob.size,
            pct: Math.round((completedChunks / totalChunks) * 100),
            bytesPerSec: uploadedBytes / elapsed,
            retrying: attempt,
          })
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Server error'
        throw new Error(`Upload failed at chunk ${idx + 1}/${totalChunks}: ${msg}`)
      }
      completedChunks++
      uploadedBytes = Math.min(blob.size, uploadedBytes + (end - start))
      const elapsed = Math.max(0.1, (Date.now() - startedAt) / 1000)
      options?.onProgress?.({
        uploadId,
        completedChunks,
        totalChunks,
        uploadedBytes,
        totalBytes: blob.size,
        pct: Math.round((completedChunks / totalChunks) * 100),
        bytesPerSec: uploadedBytes / elapsed,
      })
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, totalChunks) }, () => worker()))
  return { uploadId, totalChunks, name }
}

export async function attachUpload(
  fd: FormData,
  field: string,
  blob: Blob,
  name: string,
  mime: string,
  onNote?: (note: string) => void,
  onProgress?: (pct: number) => void
): Promise<void> {
  if (blob.size <= DIRECT_UPLOAD_MAX) {
    fd.append(field, blob, name)
    return
  }
  const res = await uploadChunkedFile(blob, name, mime, {
    onProgress: (p) => {
      onProgress?.(p.pct)
      onNote?.(
        p.retrying
          ? `Retrying ${name} (attempt ${p.retrying + 1}) — ${p.pct}%…`
          : `Uploading ${name} — part ${p.completedChunks} of ${p.totalChunks} (${p.pct}%)…`
      )
    },
  })
  fd.append(`${field}UploadId`, res.uploadId)
  fd.append(`${field}Name`, name)
  fd.append(`${field}TotalChunks`, String(res.totalChunks))
}

export function timeAgo(date: string | Date): string {
  const d = typeof date === 'string' ? new Date(date) : date
  const s = Math.floor((Date.now() - d.getTime()) / 1000)
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} minute${m > 1 ? 's' : ''} ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} hour${h > 1 ? 's' : ''} ago`
  const days = Math.floor(h / 24)
  if (days < 30) return `${days} day${days > 1 ? 's' : ''} ago`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months} month${months > 1 ? 's' : ''} ago`
  return `${Math.floor(months / 12)} year${months >= 24 ? 's' : ''} ago`
}

export function fmtDate(date: string | Date): string {
  const d = typeof date === 'string' ? new Date(date) : date
  return d.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', year: 'numeric' })
}

export function fmtCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M+`
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}K+`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`
  return String(n)
}

// v2 short genre list — see src/lib/genres.ts (legacy genres fold into their
// closest shelf via GENRE_FOLD so old games still surface while browsing)
export const GENRES = SHORT_GENRES
export { GENRE_FOLD }

export const SUBGENRE_IDEAS = [
  'Arena Fighter', 'Shooter', 'Building', 'Parkour', 'Sandbox', 'Sword Duel',
  'Incremental Simulator', 'Survival', 'Racing', 'Magic Simulator', 'Roleplay',
  'Tower Defense', 'Trading', 'Obstacle Course', 'Zombie Apocalypse',
]

// client-safe retro blockhead avatar (matches seeded style)
function hashSeed(seed: string): number {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = ((h << 5) - h + seed.charCodeAt(i)) | 0
  return Math.abs(h)
}

/* Google-style letter avatar: if someone has no photo, show the first
   letter of their name on a stable color picked from their username.
   Palette is deliberately narrow — the site has ONE main color (blue),
   so the avatar chips stay inside the blue/slate/teal family instead of
   turning every member list into a rainbow wall. */
const LETTER_COLORS = ['#0d69ac', '#2e7dc4', '#5b8db8', '#16a085', '#34495e', '#5d7a94', '#3a6b8a', '#6e8ca8']

export function letterAvatar(name: string): string {
  const clean = (name || '?').trim()
  const letter = (clean.replace(/[^A-Za-z0-9]/g, '').charAt(0) || clean.charAt(0) || '?').toUpperCase()
  const color = LETTER_COLORS[hashSeed(clean.toLowerCase()) % LETTER_COLORS.length]
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 100 100"><rect width="100" height="100" fill="${color}"/><text x="50" y="50" text-anchor="middle" dominant-baseline="central" font-family="Verdana, Arial, sans-serif" font-size="52" fill="#ffffff">${letter}</text></svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}
const SKIN = ['#F6C89F', '#FFD34E', '#F0B27A', '#EAB98B', '#FFCC66', '#F5CBA7']
const SHIRT = ['#1F7AB8', '#2ECC71', '#C0392B', '#8E44AD', '#16A085', '#D35400', '#2C3E50', '#C2185B']
const PANTS = ['#2C6E31', '#34495E', '#5D4037', '#4A4A4A', '#1A5276', '#6E2C00']
const pick = <T,>(arr: T[], h: number, salt: number): T => arr[(h + salt * 7919) % arr.length]

export function clientAvatar(seed: string): string {
  const h = hashSeed(seed)
  const skin = pick(SKIN, h, 1)
  const shirt = pick(SHIRT, h, 2)
  const pants = pick(PANTS, h, 3)
  const bgA = pick(['#BFE8FF', '#D8F0D8', '#FDEBD0', '#E8DAEF', '#D6EAF8'], h, 4)
  const bgB = pick(['#7FC4E8', '#A9DFBF', '#F5CBA7', '#D2B4DE', '#85C1E9'], h, 5)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 100 100"><defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${bgA}"/><stop offset="1" stop-color="${bgB}"/></linearGradient></defs><rect width="100" height="100" fill="url(#bg)"/><rect x="0" y="82" width="100" height="18" fill="#4E9A4E"/><rect x="0" y="82" width="100" height="3" fill="#5FB35F"/><rect x="38" y="62" width="10" height="24" fill="${pants}" stroke="#00000033"/><rect x="52" y="62" width="10" height="24" fill="${pants}" stroke="#00000033"/><rect x="34" y="40" width="32" height="24" fill="${shirt}" stroke="#00000033"/><rect x="24" y="40" width="9" height="24" fill="${skin}" stroke="#00000033"/><rect x="67" y="40" width="9" height="24" fill="${skin}" stroke="#00000033"/><rect x="35" y="12" width="30" height="28" fill="${skin}" stroke="#00000044"/><circle cx="44" cy="25" r="2.6" fill="#1a1a1a"/><circle cx="56" cy="25" r="2.6" fill="#1a1a1a"/><path d="M 42 31 Q 50 38 58 31" stroke="#1a1a1a" stroke-width="2.2" fill="none" stroke-linecap="round"/></svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}
