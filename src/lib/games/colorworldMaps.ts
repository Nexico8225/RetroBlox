import { randomBytes } from 'crypto'
import path from 'path'
import { db } from '@/lib/db/db'
import { resolveGameUpload, UPLOAD_DIR } from '@/lib/social/uploads'

export const COLORWORLD_MAPS_GAME_ID = 'colorworld_maps'
export const COLORWORLD_MAPS_USER_ID = 'public'
export const CATALOG_KEY = 'catalog_v1'
export const VOTES_KEY = 'votes_v1'

export const COLORWORLD_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
} as const

export interface ColorWorldComment {
  author: string
  pfp: string
  text: string
  time: string
  timestamp: number
}

export interface ColorWorldScriptRef {
  fileId: string
  fileName: string
}

export interface ColorWorldMapEntry {
  id: string
  scene_map: string
  title: string
  author: string
  authorId: string
  description: string
  fileId: string
  fileName: string
  ext: string
  photoFileIds: string[]
  scriptFiles?: ColorWorldScriptRef[]
  total: number
  theme: string
  spawn: [number, number, number]
  likes: number
  dislikes: number
  comments: ColorWorldComment[]
  createdAt: number
  updatedAt: number
}

export type VotesByMap = Record<string, Record<string, 'like' | 'dislike'>>

export async function loadColorWorldCatalog(): Promise<ColorWorldMapEntry[]> {
  const row = await db.gameData.findUnique({
    where: {
      gameId_userId_key: {
        gameId: COLORWORLD_MAPS_GAME_ID,
        userId: COLORWORLD_MAPS_USER_ID,
        key: CATALOG_KEY,
      },
    },
  })
  if (!row?.value) return []
  try {
    const parsed = JSON.parse(row.value)
    return Array.isArray(parsed) ? (parsed as ColorWorldMapEntry[]) : []
  } catch {
    return []
  }
}

export async function saveColorWorldCatalog(maps: ColorWorldMapEntry[]): Promise<void> {
  const value = JSON.stringify(maps)
  await db.gameData.upsert({
    where: {
      gameId_userId_key: {
        gameId: COLORWORLD_MAPS_GAME_ID,
        userId: COLORWORLD_MAPS_USER_ID,
        key: CATALOG_KEY,
      },
    },
    create: {
      gameId: COLORWORLD_MAPS_GAME_ID,
      userId: COLORWORLD_MAPS_USER_ID,
      key: CATALOG_KEY,
      value,
    },
    update: { value },
  })
}

export async function loadColorWorldVotes(): Promise<VotesByMap> {
  const row = await db.gameData.findUnique({
    where: {
      gameId_userId_key: {
        gameId: COLORWORLD_MAPS_GAME_ID,
        userId: COLORWORLD_MAPS_USER_ID,
        key: VOTES_KEY,
      },
    },
  })
  if (!row?.value) return {}
  try {
    const parsed = JSON.parse(row.value)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as VotesByMap
    }
    return {}
  } catch {
    return {}
  }
}

export async function saveColorWorldVotes(votes: VotesByMap): Promise<void> {
  const value = JSON.stringify(votes)
  await db.gameData.upsert({
    where: {
      gameId_userId_key: {
        gameId: COLORWORLD_MAPS_GAME_ID,
        userId: COLORWORLD_MAPS_USER_ID,
        key: VOTES_KEY,
      },
    },
    create: {
      gameId: COLORWORLD_MAPS_GAME_ID,
      userId: COLORWORLD_MAPS_USER_ID,
      key: VOTES_KEY,
      value,
    },
    update: { value },
  })
}

/**
 * Resolve either a previously chunk-uploaded file (`uploadId`) or a small direct base64 payload
 * into a durable `UploadedFile` record servable via `/api/files/{id}`.
 */
export async function finalizeMapAssetUpload(opts: {
  uploadId?: unknown
  b64?: unknown
  fileName?: string
  mimeType?: string
  userId?: string
  expectedChunks?: number
}): Promise<{ id: string; filename: string; size: number } | null> {
  const rawUploadId = typeof opts.uploadId === 'string' ? opts.uploadId.trim() : ''
  const safeName = (typeof opts.fileName === 'string' && opts.fileName.trim() ? opts.fileName.trim() : 'map.bin')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .slice(-80) || 'map.bin'
  const mime = typeof opts.mimeType === 'string' && opts.mimeType.trim() ? opts.mimeType.trim() : 'application/octet-stream'

  if (rawUploadId && /^[a-zA-Z0-9_-]{8,64}$/.test(rawUploadId)) {
    const resolved = await resolveGameUpload(null, rawUploadId, safeName, opts.userId, opts.expectedChunks)
    if (resolved) return resolved
  }

  const rawB64 = typeof opts.b64 === 'string' ? opts.b64.trim() : ''
  if (rawB64.length > 0) {
    let buf: Buffer
    try {
      buf = Buffer.from(rawB64, 'base64')
    } catch {
      return null
    }
    if (buf.length === 0 || buf.length > 4 * 1024 * 1024) return null
    const id = randomBytes(12).toString('hex')
    await db.uploadedFile.create({
      data: {
        id,
        filename: safeName,
        path: path.join(UPLOAD_DIR, `${id}_${safeName}`),
        mimeType: mime,
        size: buf.length,
        data: new Uint8Array(buf),
      },
    })
    return { id, filename: safeName, size: buf.length }
  }

  return null
}

export async function parseUploadedScripts(
  rawScripts: unknown,
  userId: string
): Promise<ColorWorldScriptRef[]> {
  const result: ColorWorldScriptRef[] = []
  if (!Array.isArray(rawScripts)) return result
  for (let i = 0; i < Math.min(32, rawScripts.length); i++) {
    const sItem = rawScripts[i] as Record<string, unknown> | null
    if (!sItem || typeof sItem !== 'object') continue
    const rawName = typeof sItem.fileName === 'string' ? path.basename(sItem.fileName.trim()) : `script_${i}.gd`
    const safeScriptName = rawName.toLowerCase().endsWith('.gd') ? rawName : `${rawName}.gd`
    const savedScript = await finalizeMapAssetUpload({
      uploadId: sItem.uploadId,
      b64: sItem.b64,
      fileName: safeScriptName,
      mimeType: 'text/plain',
      userId,
    })
    if (savedScript) {
      result.push({ fileId: savedScript.id, fileName: safeScriptName })
    }
  }
  return result
}

export async function deleteStoredFileIfUnused(fileId: string, remainingMaps: ColorWorldMapEntry[]): Promise<void> {
  if (!fileId) return
  const stillUsed = remainingMaps.some(
    (m) =>
      m.fileId === fileId ||
      (Array.isArray(m.photoFileIds) && m.photoFileIds.includes(fileId)) ||
      (Array.isArray(m.scriptFiles) && m.scriptFiles.some((sf) => sf.fileId === fileId))
  )
  if (stillUsed) return
  try {
    await db.uploadedFile.delete({ where: { id: fileId } }).catch(() => {})
    await db.uploadedFile.deleteMany({
      where: {
        path: { startsWith: `keep:${fileId}:` },
      },
    }).catch(() => {})
  } catch {}
}

export function sanitizeSpawn(raw: unknown): [number, number, number] {
  if (Array.isArray(raw) && raw.length >= 3) {
    const x = Number(raw[0])
    const y = Number(raw[1])
    const z = Number(raw[2])
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      return [x, y, z]
    }
  }
  return [0, 3.5, 0]
}

export function isValidExt(ext: string): boolean {
  return ['.cwmap', '.tscn', '.scn', '.glb', '.gltf'].includes(ext.toLowerCase())
}

export function buildMapIdFromTitle(title: string, existing: ColorWorldMapEntry[]): string {
  const baseSlug = title
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 42) || 'CustomMap'
  const stamp = Math.floor(Date.now() / 1000)
  let candidate = `Comm_${baseSlug}_${stamp}`
  const taken = new Set(existing.map((m) => m.id.toLowerCase()))
  let n = 1
  while (taken.has(candidate.toLowerCase())) {
    candidate = `Comm_${baseSlug}_${stamp}_${n++}`
  }
  return candidate
}
