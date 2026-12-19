import { NextRequest, NextResponse } from 'next/server'
import { getUserFromReq, isUserAdmin } from '@/lib/auth/auth'
import {
  COLORWORLD_CORS,
  deleteStoredFileIfUnused,
  finalizeMapAssetUpload,
  isValidExt,
  loadColorWorldCatalog,
  loadColorWorldVotes,
  parseUploadedScripts,
  sanitizeSpawn,
  saveColorWorldCatalog,
  saveColorWorldVotes,
} from '@/lib/games/colorworldMaps'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: COLORWORLD_CORS })
}

function canEditMap(
  user: { id: string; username: string; role?: string },
  entry: { authorId?: string; author?: string }
): boolean {
  if (isUserAdmin(user)) return true
  if (entry.authorId && entry.authorId === user.id) return true
  if (entry.author && entry.author.trim().toLowerCase() === user.username.trim().toLowerCase()) return true
  return false
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ mapId: string }> }) {
  try {
    const user = await getUserFromReq(req)
    if (!user) {
      return NextResponse.json(
        { ok: false, error: 'Please sign in with your RetroBlox account password to edit this map.' },
        { status: 401, headers: COLORWORLD_CORS }
      )
    }

    const { mapId } = await params
    const targetId = decodeURIComponent(mapId || '').trim()
    const catalog = await loadColorWorldCatalog()
    const idx = catalog.findIndex((m) => m.id === targetId)
    if (idx < 0) {
      return NextResponse.json({ ok: false, error: 'Map not found' }, { status: 404, headers: COLORWORLD_CORS })
    }

    const entry = catalog[idx]
    if (!canEditMap(user, entry)) {
      return NextResponse.json(
        { ok: false, error: 'Only the map creator or an admin can modify this map.' },
        { status: 403, headers: COLORWORLD_CORS }
      )
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ ok: false, error: 'Invalid request JSON' }, { status: 400, headers: COLORWORLD_CORS })
    }

    if (typeof body.title === 'string' && body.title.trim()) {
      entry.title = body.title.trim().slice(0, 80)
    }
    if (typeof body.description === 'string') {
      entry.description = body.description.trim().slice(0, 800)
    }
    if (Array.isArray(body.spawn)) {
      entry.spawn = sanitizeSpawn(body.spawn)
    }
    if (typeof body.total === 'number' && Number.isFinite(body.total) && body.total > 0) {
      entry.total = Math.max(1, Math.min(250000, Math.round(body.total)))
    }

    const filesToCleanup: string[] = []

    if (body.fileUploadId || body.fileB64) {
      const rawExt = typeof body.ext === 'string' ? body.ext.trim().toLowerCase() : entry.ext || '.tscn'
      if (!isValidExt(rawExt)) {
        return NextResponse.json(
          { ok: false, error: 'Unsupported map format. Upload .tscn, .scn, .glb, or .gltf files.' },
          { status: 400, headers: COLORWORLD_CORS }
        )
      }
      const ext = rawExt
      const newFile = await finalizeMapAssetUpload({
        uploadId: body.fileUploadId,
        b64: body.fileB64,
        fileName: typeof body.fileName === 'string' ? body.fileName : `map${ext}`,
        mimeType: ext === '.cwmap' ? 'application/json' : 'application/octet-stream',
        userId: user.id,
        expectedChunks: typeof body.expectedChunks === 'number' ? body.expectedChunks : undefined,
      })
      if (newFile) {
        if (entry.fileId && entry.fileId !== newFile.id) filesToCleanup.push(entry.fileId)
        entry.fileId = newFile.id
        entry.fileName = newFile.filename
        entry.ext = ext
      }
    }

    if (Array.isArray(body.scripts)) {
      const nextScripts = await parseUploadedScripts(body.scripts, user.id)
      if (Array.isArray(entry.scriptFiles)) {
        for (const oldSf of entry.scriptFiles) {
          if (oldSf?.fileId) filesToCleanup.push(oldSf.fileId)
        }
      }
      entry.scriptFiles = nextScripts
    }

    if (body.updatePhotoUploadId || body.updatePhotoB64) {
      const pIdx = Number(body.updatePhotoIdx ?? 0)
      const savedPhoto = await finalizeMapAssetUpload({
        uploadId: body.updatePhotoUploadId,
        b64: body.updatePhotoB64,
        fileName: typeof body.updatePhotoName === 'string' ? body.updatePhotoName : 'thumb.png',
        mimeType: 'image/png',
        userId: user.id,
      })
      if (savedPhoto) {
        if (!Array.isArray(entry.photoFileIds)) entry.photoFileIds = []
        if (Number.isInteger(pIdx) && pIdx >= 0 && pIdx < entry.photoFileIds.length) {
          const oldId = entry.photoFileIds[pIdx]
          if (oldId && oldId !== savedPhoto.id) filesToCleanup.push(oldId)
          entry.photoFileIds[pIdx] = savedPhoto.id
        } else {
          entry.photoFileIds.unshift(savedPhoto.id)
        }
      }
    }

    if (body.addPhotoUploadId || body.addPhotoB64) {
      const savedPhoto = await finalizeMapAssetUpload({
        uploadId: body.addPhotoUploadId,
        b64: body.addPhotoB64,
        fileName: typeof body.addPhotoName === 'string' ? body.addPhotoName : 'thumb.png',
        mimeType: 'image/png',
        userId: user.id,
      })
      if (savedPhoto) {
        if (!Array.isArray(entry.photoFileIds)) entry.photoFileIds = []
        if (entry.photoFileIds.length < 10) {
          entry.photoFileIds.push(savedPhoto.id)
        }
      }
    }

    if (typeof body.removePhotoIdx === 'number' && Number.isInteger(body.removePhotoIdx)) {
      if (Array.isArray(entry.photoFileIds) && entry.photoFileIds.length > 1) {
        const rIdx = body.removePhotoIdx
        if (rIdx >= 0 && rIdx < entry.photoFileIds.length) {
          const [removed] = entry.photoFileIds.splice(rIdx, 1)
          if (removed) filesToCleanup.push(removed)
        }
      }
    }

    entry.updatedAt = Math.floor(Date.now() / 1000)
    catalog[idx] = entry
    await saveColorWorldCatalog(catalog)

    for (const fid of filesToCleanup) {
      await deleteStoredFileIfUnused(fid, catalog)
    }

    return NextResponse.json({ ok: true, map: entry }, { headers: COLORWORLD_CORS })
  } catch (err: any) {
    console.error('PATCH /api/colorworld/maps/[mapId] failed:', err)
    return NextResponse.json(
      { ok: false, error: err?.message || 'Failed to update map' },
      { status: 500, headers: COLORWORLD_CORS }
    )
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ mapId: string }> }) {
  try {
    const user = await getUserFromReq(req)
    if (!user) {
      return NextResponse.json({ ok: false, error: 'Login required' }, { status: 401, headers: COLORWORLD_CORS })
    }

    const { mapId } = await params
    const targetId = decodeURIComponent(mapId || '').trim()
    const catalog = await loadColorWorldCatalog()
    const idx = catalog.findIndex((m) => m.id === targetId)
    if (idx < 0) {
      return NextResponse.json({ ok: false, error: 'Map not found' }, { status: 404, headers: COLORWORLD_CORS })
    }

    const target = catalog[idx]
    if (!canEditMap(user, target)) {
      return NextResponse.json(
        { ok: false, error: 'Only the map creator or Nexico8225 can delete this map.' },
        { status: 403, headers: COLORWORLD_CORS }
      )
    }

    catalog.splice(idx, 1)
    await saveColorWorldCatalog(catalog)

    const votes = await loadColorWorldVotes()
    if (votes[targetId]) {
      delete votes[targetId]
      await saveColorWorldVotes(votes)
    }

    await deleteStoredFileIfUnused(target.fileId, catalog)
    if (Array.isArray(target.photoFileIds)) {
      for (const pid of target.photoFileIds) {
        await deleteStoredFileIfUnused(pid, catalog)
      }
    }
    if (Array.isArray(target.scriptFiles)) {
      for (const sf of target.scriptFiles) {
        if (sf?.fileId) await deleteStoredFileIfUnused(sf.fileId, catalog)
      }
    }

    return NextResponse.json({ ok: true, deletedId: targetId }, { headers: COLORWORLD_CORS })
  } catch (err: any) {
    console.error('DELETE /api/colorworld/maps/[mapId] failed:', err)
    return NextResponse.json(
      { ok: false, error: err?.message || 'Failed to delete map' },
      { status: 500, headers: COLORWORLD_CORS }
    )
  }
}
