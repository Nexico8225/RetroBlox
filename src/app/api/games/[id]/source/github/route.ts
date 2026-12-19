import { randomBytes } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db/db'
import { getUserFromReq } from '@/lib/auth/auth'
import { resolveGameUpload } from '@/lib/social/uploads'

export const runtime = 'nodejs'
export const maxDuration = 60
export const dynamic = 'force-dynamic'

const MAX_ARCHIVE_BYTES = 40 * 1024 * 1024
const CHUNK_BYTES = Math.floor(2.8 * 1024 * 1024)

class SourceImportError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

function parseGitHubRepo(input: string): { owner: string; repo: string; branchFromUrl?: string } | null {
  let normalized = input.trim()
  const ssh = normalized.match(/^git@github\.com:([^/]+\/[^/]+)$/i)
  if (ssh) normalized = `https://github.com/${ssh[1]}`

  let url: URL
  try {
    url = new URL(normalized)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || !['github.com', 'www.github.com'].includes(url.hostname.toLowerCase())) return null

  const parts = url.pathname.split('/').filter(Boolean)
  if (parts.length < 2) return null
  const owner = parts[0]
  const repo = parts[1].replace(/\.git$/i, '')
  if (!/^[A-Za-z0-9-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null

  let branchFromUrl: string | undefined
  if (parts[2] === 'tree' && parts.length > 3) {
    try {
      branchFromUrl = decodeURIComponent(parts.slice(3).join('/'))
    } catch {
      return null
    }
  }
  return { owner, repo, branchFromUrl }
}

async function readBoundedArchive(response: Response): Promise<Buffer> {
  const length = Number(response.headers.get('content-length') || 0)
  if (length > MAX_ARCHIVE_BYTES) throw new SourceImportError('Repository ZIP is larger than 40 MB.', 413)
  if (!response.body) throw new SourceImportError('GitHub returned an empty archive.', 502)

  const reader = response.body.getReader()
  const parts: Buffer[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    total += value.byteLength
    if (total > MAX_ARCHIVE_BYTES) {
      await reader.cancel()
      throw new SourceImportError('Repository ZIP is larger than 40 MB.', 413)
    }
    parts.push(Buffer.from(value))
  }

  const archive = Buffer.concat(parts, total)
  if (archive.length < 4 || archive[0] !== 0x50 || archive[1] !== 0x4b) {
    throw new SourceImportError('GitHub did not return a ZIP archive. Check the repository and branch.', 502)
  }
  return archive
}

/** Import a public GitHub repository snapshot as the game's downloadable source ZIP. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUserFromReq(req)
  if (!user) return NextResponse.json({ error: 'Login required' }, { status: 401 })

  const { id } = await params
  const game = await db.game.findUnique({ where: { id }, select: { id: true, creatorId: true } })
  if (!game) return NextResponse.json({ error: 'Game not found' }, { status: 404 })
  if (game.creatorId !== user.id) return NextResponse.json({ error: 'Only the game owner can import its source.' }, { status: 403 })

  const body = (await req.json().catch(() => null)) as { repoUrl?: unknown; branch?: unknown } | null
  const repoUrl = typeof body?.repoUrl === 'string' ? body.repoUrl.trim() : ''
  const requestedBranch = typeof body?.branch === 'string' ? body.branch.trim() : ''
  const parsed = parseGitHubRepo(repoUrl)
  if (!parsed) {
    return NextResponse.json({ error: 'Enter a public GitHub repository URL, such as https://github.com/owner/repo.' }, { status: 400 })
  }
  if (requestedBranch.length > 255 || /[\u0000-\u001f\u007f]/.test(requestedBranch)) {
    return NextResponse.json({ error: 'Branch name is invalid or too long.' }, { status: 400 })
  }

  const timeout = AbortSignal.timeout(45_000)
  try {
    const metadataResponse = await fetch(`https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'RetroBlox-Source-Importer' },
      signal: timeout,
    })
    if (metadataResponse.status === 404) {
      return NextResponse.json({ error: 'Repository not found or it is private. Only public repositories can be imported.' }, { status: 404 })
    }
    if (metadataResponse.status === 403 || metadataResponse.status === 429) {
      return NextResponse.json({ error: 'GitHub is rate-limiting repository imports. Try again in a little while.' }, { status: 429 })
    }
    if (!metadataResponse.ok) {
      return NextResponse.json({ error: 'GitHub could not load that repository.' }, { status: 502 })
    }
    const metadata = (await metadataResponse.json()) as { default_branch?: unknown; private?: unknown }
    if (metadata.private === true) {
      return NextResponse.json({ error: 'Only public repositories can be imported.' }, { status: 400 })
    }

    const branch = requestedBranch || parsed.branchFromUrl || (typeof metadata.default_branch === 'string' ? metadata.default_branch : '')
    if (!branch || branch.length > 255 || /[\u0000-\u001f\u007f]/.test(branch)) {
      return NextResponse.json({ error: 'Could not determine a valid repository branch.' }, { status: 400 })
    }

    const archiveRef = branch.split('/').map(encodeURIComponent).join('/')
    const archiveResponse = await fetch(`https://codeload.github.com/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/zip/refs/heads/${archiveRef}`, {
      headers: { 'User-Agent': 'RetroBlox-Source-Importer' },
      signal: timeout,
    })
    if (archiveResponse.status === 404) {
      return NextResponse.json({ error: `Branch "${branch}" was not found in that repository.` }, { status: 404 })
    }
    if (!archiveResponse.ok) {
      return NextResponse.json({ error: 'GitHub could not download that branch ZIP.' }, { status: 502 })
    }

    const archive = await readBoundedArchive(archiveResponse)
    const safeBranch = branch.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'source'
    const filename = `${parsed.repo}-${safeBranch}.zip`.slice(0, 80)
    const uploadId = randomBytes(16).toString('hex')
    const chunks = Math.ceil(archive.length / CHUNK_BYTES)

    try {
      for (let idx = 0; idx < chunks; idx++) {
        const chunk = archive.subarray(idx * CHUNK_BYTES, Math.min(archive.length, (idx + 1) * CHUNK_BYTES))
        await db.uploadedFile.create({
          data: {
            filename,
            path: `chunk:${uploadId}:${String(idx).padStart(5, '0')}`,
            mimeType: 'application/zip',
            size: chunk.length,
            data: new Uint8Array(chunk),
          },
        })
      }
    } catch (error) {
      await db.uploadedFile.deleteMany({ where: { path: { startsWith: `chunk:${uploadId}:` } } }).catch(() => {})
      throw error
    }

    const saved = await resolveGameUpload(null, uploadId, filename, user.id, chunks)
    if (!saved) return NextResponse.json({ error: 'Could not store the repository ZIP.' }, { status: 500 })

    await db.game.update({
      where: { id: game.id },
      data: { sourceFileId: saved.id, sourceFileName: filename, updatedAt: new Date() },
    })

    return NextResponse.json({ ok: true, sourceFileId: saved.id, sourceFileName: filename, branch, size: archive.length })
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      return NextResponse.json({ error: 'GitHub took too long to return the repository ZIP. Try again.' }, { status: 504 })
    }
    if (error instanceof SourceImportError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    return NextResponse.json({ error: 'GitHub import failed while saving the source ZIP.' }, { status: 500 })
  }
}
