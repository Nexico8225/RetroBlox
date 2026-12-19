'use client'

import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useRetro, api, fmtDate, fmtCount, timeAgo, DIRECT_UPLOAD_MAX, attachUpload, uploadChunkedFile, GENRES, type RetroUser } from '@/lib/economy/store'
import { FxToolbar, FxText } from '@/lib/ui/textfx'
import { Avatar, OnlineDot } from '@/components/retro/layout/Shell'
import { GameSummary, ThumbIcon } from '@/components/retro/layout/HomeView'
import { mediaRender } from '@/components/retro/social/ChatView'
import { RetroVideoPlayer } from '@/components/retro/media/RetroVideoPlayer'

interface CommentT {
  id: string
  text: string
  parentId?: string | null
  createdAt: string
  mediaFileId?: string | null
  mediaType?: string | null
  mediaName?: string | null
  rating?: number | null
  rec?: number | null
  upIds?: string | string[]
  user: { id: string; username: string; avatarUrl: string | null; role?: string; online?: boolean; lastSeen: string }
}

interface GameMedia {
  fileId: string
  type: string // "video" | "image"
  name: string
}

interface GameDetail extends Omit<GameSummary, 'creator'> {
  description: string
  fileId: string | null
  fileName: string | null
  sourceFileId: string | null
  sourceFileName: string | null
  favorites: number
  views: number
  gem: boolean
  media: GameMedia[]
  group: { id: string; name: string } | null
  comments: CommentT[]
  myLike: number
  myFavorite: boolean
  isOwner: boolean
  reviewStats: {
    avgRating: number | null
    positivePct: number | null
    reviewCount: number
    recCount: number
    notRecCount: number
  }
  playtime?: {
    totalSeconds: number
    players: number
    sessions: number
    avgSeconds: number
  }
  creator: GameSummary['creator'] & { role?: string; createdAt?: string; lastSeen?: string }
}

/* seconds -> "1h 23m" / "45m" for the playtime stat row */
function fmtDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return h > 0 ? `${h}h ${m}m` : `${Math.max(1, m)}m`
}

function parseUpIds(v: string | string[] | undefined | null): string[] {
  if (Array.isArray(v)) return v
  if (!v) return []
  try {
    const p = JSON.parse(v)
    return Array.isArray(p) ? p : []
  } catch {
    return []
  }
}

export function GameDetailView({ id }: { id: string }) {
  const { user, setToast } = useRetro()
  const router = useRouter()
  const isAdmin = user?.role === 'admin'
  const [game, setGame] = useState<GameDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [downloaded, setDownloaded] = useState(false)
  const [busy, setBusy] = useState(false)

  /* Steam-style media gallery index */
  const [mediaIdx, setMediaIdx] = useState(0)

  /* review composer state */
  const [reviewText, setReviewText] = useState('')
  const [reviewRec, setReviewRec] = useState<1 | 0 | null>(null)
  const [reviewStars, setReviewStars] = useState<number | null>(null)
  const [reviewFile, setReviewFile] = useState<File | null>(null)
  const reviewFileRef = useRef<HTMLInputElement>(null)
  const reviewTaRef = useRef<HTMLTextAreaElement>(null)
  const replyTaRef = useRef<HTMLTextAreaElement>(null)
  const [postingReview, setPostingReview] = useState(false)
  const [helpfulMarked, setHelpfulMarked] = useState<Record<string, boolean>>({})
  /* replies: which review is the reply box open under + the draft text */
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [replyText, setReplyText] = useState('')
  const [postingReply, setPostingReply] = useState(false)

  const [mediaFile, setMediaFile] = useState<File | null>(null)
  const mediaInputRef = useRef<HTMLInputElement>(null)
  const [updating, setUpdating] = useState(false)
  const [editForm, setEditForm] = useState({ name: '', description: '', genre: 'Adventure', subgenre: '', engine: 'Godot', maturity: 'Minimal' })
  const updateFileRef = useRef<HTMLInputElement>(null)
  const updateSrcRef = useRef<HTMLInputElement>(null)
  const iconInputRef = useRef<HTMLInputElement>(null)
  const thumbInputRef = useRef<HTMLInputElement>(null)
  const [githubRepoUrl, setGithubRepoUrl] = useState('')
  const [githubBranch, setGithubBranch] = useState('')

  /* 1-Click Launch Protocol state */
  const [launching, setLaunching] = useState(false)
  const [launchModalOpen, setLaunchModalOpen] = useState(false)
  const [lastLaunchUri, setLastLaunchUri] = useState('')
  const [isInstalledWeb, setIsInstalledWeb] = useState(false)
  const [installProgress, setInstallProgress] = useState<number | null>(null)
  const [installStatus, setInstallStatus] = useState<string>('')

  const load = useCallback(async () => {
    try {
      const res = await api<{ game: GameDetail }>(`/api/games/${id}`)
      setGame(res.game)
      setEditForm({
        name: res.game.name,
        description: res.game.description || '',
        genre: res.game.genre || 'Adventure',
        subgenre: res.game.subgenre || '',
        engine: res.game.engine || 'Other',
        maturity: res.game.maturity || 'Minimal',
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load game')
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    load()
    setDownloaded(localStorage.getItem(`rb_dl_${id}`) === '1')
    setIsInstalledWeb(localStorage.getItem(`rb_web_installed_${id}`) === '1' || localStorage.getItem(`rb_dl_${id}`) === '1')
  }, [load, id])

  /* one view per browser session per game (dev analytics feed off this) */
  useEffect(() => {
    if (!id) return
    const key = `rb_view_${id}`
    if (sessionStorage.getItem(key)) return
    sessionStorage.setItem(key, '1')
    api(`/api/games/${id}/view`, { method: 'POST' }).catch(() => {})
  }, [id])

  /* real per-page tab title once the game loads */
  useEffect(() => {
    if (game) document.title = `${game.name} - RetroBlox`
  }, [game])

  /* ---- 1-Click Launch Protocol / Play / Download ---- */

  async function launchClient() {
    if (!user) {
      router.push('/login')
      return
    }
    if (!game?.fileId) {
      setToast('No game package or build file available for this game.')
      setTimeout(() => setToast(null), 2500)
      return
    }

    setLaunching(true)
    setLaunchModalOpen(true)

    try {
      // 1. Best-effort log play for "Games You've Played" rail
      api(`/api/games/${game.id}/play`, { method: 'POST' }).catch(() => {})

      // 2. Pre-warm file metadata only (do NOT download 200MB+ build inside browser while launcher downloads)
      fetch(`/api/files/${game.fileId}?info=1`).catch(() => {})

      // 3. Obtain signed v2 bearer token from /api/platform/launch-token
      // (client cookie is httpOnly, so the endpoint reads it securely server-side)
      let token = document.cookie.match(/(?:^|;\s*)rb_session=([^;]+)/)?.[1] || ''
      let username = user?.username || ''
      try {
        const tokenRes = await api<{ ok: boolean; token?: string; username?: string }>('/api/platform/launch-token')
        if (tokenRes?.token) token = tokenRes.token
        if (tokenRes?.username) username = tokenRes.username
      } catch {
        // fallback to cookie if any
      }

      // 4. Construct protocol URI per Argon's SDK contract
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://retro-blox.vercel.app'
      const pkgUrl = game.fileId.startsWith('http') ? game.fileId : `${origin}/api/files/${game.fileId}`
      const uri = `retroblox://play?gameId=${encodeURIComponent(game.id)}&gameName=${encodeURIComponent(game.name)}&token=${encodeURIComponent(token)}&pkgUrl=${encodeURIComponent(pkgUrl)}&username=${encodeURIComponent(username)}`
      setLastLaunchUri(uri)

      // 5. Trigger the desktop launcher via custom protocol
      window.location.href = uri

      localStorage.setItem(`rb_dl_${game.id}`, '1')
      setDownloaded(true)
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Could not launch RetroBlox')
      setTimeout(() => setToast(null), 2600)
    } finally {
      setLaunching(false)
    }
  }

  function playNow() {
    launchClient()
  }

  async function installAndPlayWeb() {
    if (!user) {
      router.push('/login')
      return
    }
    if (!game?.fileId) {
      setToast('No game package or executable available for this game.')
      setTimeout(() => setToast(null), 2500)
      return
    }

    setLaunchModalOpen(true)
    setInstallProgress(15)
    setInstallStatus('Connecting to RetroBlox cloud...')

    try {
      await new Promise((r) => setTimeout(r, 400))
      setInstallProgress(40)
      setInstallStatus('Mounting game package into web storage...')

      const res = await api<{ downloads: number; fileUrl: string }>(`/api/games/${game.id}/download`, {
        method: 'POST',
      }).catch(() => null)
      if (res?.downloads) {
        setGame((g) => (g ? { ...g, downloads: res.downloads } : null))
      }

      await new Promise((r) => setTimeout(r, 450))
      setInstallProgress(75)
      setInstallStatus('Configuring RetroBlox Launcher connection...')

      await new Promise((r) => setTimeout(r, 400))
      setInstallProgress(100)
      setInstallStatus('Installed on Web! Starting launcher...')

      localStorage.setItem(`rb_web_installed_${game.id}`, '1')
      localStorage.setItem(`rb_dl_${game.id}`, '1')
      setIsInstalledWeb(true)
      setDownloaded(true)

      await new Promise((r) => setTimeout(r, 350))
      setInstallProgress(null)
      setInstallStatus('')

      await launchClient()
    } catch (e) {
      setInstallProgress(null)
      setInstallStatus('')
      setToast(e instanceof Error ? e.message : 'Installation failed')
      setTimeout(() => setToast(null), 2500)
    }
  }

  async function doDownload() {
    if (!user) {
      router.push('/login')
      return
    }
    if (!game || busy) return
    setBusy(true)
    try {
      const res = await api<{ downloads: number; fileUrl: string }>(`/api/games/${game.id}/download`, {
        method: 'POST',
      }).catch(() => null)
      if (res?.downloads) {
        setGame((g) => (g ? { ...g, downloads: res.downloads } : null))
      }
      await launchClient()
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Launch failed')
      setTimeout(() => setToast(null), 2600)
    } finally {
      setBusy(false)
    }
  }

  function downloadDirectFile() {
    if (!game?.fileId) return
    const dlUrl = `/api/files/${game.fileId}?dl=1&game=${game.id}`
    const dlName = game.fileName || `${game.name}.rbxpkg`
    window.open(`/download?u=${encodeURIComponent(dlUrl)}&n=${encodeURIComponent(dlName)}`, '_blank')
  }

  function triggerFile(url: string, name: string) {
    const a = document.createElement('a')
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  /* ---- like / favorite ---- */

  async function vote(value: 1 | -1) {
    if (!user) {
      router.push('/login')
      return
    }
    if (!game) return
    try {
      const res = await api<{ likes: number; dislikes: number; rating: number | null; myLike: number }>(
        `/api/games/${game.id}/like`,
        { method: 'POST', body: JSON.stringify({ value }) }
      )
      setGame({ ...game, ...res })
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Vote failed')
      setTimeout(() => setToast(null), 2200)
    }
  }

  async function toggleFavorite() {
    if (!user) {
      router.push('/login')
      return
    }
    if (!game) return
    try {
      const res = await api<{ favorites: number; myFavorite: boolean }>(`/api/games/${game.id}/favorite`, {
        method: 'POST',
      })
      setGame({ ...game, ...res })
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Failed')
      setTimeout(() => setToast(null), 2200)
    }
  }

  /* ---- Steam-style reviews ---- */

  async function postReview() {
    if (!user) {
      router.push('/login')
      return
    }
    if (!game || !reviewText.trim() || reviewRec === null) return
    setPostingReview(true)
    try {
      const fd = new FormData()
      fd.append('text', reviewText.trim())
      fd.append('rec', String(reviewRec))
      if (reviewStars !== null) fd.append('rating', String(reviewStars))
      if (reviewFile) fd.append('file', reviewFile)
      const res = await api<{ comment: CommentT }>(`/api/games/${game.id}/comments`, {
        method: 'POST',
        body: fd,
      })
      setGame({ ...game, comments: [res.comment, ...game.comments] })
      setReviewText('')
      setReviewRec(null)
      setReviewStars(null)
      setReviewFile(null)
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Failed to review')
      setTimeout(() => setToast(null), 2200)
    } finally {
      setPostingReview(false)
    }
  }

  async function markHelpful(c: CommentT) {
    if (!user) {
      router.push('/login')
      return
    }
    try {
      const res = await api<{ helpful: number; marked: boolean }>(`/api/games/${game?.id}/comments/${c.id}`, { method: 'POST' })
      setGame((g) => {
        if (!g) return g
        return {
          ...g,
          comments: g.comments.map((x) => (x.id === c.id ? { ...x, upIds: JSON.stringify(Array(res.helpful).fill('x')) } : x)),
        }
      })
      // keep a local "my vote" memory for instant UI feedback
      const key = `rb_helpful_${c.id}`
      localStorage.setItem(key, res.marked ? '1' : '0')
      setHelpfulMarked((m) => ({ ...m, [c.id]: res.marked }))
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Failed')
      setTimeout(() => setToast(null), 2200)
    }
  }

  async function delReview(cid: string) {
    if (!game) return
    if (!window.confirm('Delete this review?')) return
    try {
      await api(`/api/games/${game.id}/comments/${cid}`, { method: 'DELETE' })
      setGame({ ...game, comments: game.comments.filter((c) => c.id !== cid && c.parentId !== cid) })
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Failed to delete')
      setTimeout(() => setToast(null), 2200)
    }
  }

  async function postReply(parentId: string) {
    if (!user) {
      router.push('/login')
      return
    }
    if (!game || !replyText.trim()) return
    setPostingReply(true)
    try {
      const fd = new FormData()
      fd.append('text', replyText.trim())
      fd.append('parentId', parentId)
      const res = await api<{ comment: CommentT }>(`/api/games/${game.id}/comments`, {
        method: 'POST',
        body: fd,
      })
      setGame({ ...game, comments: [...game.comments, res.comment] })
      setReplyTo(null)
      setReplyText('')
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Failed to reply')
      setTimeout(() => setToast(null), 2200)
    } finally {
      setPostingReply(false)
    }
  }

  /* ---- owner updates ---- */

  async function saveGameDetails(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!game || updating) return
    setUpdating(true)
    try {
      const fd = new FormData()
      Object.entries(editForm).forEach(([key, value]) => fd.append(key, value))
      await api(`/api/games/${game.id}`, { method: 'PATCH', body: fd })
      setToast('Game details saved.')
      setTimeout(() => setToast(null), 2200)
      await load()
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Could not save game details')
      setTimeout(() => setToast(null), 2600)
    } finally {
      setUpdating(false)
    }
  }

  async function importGitHubSource(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!game || updating) return
    setUpdating(true)
    setToast('Importing the public GitHub repository…')
    try {
      await api(`/api/games/${game.id}/source/github`, {
        method: 'POST',
        body: JSON.stringify({ repoUrl: githubRepoUrl, branch: githubBranch }),
      })
      setGithubRepoUrl('')
      setGithubBranch('')
      setToast('GitHub source ZIP imported.')
      setTimeout(() => setToast(null), 2600)
      await load()
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'GitHub import failed')
      setTimeout(() => setToast(null), 3200)
    } finally {
      setUpdating(false)
    }
  }

  // re-skin the game page: swap the icon / thumbnail (owner only — the API
  // enforces it, the UI simply never shows the controls to anyone else)
  async function updateArt(kind: 'icon' | 'thumbnail') {
    if (!game) return
    const ref = kind === 'icon' ? iconInputRef : thumbInputRef
    const f = ref.current?.files?.[0]
    if (!f) {
      setToast(kind === 'icon' ? 'Pick a new icon image first!' : 'Pick a new thumbnail image first!')
      setTimeout(() => setToast(null), 2200)
      return
    }
    if (!f.type.startsWith('image/')) {
      setToast('That file is not an image!')
      setTimeout(() => setToast(null), 2200)
      return
    }
    setUpdating(true)
    try {
      const fd = new FormData()
      fd.append(kind, f)
      await api(`/api/games/${game.id}`, { method: 'PATCH', body: fd })
      setToast(kind === 'icon' ? 'Icon updated!' : 'Thumbnail updated!')
      setTimeout(() => setToast(null), 2200)
      if (ref.current) ref.current.value = ''
      await load()
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Upload failed')
      setTimeout(() => setToast(null), 2600)
    } finally {
      setUpdating(false)
    }
  }

  async function updateGame(includeBuild: boolean, includeSource: boolean) {
    if (!game) return
    const build = includeBuild ? updateFileRef.current?.files?.[0] : null
    const source = includeSource ? updateSrcRef.current?.files?.[0] : null
    if (includeBuild && !build) {
      setToast('Choose a new build file first!')
      setTimeout(() => setToast(null), 2200)
      return
    }
    setUpdating(true)
    try {
      const fd = new FormData()
      if (build) {
        if (build.size > DIRECT_UPLOAD_MAX) {
          const up = await uploadChunkedFile(build, build.name, build.type || 'application/octet-stream', {
            concurrency: 2,
            onProgress: (p) => setToast(`Uploading ${build.name}: ${p.pct}%`),
          })
          fd.append('gameUploadId', up.uploadId)
          fd.append('gameFileName', build.name)
          fd.append('gameTotalChunks', String(up.totalChunks))
        } else {
          fd.append('gameFile', build)
        }
      }
      if (source) {
        await attachUpload(fd, 'sourceFile', source, source.name, source.type || 'application/zip', (note) => setToast(note))
        const sId = fd.get('sourceFileUploadId')
        if (typeof sId === 'string' && sId) {
          fd.delete('sourceFileUploadId')
          fd.append('sourceUploadId', sId)
          fd.append('sourceName', source.name)
        }
      }
      if (!includeBuild && !includeSource && mediaFile) {
        if (mediaFile.size > DIRECT_UPLOAD_MAX) {
          const mu = await uploadChunkedFile(mediaFile, mediaFile.name, mediaFile.type || 'application/octet-stream', {
            onProgress: (p) => setToast(`Uploading ${mediaFile.name}: ${p.pct}%`),
          })
          fd.append('mediaUploads', JSON.stringify([{ uploadId: mu.uploadId, name: mediaFile.name, type: mediaFile.type }]))
        } else {
          fd.append('media', mediaFile)
        }
      }
      await api(`/api/games/${game.id}`, { method: 'PATCH', body: fd })
      setToast('Game updated!')
      setTimeout(() => setToast(null), 2200)
      localStorage.removeItem(`rb_dl_${game.id}`)
      setDownloaded(false)
      setMediaFile(null)
      await load()
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Update failed')
      setTimeout(() => setToast(null), 2600)
    } finally {
      setUpdating(false)
    }
  }

  async function addMedia() {
    if (!game) return
    const f = mediaInputRef.current?.files?.[0]
    if (!f) {
      setToast('Pick a video or screenshot first!')
      setTimeout(() => setToast(null), 2200)
      return
    }
    setUpdating(true)
    try {
      const fd = new FormData()
      if (f.size > DIRECT_UPLOAD_MAX) {
        const mu = await uploadChunkedFile(f, f.name, f.type || 'application/octet-stream', {
          onProgress: (p) => setToast(`Uploading ${f.name}: ${p.pct}%`),
        })
        fd.append('mediaUploads', JSON.stringify([{ uploadId: mu.uploadId, name: f.name, type: f.type }]))
      } else {
        fd.append('media', f)
      }
      await api(`/api/games/${game.id}`, { method: 'PATCH', body: fd })
      setToast('Media added to the gallery!')
      setTimeout(() => setToast(null), 2200)
      setMediaFile(null)
      if (mediaInputRef.current) mediaInputRef.current.value = ''
      await load()
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Upload failed')
      setTimeout(() => setToast(null), 2600)
    } finally {
      setUpdating(false)
    }
  }

  async function toggleGem() {
    if (!game || !isAdmin) return
    try {
      const res = await api<{ gem: boolean }>(`/api/games/${game.id}/gem`, { method: 'POST' })
      setGame({ ...game, gem: res.gem })
      setToast(res.gem ? 'Marked as a Hidden Gem! ' : 'Removed from Hidden Gems.')
      setTimeout(() => setToast(null), 2400)
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Failed')
      setTimeout(() => setToast(null), 2200)
    }
  }

  async function deleteGame() {
    if (!game) return
    if (!window.confirm(`Really delete "${game.name}" forever?`)) return
    try {
      await api(`/api/games/${game.id}`, { method: 'DELETE' })
      setToast(game.isOwner ? 'Game deleted.' : 'Game removed by administrator.')
      router.push('/')
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Delete failed')
      setTimeout(() => setToast(null), 2200)
    }
  }

  if (loading) {
    return <div className="rb-box" style={{ padding: 40, textAlign: 'center', color: '#5a6b7b' }}>Loading game...</div>
  }
  if (error || !game) {
    return (
      <div className="rb-box" style={{ padding: 40, textAlign: 'center', color: '#a81a13' }}>
        {error || 'Game not found'}
        <div style={{ marginTop: 12 }}>
          <button className="rb-btn" onClick={() => router.push('/games')}>
            Browse Games
          </button>
        </div>
      </div>
    )
  }

  const totalVotes = game.likes + game.dislikes
  const likePct = totalVotes > 0 ? Math.round((game.likes / totalVotes) * 100) : 0

  /* Steam-style media strip: thumbnail + uploaded media (videos play inline) */
  const gallery: { key: string; type: 'image' | 'video'; src: string; name: string }[] = []
  if (game.thumbnailUrl) gallery.push({ key: 'thumb', type: 'image', src: game.thumbnailUrl, name: 'Thumbnail' })
  for (const m of game.media) {
    gallery.push({ key: m.fileId, type: m.type === 'video' ? 'video' : 'image', src: `/api/files/${m.fileId}`, name: m.name })
  }
  if (gallery.length === 0 && game.iconUrl) gallery.push({ key: 'icon', type: 'image', src: game.iconUrl, name: 'Icon' })
  const active = gallery[Math.min(mediaIdx, gallery.length - 1)]
  /* derive Steam-style stats from the live comment list so posting a review
     updates the summary instantly (server stats are the fallback seed) */
  const rated = game.comments.filter((c) => c.rec === 1 || c.rec === 0)
  const starred = game.comments.filter((c) => typeof c.rating === 'number')
  /* the SDK treatment only when the source zip actually IS the RetroBlox
     Player SDK (Test #1 ships it) — a game's own source stays "Source" */
  const isSdkSource = game.engine === 'Godot' && /sdk/i.test(game.sourceFileName || '')
  const rs = {
    avgRating: starred.length > 0 ? Math.round((starred.reduce((s, c) => s + (c.rating || 0), 0) / starred.length) * 10) / 10 : null,
    positivePct: rated.length > 0 ? Math.round((rated.filter((c) => c.rec === 1).length / rated.length) * 100) : null,
    reviewCount: rated.length,
    recCount: rated.filter((c) => c.rec === 1).length,
    notRecCount: rated.filter((c) => c.rec === 0).length,
  }

  return (
    <div>
      {/* breadcrumb */}
      <div style={{ marginBottom: 8, fontSize: 11, color: '#5a6b7b' }}>
        <button className="rb-link" style={{ background: 'none', border: 'none', padding: 0, fontSize: 11 }} onClick={() => router.push('/games')}>
          Games
        </button>
        {' › '}
        <button
          className="rb-link"
          style={{ background: 'none', border: 'none', padding: 0, fontSize: 11 }}
          onClick={() => router.push(`/games?genre=${encodeURIComponent(game.genre)}`)}
        >
          {game.genre}
        </button>
        {' › '}
        <span style={{ color: '#24425f' }}><FxText text={game.name} /></span>
        {game.gem && (
          <span title="An admin marked this game as a Hidden Gem" style={{ marginLeft: 8, fontSize: 10, color: '#8a6d1a', background: '#fdf3d7', border: '1px solid #d9c26a', borderRadius: 8, padding: '1px 8px' }}>
             Hidden Gem
          </span>
        )}
        {typeof game.seqId === 'number' && (
          <span title={`Game ID #${game.seqId} — the game's short human ID (publish order)`} style={{ marginLeft: 8, fontSize: 10, fontFamily: 'monospace', color: '#0d69ac', background: '#eef5fb', border: '1px solid #9ec3dd', borderRadius: 8, padding: '1px 8px' }}>
            Game ID: #{game.seqId}
          </span>
        )}
      </div>

      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        {/* LEFT: media + description + reviews */}
        <div style={{ flex: '1 1 520px', minWidth: 300 }}>
          {/* ---- Steam-style media gallery ---- */}
          <div className="rb-box" style={{ padding: 8 }}>
            <div style={{ aspectRatio: '16/9', background: '#dde5ec', border: '1px solid #c3cdd7', overflow: 'hidden' }}>
              {!active ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#7b8896', font: 'bold 20px Verdana' }}>
                  <FxText text={game.name} />
                </div>
              ) : active.type === 'video' ? (
                <RetroVideoPlayer src={active.src} title={active.name} />
              ) : (
                <img src={active.src} alt={active.name} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              )}
            </div>

            {gallery.length > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                <button
                  className="rb-btn"
                  style={{ fontSize: 11, padding: '4px 8px', flexShrink: 0 }}
                  onClick={() => setMediaIdx((i) => (i - 1 + gallery.length) % gallery.length)}
                  aria-label="Previous media"
                >
                  ‹
                </button>
                <div style={{ display: 'flex', gap: 6, overflowX: 'auto', flex: 1 }}>
                  {gallery.map((gItem, i) => (
                    <button
                      key={gItem.key}
                      type="button"
                      className="rb-clickable"
                      onClick={() => setMediaIdx(i)}
                      aria-label={`Show media ${i + 1}`}
                      style={{
                        position: 'relative',
                        width: 86,
                        aspectRatio: '16/9',
                        flexShrink: 0,
                        padding: 0,
                        overflow: 'hidden',
                        border: i === mediaIdx ? '2px solid #2f7bc0' : '1px solid #c3cdd7',
                        background: '#dde5ec',
                        cursor: 'pointer',
                      }}
                    >
                      {gItem.type === 'video' ? (
                        <>
                          <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#16202c' }}>
                            <svg width="16" height="16" viewBox="0 0 16 16"><path d="M4 2.5l9 5.5-9 5.5z" fill="#fff" /></svg>
                          </span>
                          <span style={{ position: 'absolute', left: 2, bottom: 2, fontSize: 7, color: '#fff', background: 'rgba(225,35,26,.85)', borderRadius: 2, padding: '0 3px' }}>VIDEO</span>
                        </>
                      ) : (
                        <img src={gItem.src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                      )}
                    </button>
                  ))}
                </div>
                <button
                  className="rb-btn"
                  style={{ fontSize: 11, padding: '4px 8px', flexShrink: 0 }}
                  onClick={() => setMediaIdx((i) => (i + 1) % gallery.length)}
                  aria-label="Next media"
                >
                  ›
                </button>
              </div>
            )}
          </div>

          {/* description */}
          <div className="rb-box" style={{ marginTop: 12 }}>
            <div className="rb-panel-head"><span>Description</span></div>
            <div style={{ padding: '10px 12px', fontSize: 12, lineHeight: 1.65, whiteSpace: 'pre-wrap', color: '#2c3e50' }}>
              {game.description ? <FxText text={game.description} /> : 'No description provided.'}
            </div>
            <div style={{ padding: '6px 12px 10px', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <Tag>{`Maturity: ${game.maturity}`}</Tag>
              <Tag>{`Engine: ${game.engine}`}</Tag>
              {game.subgenre && <Tag>{game.subgenre}</Tag>}
              {typeof game.seqId === 'number' && <Tag>{`Game ID: #${game.seqId}`}</Tag>}
            </div>
          </div>

          {/* source code — when the source IS the RetroBlox SDK, say so loud */}
          {game.sourceFileId && (
            <div className="rb-box" style={{ marginTop: 12 }}>
              <div className="rb-panel-head"><span>{isSdkSource ? 'Source Code — the RetroBlox SDK' : 'Source Code'}</span></div>
              <div style={{ padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 20 }}>&lt;/&gt;</span>
                <div style={{ flex: 1, minWidth: 140 }}>
                  <div style={{ font: 'bold 12px Verdana', color: '#24425f' }}>{game.sourceFileName || 'source.zip'}</div>
                  <div style={{ fontSize: 10, color: '#7b8896' }}>
                    {isSdkSource
                      ? 'THE SDK, not the game file — unzip it, open the RetroBloxPlayer folder in Godot 4.5+, press Play. The STUDIO scenes inside (UI / map / player editors) unlock for game devs.'
                      : 'Open-sourced by the creator — fork it, remix it!'}
                  </div>
                </div>
                <a
                  className={isSdkSource ? 'rb-btn rb-btn-green' : 'rb-btn'}
                  href={`/download?u=${encodeURIComponent(`/api/files/${game.sourceFileId}?dl=1`)}&n=${encodeURIComponent(game.sourceFileName || 'source.zip')}`}
                  target="_blank"
                  rel="noreferrer"
                  style={isSdkSource ? { fontSize: 13, padding: '9px 16px', textDecoration: 'none' } : undefined}
                >
                  {isSdkSource ? 'Download the SDK (.zip)' : 'Download Source'}
                </a>
              </div>
            </div>
          )}

          {/* ---- Steam-style reviews ---- */}
          <div className="rb-box" style={{ marginTop: 12 }}>
            <div className="rb-panel-head"><span>Reviews ({rs.reviewCount})</span></div>

            {/* summary strip */}
            <div
              style={{
                padding: '12px 14px',
                display: 'flex',
                alignItems: 'center',
                gap: 16,
                flexWrap: 'wrap',
                borderBottom: '1px solid #e4eaf0',
                background: 'linear-gradient(180deg,#f6f9fc,#eef3f8)',
              }}
            >
              <div style={{ textAlign: 'center' }}>
                <div style={{ font: 'bold 30px Verdana', color: '#24425f', lineHeight: 1 }}>
                  {rs.avgRating !== null ? rs.avgRating.toFixed(1) : '0.0'}
                  <span style={{ fontSize: 15, color: '#7b8896' }}> / 5</span>
                </div>
                <div style={{ fontSize: 9, color: '#7b8896', marginTop: 2 }}>player rating</div>
              </div>
              <div style={{ flex: 1, minWidth: 160 }}>
                <div style={{ fontSize: 11, color: '#24425f', marginBottom: 4 }}>
                  {rs.positivePct !== null
                    ? `${rs.positivePct >= 80 ? 'Mostly Positive' : rs.positivePct >= 50 ? 'Mixed' : 'Mostly Negative'} — ${rs.positivePct}% of ${rs.reviewCount} review${rs.reviewCount === 1 ? '' : 's'} recommend this game`
                    : 'No reviews yet — play it and be the first!'}
                </div>
                <div className="rb-ratio" style={{ height: 10 }}>
                  <div style={{ width: `${rs.positivePct ?? 0}%` }} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9, color: '#7b8896', marginTop: 3 }}>
                  <span style={{ color: '#2c6e31' }}>{rs.recCount} recommend</span>
                  <span style={{ color: '#a03a34' }}>{rs.notRecCount} do not</span>
                </div>
              </div>
            </div>

            {/* review composer */}
            <div style={{ padding: 10 }}>
              {user ? (
                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: 11, color: '#24425f', marginBottom: 6 }}>Write a review</div>

                  {/* recommend / not recommend thumbs */}
                  <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="rb-clickable"
                      onClick={() => setReviewRec(reviewRec === 1 ? null : 1)}
                      aria-pressed={reviewRec === 1}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 14px',
                        borderRadius: 4,
                        border: '1px solid',
                        borderColor: reviewRec === 1 ? '#4c9e34' : '#b4c2cf',
                        background: reviewRec === 1 ? 'linear-gradient(180deg,#e7f7dd,#c8ecb4)' : '#f4f8fb',
                        fontSize: 11,
                        color: '#24425f',
                      }}
                    >
                      <ThumbIcon up /> Recommend
                    </button>
                    <button
                      type="button"
                      className="rb-clickable"
                      onClick={() => setReviewRec(reviewRec === 0 ? null : 0)}
                      aria-pressed={reviewRec === 0}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '7px 14px',
                        borderRadius: 4,
                        border: '1px solid',
                        borderColor: reviewRec === 0 ? '#c0392b' : '#b4c2cf',
                        background: reviewRec === 0 ? 'linear-gradient(180deg,#fde3e0,#f6b8b1)' : '#f4f8fb',
                        fontSize: 11,
                        color: '#24425f',
                      }}
                    >
                      <ThumbIcon /> Not Recommended
                    </button>

                    {/* 0-5 stars */}
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2, marginLeft: 'auto' }} role="radiogroup" aria-label="Star rating">
                      <span style={{ fontSize: 10, color: '#5a6b7b', marginRight: 4 }}>Rating:</span>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setReviewStars(reviewStars === n ? null : n)}
                          aria-label={`${n} star${n === 1 ? '' : 's'}`}
                          style={{ background: 'none', border: 'none', padding: 1, cursor: 'pointer' }}
                        >
                          <StarIcon filled={reviewStars !== null && reviewStars >= n} half={reviewStars !== null && reviewStars === n - 0.5} />
                        </button>
                      ))}
                      <span style={{ fontSize: 10, color: '#7b8896', marginLeft: 4 }}>
                        {reviewStars !== null ? `${reviewStars}/5` : 'none'}
                      </span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 8 }}>
                    <Avatar user={user as RetroUser} size={36} />
                    <div style={{ flex: 1 }}>
                      <textarea
                        ref={reviewTaRef}
                        className="rb-textarea"
                        value={reviewText}
                        onChange={(e) => setReviewText(e.target.value)}
                        placeholder={reviewRec === 0 ? 'Tell everyone why you do NOT recommend it...' : 'Tell everyone what you thought — recommend it or roast it...'}
                        rows={2}
                        style={{ width: '100%', resize: 'vertical' }}
                        maxLength={500}
                        aria-label="Write a review"
                      />
                      <FxToolbar taRef={reviewTaRef} value={reviewText} onChange={setReviewText} />
                      {reviewFile && (
                        <div className="rb-chat-attach-chip" style={{ marginTop: 5 }}>
                          <span>
                            {reviewFile.name.length > 32 ? `${reviewFile.name.slice(0, 32)}...` : reviewFile.name} ({Math.ceil(reviewFile.size / 1024)} KB)
                          </span>
                          <button type="button" className="rb-link" style={{ background: 'none', border: 'none', padding: 0, fontSize: 10 }} onClick={() => setReviewFile(null)}>
                            remove
                          </button>
                        </div>
                      )}
                      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6, marginTop: 5 }}>
                        <span style={{ fontSize: 9, color: '#7b8896', marginRight: 'auto' }}>
                          Screenshots, videos and audio welcome
                        </span>
                        <input
                          ref={reviewFileRef}
                          type="file"
                          accept="image/*,video/*,audio/*"
                          style={{ display: 'none' }}
                          onChange={(e) => {
                            const f = e.target.files?.[0]
                            if (f) setReviewFile(f)
                            e.target.value = ''
                          }}
                        />
                        <button className="rb-btn" style={{ fontSize: 10 }} onClick={() => reviewFileRef.current?.click()} type="button">
                          + File
                        </button>
                        <button
                          className="rb-btn rb-btn-green"
                          onClick={postReview}
                          disabled={!reviewText.trim() || reviewRec === null || postingReview}
                          type="button"
                          title={reviewRec === null ? 'Pick Recommend or Not Recommended first' : undefined}
                        >
                          Post Review
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: 11, color: '#5a6b7b', marginBottom: 12 }}>
                  <button className="rb-link" style={{ background: 'none', border: 'none', padding: 0, fontSize: 11 }} onClick={() => router.push('/login')}>
                    Log in
                  </button>{' '}
                  to write a review!
                </div>
              )}

              {game.comments.length === 0 && (
                <div style={{ color: '#7b8896', fontSize: 11, padding: '6px 2px' }}>No reviews yet. Be the first!</div>
              )}

              {game.comments.filter((c) => !c.parentId).map((c) => {
                const ups = parseUpIds(c.upIds)
                const myHelpful = !!helpfulMarked[c.id]
                const replies = game.comments.filter((r) => r.parentId === c.id)
                const replyOpen = replyTo === c.id
                return (
                  <Fragment key={c.id}>
                  <div style={{ display: 'flex', gap: 8, padding: '10px 0', borderTop: '1px solid #e4eaf0' }}>
                    <Avatar user={c.user} size={36} />
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          className="rb-link"
                          style={{ background: 'none', border: 'none', padding: 0, font: 'bold 11px Verdana' }}
                          onClick={() => router.push(`/users/${c.user.id}`)}
                        >
                          {c.user.username}
                        </button>
                        {c.user.role === 'admin' && <span className="rb-admin-badge">ADMIN</span>}
                        {c.user.id === game.creator.id && <Tag small>CREATOR</Tag>}
                        {c.rec !== null && c.rec !== undefined ? (
                          <span
                            style={{
                              fontSize: 9,
                              padding: '1px 8px',
                              borderRadius: 8,
                              border: `1px solid ${c.rec === 1 ? '#4c9e34' : '#c0392b'}`,
                              background: c.rec === 1 ? '#e8f5e4' : '#fbe3e0',
                              color: c.rec === 1 ? '#2c6e31' : '#a03a34',
                            }}
                          >
                            {c.rec === 1 ? 'Recommended' : 'Not Recommended'}
                          </span>
                        ) : null}
                        {typeof c.rating === 'number' && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
                            {[1, 2, 3, 4, 5].map((n) => (
                              <StarIcon key={n} filled={c.rating !== null && c.rating !== undefined && c.rating >= n} size={11} />
                            ))}
                            <span style={{ fontSize: 9, color: '#7b8896', marginLeft: 3 }}>{c.rating}/5</span>
                          </span>
                        )}
                        <span style={{ fontSize: 10, color: '#7b8896' }}>{timeAgo(c.createdAt)}</span>
                      </div>
                      <div style={{ fontSize: 12, color: '#2c3e50', marginTop: 3, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}><FxText text={c.text} /></div>
                      {mediaRender(c.mediaFileId ?? null, c.mediaType ?? null, c.mediaName)}

                      {/* helpful row */}
                      <div style={{ marginTop: 5, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="rb-like-btn"
                          onClick={() => markHelpful(c)}
                          aria-pressed={!!myHelpful}
                          style={{ color: myHelpful ? '#2c6e31' : '#5a6b7b' }}
                        >
                          <ThumbIcon up /> Helpful ({ups.length})
                        </button>
                        {user && (
                          <button
                            type="button"
                            className="rb-link"
                            style={{ background: 'none', border: 'none', padding: 0, fontSize: 10 }}
                            onClick={() => {
                              setReplyTo(replyOpen ? null : c.id)
                              setReplyText('')
                            }}
                            aria-expanded={replyOpen}
                          >
                            ↩ Reply{replies.length ? ` (${replies.length})` : ''}
                          </button>
                        )}
                        {(user?.id === c.user.id || isAdmin) && (
                          <button type="button" className="rb-link" style={{ background: 'none', border: 'none', padding: 0, fontSize: 10, color: '#a03a34' }} onClick={() => delReview(c.id)}>
                             delete
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* replies under this review */}
                  {replies.length > 0 && (
                    <div style={{ marginLeft: 44, marginBottom: 8, display: 'grid', gap: 8 }}>
                      {replies.map((r) => (
                        <div key={r.id} style={{ display: 'flex', gap: 8 }}>
                          <Avatar user={r.user} size={26} />
                          <div style={{ flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <button
                                className="rb-link"
                                style={{ background: 'none', border: 'none', padding: 0, font: 'bold 11px Verdana' }}
                                onClick={() => router.push(`/users/${r.user.id}`)}
                              >
                                {r.user.username}
                              </button>
                              {r.user.role === 'admin' && <span className="rb-admin-badge">ADMIN</span>}
                              <span style={{ fontSize: 10, color: '#7b8896' }}>{timeAgo(r.createdAt)}</span>
                            </div>
                            <div style={{ fontSize: 12, color: '#2c3e50', marginTop: 2, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}><FxText text={r.text} /></div>
                            {mediaRender(r.mediaFileId ?? null, r.mediaType ?? null, r.mediaName)}
                            {(user?.id === r.user.id || isAdmin) && (
                              <button type="button" className="rb-link" style={{ background: 'none', border: 'none', padding: 0, fontSize: 9, color: '#a03a34', marginTop: 2 }} onClick={() => delReview(r.id)}>
                                delete
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* inline reply composer */}
                  {replyOpen && user && (
                    <div style={{ marginLeft: 44, marginBottom: 10, display: 'flex', gap: 8 }}>
                      <Avatar user={user as RetroUser} size={26} />
                      <div style={{ flex: 1 }}>
                        <textarea
                          ref={replyTaRef}
                          className="rb-textarea"
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          rows={2}
                          maxLength={500}
                          placeholder={`Replying to ${c.user.username}...`}
                          style={{ width: '100%', resize: 'vertical' }}
                          aria-label="Write a reply"
                          autoFocus
                        />
                        <FxToolbar taRef={replyTaRef} value={replyText} onChange={setReplyText} />
                        <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                          <button className="rb-btn rb-btn-green" style={{ fontSize: 10 }} disabled={postingReply || !replyText.trim()} onClick={() => postReply(c.id)}>
                            {postingReply ? 'Posting...' : 'Reply'}
                          </button>
                          <button className="rb-btn" style={{ fontSize: 10 }} onClick={() => { setReplyTo(null); setReplyText('') }}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                  </Fragment>
                )
              })}
            </div>
          </div>
        </div>

        {/* RIGHT: title + actions + info */}
        <div style={{ flex: '1 1 300px', minWidth: 280 }}>
          <div className="rb-box" style={{ padding: 14 }}>
            <h1 style={{ font: 'bold 22px Verdana', color: '#1c2733', margin: 0, lineHeight: 1.25 }}><FxText text={game.name} /></h1>
            {game.group && (
              <div style={{ marginTop: 6 }}>
                <Link
                  href={`/groups/${game.group.id}`}
                  className="rb-link"
                  style={{ fontSize: 11, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                >
                  <GroupGlyph /> {game.group.name}
                </Link>
              </div>
            )}

            {/* By Developer — click through to the dev's profile */}
            <div
              style={{
                marginTop: 10,
                border: '1px solid #c3cdd7',
                borderRadius: 4,
                background: 'linear-gradient(180deg,#f6f9fc,#e9eff5)',
                padding: '8px 10px',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <Avatar user={game.creator} size={40} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 10, color: '#5a6b7b', letterSpacing: '0.4px' }}>BY DEVELOPER</div>
                <Link
                  href={`/users/${game.creator.id}`}
                  className="rb-link"
                  style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  {game.creator.username}
                  {game.creator.role === 'admin' && <span className="rb-admin-badge">ADMIN</span>}
                </Link>
              </div>
              <Link
                href={`/users/${game.creator.id}`}
                className="rb-btn"
                style={{ textDecoration: 'none', fontSize: 10, padding: '4px 10px', flexShrink: 0 }}
              >
                View Profile
              </Link>
            </div>

            <div style={{ marginTop: 8, fontSize: 11, color: '#7b8896' }}>Maturity: {game.maturity}</div>

            {/* PLAY / DOWNLOAD button */}
            <div style={{ marginTop: 14 }}>
              {game.engine === 'Web' ? (
                <>
                  <Link
                    href={`/play/${game.id}`}
                    className="rb-btn rb-btn-green"
                    style={{ display: 'block', width: '100%', fontSize: 16, padding: '11px 0', borderRadius: 5, textAlign: 'center', textDecoration: 'none', boxSizing: 'border-box' }}
                  >
                    &#9654; Play now — in your browser!
                  </Link>
                  <div style={{ textAlign: 'center', fontSize: 10, color: '#7b8896', marginTop: 6 }}>
                    Web game — no download, it runs right here on RetroBlox.
                  </div>
                </>
              ) : (
                <>
                  {isInstalledWeb ? (
                    <>
                      <button
                        type="button"
                        className="rb-btn rb-btn-green"
                        onClick={playNow}
                        disabled={busy || launching}
                        style={{ width: '100%', fontSize: 16, padding: '11px 0', borderRadius: 5, boxShadow: '0 2px 8px rgba(0, 180, 50, 0.3)' }}
                      >
                        {launching ? 'Launching Launcher...' : '▶ Open in RetroBlox Launcher'}
                      </button>
                      <div style={{ textAlign: 'center', marginTop: 6, fontSize: 11, color: '#008a32', fontWeight: 'bold' }}>
                         Installed on Web (No drive space used)
                      </div>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="rb-btn rb-btn-green"
                        onClick={installAndPlayWeb}
                        disabled={busy || launching}
                        style={{ width: '100%', fontSize: 16, padding: '11px 0', borderRadius: 5 }}
                      >
                        {launching ? 'Installing...' : ' Install & Play (Web)'}
                      </button>
                      <div style={{ textAlign: 'center', marginTop: 6, fontSize: 10, color: '#5a6b7b' }}>
                        Installs on the web · 0 MB drive space used · Opens in Launcher
                      </div>
                    </>
                  )}
                  <button
                    type="button"
                    className="rb-btn"
                    onClick={downloadDirectFile}
                    style={{
                      width: '100%',
                      marginTop: 8,
                      fontSize: 12,
                      padding: '7px 0',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                      background: 'linear-gradient(180deg,#ffffff,#edf3f8)',
                      borderColor: '#9cb0c1',
                    }}
                  >
                     Download to Drive ({game.fileName || 'Game Build'})
                  </button>

                  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 10, marginTop: 7, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="rb-link"
                      onClick={() => setLaunchModalOpen(true)}
                      style={{
                        background: 'none',
                        border: 'none',
                        font: 'bold 10px Verdana',
                        padding: 0,
                        color: '#00639e',
                        cursor: 'pointer',
                        textDecoration: 'underline',
                      }}
                    >
                      Launcher Status &amp; Controls
                    </button>
                    {isInstalledWeb && (
                      <>
                        <span style={{ fontSize: 10, color: '#c3cdd7' }}>|</span>
                        <button
                          type="button"
                          className="rb-link"
                          onClick={installAndPlayWeb}
                          style={{
                            background: 'none',
                            border: 'none',
                            font: '10px Verdana',
                            padding: 0,
                            color: '#5a6b7b',
                            cursor: 'pointer',
                            textDecoration: 'underline',
                          }}
                        >
                          Reinstall / Verify files
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
              {game.fileName && (
                <div style={{ textAlign: 'center', fontSize: 10, color: '#7b8896', marginTop: 6 }}>
                  {game.fileName.endsWith('.rbxpkg')
                    ? `${game.fileName} — RetroBlox Package. Streams directly into RAM for 1-click instant play!`
                    : game.fileName.endsWith('.retroplace')
                    ? `${game.fileName} — the GAME FILE. Open it in RetroBlox: STUDIO → OPEN GAME FILE.`
                    : `${game.fileName} — opens with ${game.engine}`}
                </div>
              )}
            </div>

            {/* favorite / like bar */}
            <div style={{ marginTop: 14, display: 'flex', alignItems: 'stretch', gap: 8 }}>
              <button
                onClick={toggleFavorite}
                className="rb-clickable"
                style={{
                  flex: 1,
                  background: game.myFavorite ? 'linear-gradient(180deg,#fff3c4,#ffe082)' : 'linear-gradient(180deg,#fff,#dbe4ec)',
                  border: '1px solid #8ba4b8',
                  borderRadius: 4,
                  padding: '7px 4px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 3,
                }}
                aria-pressed={game.myFavorite}
                aria-label="Favorite"
              >
                <StarIcon filled={game.myFavorite} />
                <span style={{ font: 'bold 9px Verdana', color: '#24425f' }}>Favorite</span>
                <span style={{ fontSize: 10, color: '#5a6b7b' }}>{fmtCount(game.favorites)}</span>
              </button>

              <button
                onClick={() => vote(1)}
                className="rb-clickable"
                style={{
                  flex: 1,
                  background: game.myLike === 1 ? 'linear-gradient(180deg,#e7f7dd,#bfe8a9)' : 'linear-gradient(180deg,#fff,#dbe4ec)',
                  border: '1px solid #8ba4b8',
                  borderRadius: 4,
                  padding: '7px 4px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 3,
                }}
                aria-pressed={game.myLike === 1}
                aria-label="Like"
              >
                <ThumbIcon up />
                <span style={{ font: 'bold 9px Verdana', color: '#24425f' }}>Like</span>
                <span style={{ fontSize: 10, color: '#5a6b7b' }}>{fmtCount(game.likes)}</span>
              </button>

              <button
                onClick={() => vote(-1)}
                className="rb-clickable"
                style={{
                  flex: 1,
                  background: game.myLike === -1 ? 'linear-gradient(180deg,#fde3e0,#f6b8b1)' : 'linear-gradient(180deg,#fff,#dbe4ec)',
                  border: '1px solid #8ba4b8',
                  borderRadius: 4,
                  padding: '7px 4px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 3,
                }}
                aria-pressed={game.myLike === -1}
                aria-label="Dislike"
              >
                <ThumbIcon />
                <span style={{ font: 'bold 9px Verdana', color: '#24425f' }}>Dislike</span>
                <span style={{ fontSize: 10, color: '#5a6b7b' }}>{fmtCount(game.dislikes)}</span>
              </button>
            </div>

            {/* rating */}
            <div style={{ marginTop: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#5a6b7b', marginBottom: 3 }}>
                <span>{game.rating !== null ? `${game.rating}% Approval` : 'No ratings yet'}</span>
                <span>{fmtCount(totalVotes)} votes</span>
              </div>
              <div className="rb-ratio">
                <div style={{ width: `${likePct}%` }} />
              </div>
            </div>
          </div>

          {/* creator card */}
          <div className="rb-box" style={{ marginTop: 12, padding: 10, display: 'flex', alignItems: 'center', gap: 10 }}>
            <Avatar user={game.creator} size={44} />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  className="rb-link"
                  style={{ background: 'none', border: 'none', padding: 0, font: '12px Verdana' }}
                  onClick={() => router.push(`/users/${game.creator.id}`)}
                >
                  {game.creator.username}
                </button>
                {game.creator.role === 'admin' && <span className="rb-admin-badge">ADMIN</span>}
                <OnlineDot online={game.creator.lastSeen ? Date.now() - new Date(game.creator.lastSeen).getTime() < 180000 : false} />
              </div>
              <div style={{ fontSize: 10, color: '#7b8896' }}>Creator · Joined {game.creator.createdAt ? fmtDate(game.creator.createdAt) : ''}</div>
            </div>
          </div>

        </div>
      </div>

      {/* Full-width creator workspace keeps editing clear and reachable. */}
      {(game.isOwner || isAdmin) && (
        <section className="rb-owner-tools rb-box" aria-labelledby="game-management-title">
          <div className="rb-owner-header">
            <div>
              <div className="rb-owner-kicker">{game.isOwner ? 'CREATOR WORKSPACE' : 'ADMIN WORKSPACE'}</div>
              <h2 id="game-management-title">Manage your game</h2>
              <p>Update what players see, publish a new build, and keep your gallery current.</p>
            </div>
            {!game.isOwner && <span className="rb-admin-badge">ADMIN</span>}
          </div>

          <div className="rb-owner-content">
            {game.isOwner && (
              <>
                <section className="rb-owner-section">
                  <div className="rb-owner-section-heading">
                    <div><span className="rb-owner-step">01</span><h3>Game details</h3></div>
                    <span>These details appear on your game page and in discovery.</span>
                  </div>
                  <form className="rb-owner-form-grid" onSubmit={saveGameDetails}>
                    <label className="rb-owner-field rb-owner-span-2">
                      <span>Game name</span>
                      <input className="rb-owner-input" value={editForm.name} maxLength={60} required minLength={3} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
                    </label>
                    <label className="rb-owner-field rb-owner-span-2">
                      <span>Description</span>
                      <textarea className="rb-owner-input rb-owner-textarea" value={editForm.description} maxLength={10000} rows={4} placeholder="Tell players what they can do in your game." onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} />
                      <small>{editForm.description.length.toLocaleString()} / 10,000 characters</small>
                    </label>
                    <label className="rb-owner-field">
                      <span>Genre</span>
                      <select className="rb-owner-input" value={editForm.genre} onChange={(e) => setEditForm({ ...editForm, genre: e.target.value })}>
                        {!GENRES.includes(editForm.genre) && <option>{editForm.genre}</option>}
                        {GENRES.filter((genre) => genre !== 'All Genres').map((genre) => <option key={genre}>{genre}</option>)}
                      </select>
                    </label>
                    <label className="rb-owner-field">
                      <span>Subgenre</span>
                      <input className="rb-owner-input" value={editForm.subgenre} maxLength={40} placeholder="Optional" onChange={(e) => setEditForm({ ...editForm, subgenre: e.target.value })} />
                    </label>
                    <label className="rb-owner-field">
                      <span>Engine</span>
                      <select className="rb-owner-input" value={editForm.engine} onChange={(e) => setEditForm({ ...editForm, engine: e.target.value })}>
                        {['Godot', 'Unity', 'Unreal', 'Other', ...(editForm.engine === 'Web' ? ['Web'] : [])].map((engine) => <option key={engine}>{engine}</option>)}
                      </select>
                    </label>
                    <label className="rb-owner-field">
                      <span>Maturity</span>
                      <select className="rb-owner-input" value={editForm.maturity} onChange={(e) => setEditForm({ ...editForm, maturity: e.target.value })}>
                        {['Minimal', 'Mild', 'Moderate'].map((level) => <option key={level}>{level}</option>)}
                      </select>
                    </label>
                    <div className="rb-owner-form-footer rb-owner-span-2">
                      <span>Changes save to this game immediately.</span>
                      <button className="rb-btn rb-btn-blue" type="submit" disabled={updating}>{updating ? 'Saving…' : 'Save game details'}</button>
                    </div>
                  </form>
                </section>

                <section className="rb-owner-section">
                  <div className="rb-owner-section-heading">
                    <div><span className="rb-owner-step">02</span><h3>Game artwork</h3></div>
                    <span>Give your game a clear icon and a wide banner.</span>
                  </div>
                  <div className="rb-owner-tools-grid">
                    <div className="rb-owner-tool-card">
                      <div className="rb-owner-art-preview rb-owner-icon-preview">
                        {game.iconUrl ? <img src={game.iconUrl} alt="Current game icon" /> : <span>ICON</span>}
                      </div>
                      <div className="rb-owner-tool-copy"><h4>Game icon</h4><p>Square image · up to 2 MB</p></div>
                      <input ref={iconInputRef} className="rb-owner-file" type="file" accept="image/*" aria-label="Choose a new game icon" />
                      <button className="rb-btn rb-owner-action" type="button" disabled={updating} onClick={() => updateArt('icon')}>Update icon</button>
                    </div>
                    <div className="rb-owner-tool-card rb-owner-tool-card-wide">
                      <div className="rb-owner-art-preview rb-owner-banner-preview">
                        {game.thumbnailUrl ? <img src={game.thumbnailUrl} alt="Current game banner" /> : <span>BANNER</span>}
                      </div>
                      <div className="rb-owner-tool-copy"><h4>Game banner</h4><p>Wide image · up to 3 MB</p></div>
                      <input ref={thumbInputRef} className="rb-owner-file" type="file" accept="image/*" aria-label="Choose a new game banner" />
                      <button className="rb-btn rb-owner-action" type="button" disabled={updating} onClick={() => updateArt('thumbnail')}>Update banner</button>
                    </div>
                  </div>
                </section>

                <section className="rb-owner-section">
                  <div className="rb-owner-section-heading">
                    <div><span className="rb-owner-step">03</span><h3>Game files</h3></div>
                    <span>Publish a new playable build or attach source for download.</span>
                  </div>
                  <div className="rb-owner-tools-grid">
                    <div className="rb-owner-tool-card">
                      <div className="rb-owner-tool-icon" aria-hidden="true">UP</div>
                      <div className="rb-owner-tool-copy"><h4>Playable build</h4><p>Current: {game.fileName || 'No build uploaded'}</p></div>
                      <input ref={updateFileRef} className="rb-owner-file" type="file" accept=".rbxpkg,.zip,.pck,.exe,.retroplace,*" aria-label="Choose a replacement game build" />
                      <button className="rb-btn rb-btn-green rb-owner-action" type="button" disabled={updating} onClick={() => updateGame(true, false)}>{updating ? 'Uploading…' : 'Publish new build'}</button>
                    </div>
                    <div className="rb-owner-tool-card">
                      <div className="rb-owner-tool-icon rb-owner-tool-icon-muted" aria-hidden="true">SRC</div>
                      <div className="rb-owner-tool-copy"><h4>Source files</h4><p>Current: {game.sourceFileName || 'No source attached'}</p></div>
                      <input ref={updateSrcRef} className="rb-owner-file" type="file" aria-label="Choose replacement source files" />
                      <button className="rb-btn rb-owner-action" type="button" disabled={updating} onClick={() => updateGame(false, true)}>{updating ? 'Uploading…' : 'Update source files'}</button>
                    </div>
                  </div>
                  <div className="rb-owner-github-card">
                    <div className="rb-owner-github-heading">
                      <div className="rb-owner-tool-icon rb-owner-github-mark" aria-hidden="true">GH</div>
                      <div><h4>Import source from GitHub</h4><p>Attach a snapshot of a public repository to this game.</p></div>
                    </div>
                    <form className="rb-owner-github-form" onSubmit={importGitHubSource}>
                      <label className="rb-owner-field">
                        <span>Repository URL</span>
                        <input className="rb-owner-input" type="text" required value={githubRepoUrl} placeholder="https://github.com/owner/repository" onChange={(e) => setGithubRepoUrl(e.target.value)} />
                      </label>
                      <label className="rb-owner-field">
                        <span>Branch <small>Optional</small></span>
                        <input className="rb-owner-input" value={githubBranch} placeholder="Default branch" onChange={(e) => setGithubBranch(e.target.value)} />
                      </label>
                      <div className="rb-owner-github-submit">
                        <span>Imports a point-in-time ZIP snapshot up to 40 MB. Reimport after pushing changes; this does not replace the playable build.</span>
                        <button className="rb-btn rb-owner-action" type="submit" disabled={updating || !githubRepoUrl.trim()}>{updating ? 'Importing…' : 'Import repository ZIP'}</button>
                      </div>
                    </form>
                  </div>
                </section>

                <section className="rb-owner-section">
                  <div className="rb-owner-section-heading">
                    <div><span className="rb-owner-step">04</span><h3>Screenshots and trailer</h3></div>
                    <span>Add up to 8 images or videos to show players what to expect.</span>
                  </div>
                  <div className="rb-owner-media-row">
                    <input ref={mediaInputRef} className="rb-owner-file" type="file" accept="video/*,image/*" aria-label="Choose a screenshot or trailer" />
                    <button className="rb-btn rb-owner-action" type="button" disabled={updating} onClick={addMedia}>{updating ? 'Uploading…' : 'Add to gallery'}</button>
                    <span>Images up to 8 MB · Videos up to 100 MB</span>
                  </div>
                </section>
              </>
            )}

            {isAdmin && (
              <section className="rb-owner-admin-row">
                <div><h3>Site administration</h3><p>Admin actions affect the public listing.</p></div>
                <button className="rb-btn" onClick={toggleGem} type="button">{game.gem ? 'Remove Hidden Gem' : 'Mark as Hidden Gem'}</button>
              </section>
            )}
            <div className="rb-owner-danger-row">
              <div><h3>Delete this game</h3><p>This permanently removes the game and its page.</p></div>
              <button className="rb-btn rb-btn-red" onClick={deleteGame} type="button">{game.isOwner ? 'Delete game' : 'Delete game (admin)'}</button>
            </div>
          </div>
        </section>
      )}

      {/* info strip (like the classic game page table) */}
      <div className="rb-box" style={{ marginTop: 12, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
          <tbody>
            <tr>
              {[
                ['Downloads', fmtCount(game.downloads)],
                ['Views', fmtCount(game.views)],
                ['Played By', game.playtime ? String(game.playtime.players) : '—'],
                ['Hours Played', game.playtime ? (game.playtime.totalSeconds / 3600).toFixed(1) : '—'],
                ['Avg Session', game.playtime && game.playtime.avgSeconds > 0 ? fmtDuration(game.playtime.avgSeconds) : '—'],
                ['Rating', rs.avgRating !== null ? `${rs.avgRating.toFixed(1)}/5` : '—'],
                ['Positive', rs.positivePct !== null ? `${rs.positivePct}%` : '—'],
                ['Favorites', fmtCount(game.favorites)],
                ['Reviews', String(rs.reviewCount)],
                ['Created', fmtDate(game.createdAt)],
                ['Updated', timeAgo(game.updatedAt)],
                ['Engine', game.engine],
                ['Genre', game.genre],
              ].map(([k, v]) => (
                <td
                  key={k}
                  style={{
                    textAlign: 'center',
                    padding: '9px 8px',
                    borderLeft: '1px solid #e4eaf0',
                    verticalAlign: 'top',
                  }}
                >
                  <div style={{ fontSize: 10, color: '#7b8896', marginBottom: 3 }}>{k}</div>
                  <div style={{ font: 'bold 11px Verdana', color: '#24425f' }}>{v}</div>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      {/* 1-Click Launch Modal */}
      {launchModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(10, 20, 30, 0.72)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={() => setLaunchModalOpen(false)}
        >
          <div
            className="rb-box"
            style={{
              width: '100%',
              maxWidth: 480,
              background: '#fff',
              boxShadow: '0 8px 30px rgba(0,0,0,0.4)',
              borderRadius: 6,
              overflow: 'hidden',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="rb-panel-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>RetroBlox Launcher</span>
              <button
                type="button"
                onClick={() => setLaunchModalOpen(false)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#24425f',
                  fontSize: 16,
                  cursor: 'pointer',
                  fontWeight: 'bold',
                }}
              >
                
              </button>
            </div>
            <div style={{ padding: 22, textAlign: 'center' }}>
              <div
                style={{
                  width: 58,
                  height: 58,
                  borderRadius: 14,
                  background: installProgress !== null ? 'linear-gradient(135deg, #0288d1, #00c853)' : 'linear-gradient(135deg, #0d69ac, #00d26a)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#fff',
                  fontSize: 26,
                  marginBottom: 14,
                  boxShadow: '0 4px 14px rgba(0, 162, 255, 0.35)',
                }}
              >
                {installProgress !== null ? '' : '▶'}
              </div>
              <h2 style={{ margin: '0 0 6px', fontSize: 18, color: '#1c2733' }}>
                {installProgress !== null ? `Installing ${game.name} on Web...` : `Ready: ${game.name}`}
              </h2>
              <p style={{ margin: '0 0 16px', fontSize: 12, color: '#5a6b7b', lineHeight: 1.5 }}>
                {installProgress !== null
                  ? 'Installing game into your RetroBlox Web Library (no drive storage needed). It will open in the launcher.'
                  : 'Installed in your web library! When prompted by your browser, click “Open RetroBlox Launcher” to play.'}
              </p>

              {installProgress !== null && (
                <div style={{ background: '#f0f7fc', border: '1px solid #7cb5ec', borderRadius: 4, padding: '10px 12px', marginBottom: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 5, color: '#0d69ac', fontWeight: 'bold' }}>
                    <span>{installStatus || 'Installing game assets...'}</span>
                    <span>{installProgress}%</span>
                  </div>
                  <div style={{ width: '100%', height: 10, background: '#d8eaf8', borderRadius: 5, overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${installProgress}%`,
                        height: '100%',
                        background: 'linear-gradient(90deg, #0288d1, #00c853)',
                        transition: 'width 0.25s ease',
                      }}
                    />
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
                {lastLaunchUri && (
                  <button
                    type="button"
                    className="rb-btn rb-btn-green"
                    style={{ width: '100%', padding: '10px 0', fontSize: 14, fontWeight: 'bold' }}
                    onClick={() => {
                      window.location.href = lastLaunchUri
                    }}
                  >
                    ▶ Open in RetroBlox Launcher
                  </button>
                )}
                {game?.fileId && (
                  <button
                    type="button"
                    className="rb-btn"
                    onClick={downloadDirectFile}
                    style={{ width: '100%', padding: '9px 0', fontSize: 12, fontWeight: 'bold', background: '#fff' }}
                  >
                     Download Game to Drive ({game.fileName || 'Game Build'})
                  </button>
                )}
                <a
                  href="/downloads/RetroBloxLauncher.exe"
                  download="RetroBloxLauncher.exe"
                  className="rb-btn rb-btn-blue"
                  style={{ display: 'block', width: '100%', padding: '9px 0', fontSize: 12, textAlign: 'center', textDecoration: 'none', boxSizing: 'border-box' }}
                >
                   Download RetroBlox Launcher (.exe)
                </a>
              </div>
            </div>
            <div style={{ background: '#f4f8fb', padding: '10px 16px', borderTop: '1px solid #e4eaf0', textAlign: 'right' }}>
              <button
                type="button"
                className="rb-btn"
                style={{ fontSize: 11 }}
                onClick={() => setLaunchModalOpen(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Tag({ children, small }: { children: React.ReactNode; small?: boolean }) {
  return (
    <span
      style={{
        background: 'linear-gradient(180deg,#eef3f8,#dbe4ec)',
        border: '1px solid #b4c2cf',
        borderRadius: 3,
        padding: small ? '1px 6px' : '3px 8px',
        fontSize: small ? 9 : 10,
        font: `bold ${small ? 9 : 10}px Verdana`,
        color: '#3d566e',
      }}
    >
      {children}
    </span>
  )
}

function GroupGlyph() {
  return (
    <svg width="13" height="11" viewBox="0 0 14 12" aria-hidden="true">
      <rect x="1" y="4" width="8" height="7" fill="#dfe9f2" stroke="#5a7b9a" strokeWidth="1" />
      <rect x="5" y="1" width="8" height="7" fill="#c7d9ea" stroke="#5a7b9a" strokeWidth="1" />
      <rect x="7" y="3" width="2" height="2" fill="#5a7b9a" />
      <rect x="10" y="3" width="2" height="2" fill="#5a7b9a" />
    </svg>
  )
}

function StarIcon({ filled, half = false, size = 16 }: { filled: boolean; half?: boolean; size?: number }) {
  const id = half ? 'halfstar' : undefined
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      {half && (
        <defs>
          <linearGradient id={id}>
            <stop offset="50%" stopColor="#f2b01e" />
            <stop offset="50%" stopColor="#fff" />
          </linearGradient>
        </defs>
      )}
      <path
        d="M8 1l2.1 4.3 4.7.7-3.4 3.3.8 4.7L8 11.8l-4.2 2.2.8-4.7L1.2 6l4.7-.7z"
        fill={half ? `url(#${id})` : filled ? '#f2b01e' : '#fff'}
        stroke={filled || half ? '#b5830f' : '#7b8896'}
        strokeWidth="1"
      />
    </svg>
  )
}
