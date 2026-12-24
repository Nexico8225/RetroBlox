'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useRetro, api, letterAvatar, clearAuthToken, saveAuthToken, getAuthToken, isClientAdmin, type RetroUser } from '@/lib/economy/store'
import { getSavedAccounts, upsertSavedAccount, removeSavedAccount, type SavedAccount } from '@/lib/auth/session'
import { useSiteUi } from '@/lib/ui/siteui'
import { tixCompact } from '@/lib/economy/tix'
import { eggLogoClick } from '@/lib/avatar/eggs'

/* Avatar with letter fallback (Google-style first letter when no photo) */
export function Avatar({
  user,
  size = 40,
  rounded = 6,
}: {
  user?: { username?: string | null; avatarUrl?: string | null } | null
  size?: number
  rounded?: number | string
}) {
  const [err, setErr] = useState(false)
  const username = user?.username || 'User'
  const src = !user?.avatarUrl || err ? letterAvatar(username) : user.avatarUrl
  return (
    <img
      src={src}
      alt={`${username}'s avatar`}
      width={size}
      height={size}
      onError={() => setErr(true)}
      style={{
        width: size,
        height: size,
        borderRadius: rounded,
        border: '1px solid #8ba0b3',
        background: '#dde5ec',
        objectFit: 'cover',
        display: 'inline-block',
        flexShrink: 0,
      }}
    />
  )
}

/* Small game icon with fallback */
export function GameIcon({ src, name, size = 90 }: { src?: string | null; name: string; size?: number }) {
  const [err, setErr] = useState(false)
  const fallback = `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="150" height="150"><rect width="150" height="150" fill="#7c8ea0"/><text x="75" y="90" text-anchor="middle" font-family="Verdana" font-size="70" fill="#fff">${name.replace(/[^A-Za-z0-9]/g, '').charAt(0).toUpperCase() || 'G'}</text></svg>`
  )}`
  return (
    <img
      src={err || !src ? fallback : src}
      alt={name}
      onError={() => setErr(true)}
      style={{
        width: size,
        height: size,
        objectFit: 'cover',
        border: '1px solid #8ba0b3',
        background: '#dde5ec',
        flexShrink: 0,
      }}
    />
  )
}

export function OnlineDot({ online }: { online: boolean }) {
  return <span className={online ? 'rb-online-dot' : 'rb-offline-dot'} title={online ? 'Online now' : 'Offline'} />
}

/* ---------------- Header ---------------- */

/* The top strip carries only the pages people actually browse every day.
   Niche corners (Music, RetroLabs, SDK, Tix Store...) live in the footer and
   the mobile drawer — the sidebar was never meant to be a sitemap.
   The SITE OWNER can reorder / relabel / hide all of this at /site-ui —
   these entries are just the fallback. */
const NAV = [
  { label: 'Home', href: '/' },
  { label: 'Games', href: '/games' },
  { label: 'Webs', href: '/webs' },
  { label: 'Catalog', href: '/catalog' },
  { label: 'Trade Market', href: '/trades' },
  { label: 'Avatar', href: '/avatar' },
  { label: 'Create', href: '/create' },
  { label: 'Launcher', href: '/launcher' },
  { label: 'SDK', href: '/sdk' },
  { label: 'Videos', href: '/videos' },
  { label: 'Groups', href: '/groups' },
  { label: 'Communities', href: '/community' },
]

/** Navbar entries: the owner's saved links, or the defaults. */
function useNavLinks() {
  const links = useSiteUi((s) => s.config.links)
  const shown = links.filter((l) => l.show && l.label && l.href)
  return shown.length ? shown : NAV
}

export function Header() {
  const { user, pendingRequests, unreadChats, setPendingRequests, setUnreadChats, setToast } = useRetro()
  const siteName = useSiteUi((s) => s.config.siteName)
  const headerLogoUrl = useSiteUi((s) => s.config.headerLogoUrl)
  const headerWordmarkUrl = useSiteUi((s) => s.config.headerWordmarkUrl)
  const navLinks = useNavLinks()
  const router = useRouter()
  const pathname = usePathname()
  const [q, setQ] = useState('')

  useEffect(() => {
    // refresh pending friend-request + chat badges + the Tix wallet chip occasionally
    const tick = async () => {
      try {
        const res = await api<{ pendingFriendRequests: number; unreadChats: number; user: { rbxBalance?: number } | null }>('/api/me')
        setPendingRequests(res.pendingFriendRequests || 0)
        setUnreadChats(res.unreadChats || 0)
        const u = useRetro.getState().user
        if (u && res.user) useRetro.getState().setUser({ ...u, rbxBalance: res.user.rbxBalance ?? 0 })
      } catch { /* ignore */ }
    }
    tick()
    const t = setInterval(tick, 30000)
    return () => clearInterval(t)
  }, [setPendingRequests, setUnreadChats])

  function search(e: React.FormEvent) {
    e.preventDefault()
    router.push(q.trim() ? `/games?q=${encodeURIComponent(q.trim())}` : '/games')
    setQ('')
  }

  return (
    <header className="rb-header">
      <div className="rb-header-inner">
        {/* Mobile: burger menu + slide-in drawer (all the pages the tab bar can't fit) */}
        <MobileDrawer />

        {/* Logo — the user's own ReTROBLOX wordmark (white letters, red outline):
            look closely and you can see the ROBLOX hiding inside ReTROBLOX.
            The little R chip stays for phones, where the wordmark is hidden. */}
        <Link href="/" aria-label="RetroBlox home" onClick={eggLogoClick} style={{ display: 'flex', alignItems: 'center', gap: 8, textDecoration: 'none', flexShrink: 0 }}>
          <span
            className="rb-logo-chip"
            style={{
              display: 'inline-flex',
              padding: 3,
              background: 'linear-gradient(180deg,#fff,#dbe4ec)',
              border: '1px solid #005f9c',
              borderRadius: 4,
              boxShadow: 'inset 1px 1px 0 #fff',
            }}
          >
            <img src={headerLogoUrl || '/retro/logo.png'} alt={`${siteName} logo`} width={30} height={30} style={{ display: 'block' }} />
          </span>
          {/* span wrapper only — the <480px media rule hides the wordmark on
              phones and it must be able to win over inline styles */}
          <span className="rb-brand-desktop">
            <img
              src={headerWordmarkUrl || '/retro/logo-wordmark.png'}
              alt={siteName}
              style={{ display: 'block', height: 24, width: 'auto', filter: 'drop-shadow(0 2px 2px rgba(0,0,0,.5))' }}
            />
          </span>
        </Link>

        {/* Search — the blue bar now only carries logo + search + account,
            exactly like the old site, so the search finally has room to
            breathe (the nav links live in the white strip below). */}
        <form onSubmit={search} className="rb-header-search" style={{ display: 'flex', flex: 1, minWidth: 150, maxWidth: 560, marginLeft: 10 }}>
          <input
            className="rb-input"
            type="search"
            placeholder="Search games..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            style={{ flex: 1, minWidth: 0, borderRadius: '3px 0 0 3px', fontSize: 12.5, height: 30 }}
            aria-label="Search games"
          />
          <button className="rb-btn" type="submit" style={{ borderRadius: '0 3px 3px 0', borderLeft: 'none', height: 30 }}>
            Go
          </button>
        </form>

        {/* Right side — guests get Log In + Sign Up (logo LEFT, Sign Up RIGHT);
            members get the wallet chip, chat and profile actions */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 'auto' }}>
          <Link
            href="/launcher"
            title="Get the RetroBlox Game Launcher for Windows"
            className="rb-header-chip"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              background: 'linear-gradient(180deg, #2ecc71, #27ae60)',
              border: '1px solid #1e8449',
              borderRadius: 4,
              padding: '3px 9px',
              color: '#fff',
              textDecoration: 'none',
              fontSize: 11,
              fontWeight: 'bold',
              boxShadow: '0 1px 3px rgba(0,0,0,.2)',
            }}
          >
            <span>Get Launcher</span>
          </Link>
          {user ? (
            <>
              <Link
                href="/store"
                title="Tix Store — top up your wallet"
                className="rb-header-chip rb-wallet-chip"
                style={{
                  /* same quiet white glass as the profile chip — the gold
                     ticket icon is the only accent, no rainbow in the bar */
                  display: 'flex', alignItems: 'center', gap: 5,
                  background: 'rgba(255,255,255,.12)',
                  border: '1px solid rgba(255,255,255,.35)',
                  borderRadius: 4,
                  padding: '2px 8px',
                  color: '#fff',
                  textDecoration: 'none',
                  fontSize: 12,
                }}
              >
                {/* classic gold ticket — the 2016 bar showed your money flat on blue */}
                <svg
                  viewBox="0 0 24 24"
                  width="15"
                  height="15"
                  aria-hidden="true"
                  style={{ flexShrink: 0, filter: 'drop-shadow(0 1px 1px rgba(0,0,0,.45))' }}
                >
                  <path
                    d="M3 9V6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v3a2.5 2.5 0 0 0 0 6v3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-3a2.5 2.5 0 0 0 0-6z"
                    fill="#ffd34e"
                    stroke="#8a6d1a"
                    strokeWidth="1.2"
                  />
                  <path d="M15.5 6v2M15.5 10.5v2M15.5 15v2" stroke="#8a6d1a" strokeWidth="1.4" strokeDasharray="2.4 2.2" fill="none" />
                </svg>
                <span style={{ fontFamily: 'monospace' }}>{tixCompact(user.rbxBalance ?? 0)}</span>
                <span className="rb-wallet-buy" style={{ fontSize: 10, color: '#ffe07a' }}>+ Buy</span>
              </Link>

              <Link
                href="/chat"
                title="Chat with friends"
                aria-label="Chat"
                className="rb-header-chat"
                style={{ position: 'relative', display: 'inline-flex', padding: 6 }}
              >
                <ChatIcon />
                {unreadChats > 0 && (
                  <span className="rb-badge" style={{ position: 'absolute', top: -4, right: -7 }}>{unreadChats}</span>
                )}
              </Link>

              <Link
                href={`/users/${user.id}`}
                className="rb-header-chip"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  background: 'rgba(255,255,255,.12)',
                  border: '1px solid rgba(255,255,255,.35)',
                  borderRadius: 3,
                  padding: '3px 8px 3px 4px',
                  color: '#fff',
                  textDecoration: 'none',
                  fontSize: 11,
                }}
                title="My Profile"
              >
                <Avatar user={user as RetroUser} size={24} rounded={3} />
                <span
                  className="rb-chip-name"
                  style={{
                    maxWidth: 110,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {user.username}
                </span>
                {isClientAdmin(user) && <span className="rb-admin-badge">ADMIN</span>}
              </Link>
              {isClientAdmin(user) && (
                <Link
                  href="/admin/bots"
                  className="rb-header-chip"
                  title="Bot Cleanup — Purge junk bot accounts"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                    background: 'rgba(217, 30, 24, 0.35)',
                    border: '1px solid rgba(255, 120, 120, 0.7)',
                    borderRadius: 3,
                    padding: '3px 8px',
                    color: '#ffe4e4',
                    textDecoration: 'none',
                    fontSize: 11,
                    fontWeight: 'bold',
                  }}
                >
                  Bot Cleanup
                </Link>
              )}
            </>
          ) : (
            <>
              <Link href="/login" className="rb-btn" style={{ textDecoration: 'none' }}>
                Log In
              </Link>
              <Link href="/signup" className="rb-btn rb-btn-blue" style={{ textDecoration: 'none' }}>
                Sign Up
              </Link>
            </>
          )}
        </div>
      </div>

      {/* The classic white nav strip — the old site's second header row.
          All the page links live here so the blue bar stays clean. */}
      <nav className="rb-navbar" aria-label="Site sections">
        <div className="rb-navbar-inner">
          {navLinks.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={`rb-navbar-item${pathname === n.href ? ' rb-navbar-active' : ''}`}
            >
              {n.label}
            </Link>
          ))}
        </div>
      </nav>
    </header>
  )
}

function ChatIcon() {
  return (
    <svg width="22" height="18" viewBox="0 0 22 18" aria-hidden="true">
      <rect x="1" y="1.5" width="16" height="11" rx="3" fill="#e8eef4" stroke="#0d3054" strokeWidth="1.3" />
      <path d="M5 12.5v4l4.5-4" fill="#e8eef4" stroke="#0d3054" strokeWidth="1.3" strokeLinejoin="round" />
      <circle cx="6" cy="7" r="1.2" fill="#2a6cad" />
      <circle cx="9.5" cy="7" r="1.2" fill="#2a6cad" />
      <circle cx="13" cy="7" r="1.2" fill="#2a6cad" />
      <circle cx="18.5" cy="13" r="2.6" fill="#cfe0ef" stroke="#0d3054" strokeWidth="1.2" />
    </svg>
  )
}

/* ---------------- Sidebar ----------------
   The sidebar is YOUR hub — profile, friends, chat and the stuff you own.
   Browse-everything links live in the white strip under the header, and the
   niche corners live in the footer — this list stays short on purpose. */

export function AccountSwitcher({
  currentUser,
  onSwitched,
}: {
  currentUser: RetroUser
  onSwitched?: () => void
}) {
  const { setUser, setPendingRequests, setUnreadChats, setToast } = useRetro()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [switching, setSwitching] = useState<string | null>(null)
  const [accounts, setAccounts] = useState<SavedAccount[]>([])

  useEffect(() => {
    const tok = getAuthToken()
    if (tok && currentUser?.id) {
      const next = upsertSavedAccount({
        id: currentUser.id,
        username: currentUser.username,
        avatarUrl: currentUser.avatarUrl ?? null,
        bio: currentUser.bio ?? null,
        role: currentUser.role,
        token: tok,
      })
      setAccounts(next)
    } else {
      setAccounts(getSavedAccounts())
    }
  }, [currentUser.id, currentUser.username, currentUser.avatarUrl, currentUser.bio, currentUser.role])

  async function switchTo(acc: SavedAccount) {
    if (acc.id === currentUser.id) {
      setOpen(false)
      return
    }
    setSwitching(acc.id)
    try {
      const res = await fetch('/api/auth/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: acc.token }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.user || !data.token) {
        setAccounts(removeSavedAccount(acc.id))
        setToast(data.error || 'Saved session expired. Sign in again.')
        setSwitching(null)
        return
      }
      saveAuthToken(data.token)
      setAccounts(
        upsertSavedAccount({
          id: data.user.id,
          username: data.user.username,
          avatarUrl: data.user.avatarUrl ?? null,
          bio: data.user.bio ?? null,
          role: data.user.role,
          token: data.token,
        })
      )
      setUser(data.user)
      setPendingRequests(0)
      setUnreadChats(0)
      setOpen(false)
      onSwitched?.()
      router.refresh()
    } catch {
      setToast('Could not switch account.')
    } finally {
      setSwitching(null)
    }
  }

  function remove(e: React.MouseEvent, id: string) {
    e.stopPropagation()
    setAccounts(removeSavedAccount(id))
  }

  const filteredAccounts = accounts.filter((acc) => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      acc.username.toLowerCase().includes(q) ||
      (acc.bio || '').toLowerCase().includes(q)
    )
  })

  return (
    <div style={{ marginBottom: 6 }}>
      <button
        type="button"
        className="rb-btn rb-btn-blue"
        style={{ width: '100%', fontSize: 11 }}
        onClick={() => {
          setAccounts(getSavedAccounts())
          setSearch('')
          setOpen(true)
        }}
      >
        Switch Account ({accounts.length})
      </button>
      {open && (
        <div
          onClick={() => setOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            background: 'rgba(10, 20, 32, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(640px, 94vw)',
              maxHeight: '84vh',
              background: '#ffffff',
              border: '2px solid #1e78c8',
              borderRadius: 8,
              boxShadow: '0 18px 48px rgba(0,0,0,0.35)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '12px 16px',
                background: 'linear-gradient(180deg, #2d8ae0 0%, #1b65ad 100%)',
                color: '#fff',
              }}
            >
              <div style={{ fontWeight: 700, fontSize: 15 }}>
                Switch Account ({accounts.length})
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                style={{
                  border: '1px solid rgba(255,255,255,0.4)',
                  background: 'rgba(0,0,0,0.2)',
                  color: '#fff',
                  borderRadius: 4,
                  padding: '2px 9px',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                X
              </button>
            </div>

            <div style={{ padding: '12px 16px 8px', borderBottom: '1px solid #d9e3ec', background: '#f4f8fc' }}>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search accounts by username or description..."
                autoFocus
                style={{
                  width: '100%',
                  padding: '8px 12px',
                  fontSize: 13,
                  borderRadius: 5,
                  border: '1px solid #b5c6d6',
                  outline: 'none',
                  color: '#1c2733',
                  background: '#fff',
                }}
              />
            </div>

            <div
              style={{
                padding: 14,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                flex: 1,
                background: '#f7fbff',
              }}
            >
              {filteredAccounts.length === 0 ? (
                <div style={{ textAlign: 'center', padding: 24, color: '#647788', fontSize: 13 }}>
                  No accounts match &ldquo;{search}&rdquo;
                </div>
              ) : (
                filteredAccounts.map((acc) => {
                  const isCurrent = acc.id === currentUser.id
                  return (
                    <div
                      key={acc.id}
                      onClick={() => switchTo(acc)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        padding: '10px 12px',
                        borderRadius: 6,
                        background: isCurrent ? '#e1f2fb' : '#ffffff',
                        border: isCurrent ? '2px solid #2b83c6' : '1px solid #d1dde8',
                        cursor: switching ? 'wait' : 'pointer',
                      }}
                    >
                      <Avatar user={acc} size={52} rounded={6} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span
                            style={{
                              fontSize: 15,
                              fontWeight: 700,
                              color: '#153e63',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {switching === acc.id ? 'Switching...' : acc.username}
                          </span>
                          {isCurrent && (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                color: '#0b6e4f',
                                background: '#d2f4e5',
                                padding: '2px 7px',
                                borderRadius: 4,
                              }}
                            >
                              Active
                            </span>
                          )}
                          {acc.role === 'admin' && (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                color: '#8a3b00',
                                background: '#ffe3c2',
                                padding: '2px 7px',
                                borderRadius: 4,
                              }}
                            >
                              Admin
                            </span>
                          )}
                        </div>
                        <div
                          style={{
                            marginTop: 3,
                            fontSize: 12,
                            color: acc.bio ? '#4a5d6e' : '#8da0b2',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            display: '-webkit-box',
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: 'vertical',
                          }}
                        >
                          {acc.bio || 'No description'}
                        </div>
                      </div>
                      {!isCurrent && (
                        <button
                          type="button"
                          aria-label={`Remove ${acc.username}`}
                          title="Remove from saved accounts"
                          onClick={(e) => remove(e, acc.id)}
                          style={{
                            border: '1px solid #d4dee7',
                            background: '#f5f8fb',
                            color: '#6b7d8e',
                            borderRadius: 4,
                            cursor: 'pointer',
                            fontSize: 12,
                            fontWeight: 700,
                            padding: '4px 8px',
                          }}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  )
                })
              )}
            </div>

            <div style={{ padding: '10px 16px', borderTop: '1px solid #d9e3ec', background: '#ffffff', display: 'flex', gap: 8 }}>
              <Link
                href="/login?add=1"
                onClick={() => {
                  setOpen(false)
                  onSwitched?.()
                }}
                className="rb-btn rb-btn-blue"
                style={{ flex: 1, fontSize: 13, padding: '8px 12px', textAlign: 'center', display: 'block' }}
              >
                + Add Existing Account
              </Link>
              <Link
                href="/signup?add=1"
                onClick={() => {
                  setOpen(false)
                  onSwitched?.()
                }}
                className="rb-btn rb-btn-green"
                style={{ flex: 1, fontSize: 13, padding: '8px 12px', textAlign: 'center', display: 'block' }}
              >
                + Create Account
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export function Sidebar() {
  const { user, pendingRequests, unreadChats, setUser, setPendingRequests, setUnreadChats, setToast } = useRetro()
  const sidebarGroups = useSiteUi((s) => s.config.sidebar)
  const router = useRouter()
  const pathname = usePathname()
  if (!user) return null

  async function logout() {
    try {
      await api('/api/auth/logout', { method: 'POST' })
    } catch { /* ignore */ }
    clearAuthToken()
    setUser(null)
    setPendingRequests(0)
    setUnreadChats(0)
    setToast(null)
    router.push('/login')
  }

  const item = (label: string, href: string, badge?: number) => {
    const active = pathname === href
    return (
      <Link
        key={href + label}
        href={href}
        className="rb-side-item"
        style={{
          background: active ? '#e1f2fb' : 'transparent',
          color: active ? '#00639e' : '#1c4e7c',
        }}
      >
        <span>{label}</span>
        {badge ? <span className="rb-badge">{badge}</span> : null}
      </Link>
    )
  }

  // little uppercase group headers that organize the sidebar
  const sec = (label: string) => <div className="rb-side-sec">{label}</div>

  /* badge logic lives on href so the owner can move links between groups */
  const badgeFor = (href: string) =>
    href === '/friends' ? pendingRequests || undefined : href === '/chat' ? unreadChats || undefined : undefined

  /* {me} in a saved href points at MY profile */
  const hrefFor = (href: string) => href.replace(/\{me\}/g, user.id)

  return (
    <aside className="rb-sidebar" style={{ width: 200, flexShrink: 0 }}>
      {/* user card — this is the profile tab: profile, friends, chat and log out live here */}
      <div className="rb-box" style={{ marginBottom: 10, overflow: 'hidden' }}>
        <div style={{ padding: 10, display: 'flex', alignItems: 'center', gap: 8, background: 'linear-gradient(180deg,#eef4fa,#dbe6f0)' }}>
          <Avatar user={user} size={44} />
          <div>
            <Link href={`/users/${user.id}`} className="rb-link" style={{ fontSize: 12, display: 'block' }}>
              {user.username}
            </Link>
            {isClientAdmin(user) && (
              <div style={{ marginTop: 2 }}>
                <span className="rb-admin-badge">ADMIN</span>
              </div>
            )}
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10, color: '#5a6b7b' }}>
              <OnlineDot online={user.online} /> {user.online ? 'Online' : 'Offline'}
            </span>
          </div>
        </div>
        {/* the owner's groups (edited at /site-ui) */}
        {sidebarGroups.map(
          (g) =>
            g.title &&
            g.links.some((l) => l.show && l.label && l.href) && (
              <div key={g.title}>
                {sec(g.title)}
                {g.links.map((l) =>
                  l.show && l.label && l.href ? item(l.label, hrefFor(l.href), badgeFor(l.href)) : null
                )}
              </div>
            )
        )}
        {/* Account + Log Out are ALWAYS here — the owner can't lock themselves out */}
        {sec('Account')}
        {isClientAdmin(user) && item('Bot Cleanup', '/admin/bots')}
        {isClientAdmin(user) && item('Admin Panel', '/admin')}
        {isClientAdmin(user) && item('Site UI Editor', '/site-ui')}
        {item('Settings', '/settings')}
        <div style={{ padding: '8px 10px', borderTop: '1px solid #e4eaf0' }}>
          <AccountSwitcher currentUser={user} />
          <button className="rb-btn rb-btn-red" style={{ width: '100%', fontSize: 11 }} onClick={logout}>
            Log Out
          </button>
        </div>
      </div>
    </aside>
  )
}

/* ---------------- Mobile bottom tab bar ---------------- */

function TabHome() {
  return (
    <svg width="21" height="21" viewBox="0 0 22 22" aria-hidden="true">
      <path
        d="M11 2.6 1.8 10.8h2.7V19h5v-5.2h3V19h5v-8.2h2.7z"
        fill="currentColor"
      />
    </svg>
  )
}

function TabGames() {
  return (
    <svg width="21" height="21" viewBox="0 0 22 22" aria-hidden="true">
      <path
        fillRule="evenodd"
        d="M5.2 2.6 19.4 6.3 15.7 20.5 1.5 16.8Zm4.6 6.1-.9 3.4 3.4.9.9-3.4z"
        fill="currentColor"
        transform="rotate(-4 11 11)"
      />
    </svg>
  )
}

function TabChat() {
  return (
    <svg width="21" height="21" viewBox="0 0 22 22" aria-hidden="true">
      <path
        fillRule="evenodd"
        d="M2.5 3.5h17v11.5h-9.8L5 19.6v-4.6H2.5zm4 3.6v2.3h2.3V7.1zm4.3 0v2.3h2.3V7.1zm4.4 0v2.3h2.3V7.1z"
        fill="currentColor"
      />
    </svg>
  )
}

function TabProfile() {
  return (
    <svg width="21" height="21" viewBox="0 0 22 22" aria-hidden="true">
      <path
        d="M11 3.2a3.6 3.6 0 1 1 0 7.2 3.6 3.6 0 0 1 0-7.2zM3.2 19.2c0-3.7 3.5-6 7.8-6s7.8 2.3 7.8 6z"
        fill="currentColor"
      />
    </svg>
  )
}

function TabCommunity() {
  return (
    <svg width="21" height="21" viewBox="0 0 22 22" aria-hidden="true">
      <path
        d="M8.5 3.5h11a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H18v3.4l-3.6-3.4H8.5A1.5 1.5 0 0 1 7 11V5a1.5 1.5 0 0 1 1.5-1.5z"
        fill="currentColor"
        opacity="0.95"
      />
      <path
        d="M4.2 7.5H3A1.5 1.5 0 0 0 1.5 9v6A1.5 1.5 0 0 0 3 16.5h1.2v3.2l3.4-3.2h4.6c.6 0 1.1-.3 1.4-.8v-1.2H8.2L4.2 10.7z"
        fill="currentColor"
        opacity="0.55"
      />
    </svg>
  )
}

function BurgerIcon() {
  return (
    <svg width="20" height="16" viewBox="0 0 20 16" aria-hidden="true">
      <rect x="1" y="1.5" width="18" height="2.6" rx="1" fill="currentColor" />
      <rect x="1" y="6.7" width="18" height="2.6" rx="1" fill="currentColor" />
      <rect x="1" y="11.9" width="18" height="2.6" rx="1" fill="currentColor" />
    </svg>
  )
}

function CreatePlus() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 4.5v15M4.5 12h15" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" />
    </svg>
  )
}

/* ---------------- Mobile drawer (burger menu) ---------------- */

function MobileDrawer() {
  const { user, pendingRequests, unreadChats, setUser, setPendingRequests, setUnreadChats, setToast } = useRetro()
  const pathname = usePathname()
  const router = useRouter()
  const [openPath, setOpenPath] = useState<string | null>(null)
  // derived: the drawer is only open for the pathname it was opened on —
  // navigating anywhere automatically closes it (no setState-in-effect needed)
  const open = openPath !== null && openPath === pathname
  const close = () => setOpenPath(null)

  // lock body scroll + close on Escape while open
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenPath(null)
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [open])

  if (!user) return null

  async function logout() {
    setOpenPath(null)
    try {
      await api('/api/auth/logout', { method: 'POST' })
    } catch { /* ignore */ }
    clearAuthToken()
    setUser(null)
    setPendingRequests(0)
    setUnreadChats(0)
    setToast(null)
    router.push('/login')
  }

  const link = (label: string, href: string, badge?: number) => {
    const active = pathname === href
    return (
      <Link
        key={href}
        href={href}
        onClick={close}
        className={`rb-drawer-item${active ? ' rb-drawer-active' : ''}`}
      >
        <span>{label}</span>
        {badge ? <span className="rb-badge">{badge}</span> : null}
      </Link>
    )
  }

  return (
    <>
      <button
        type="button"
        className="rb-mobile-burger"
        aria-label="Open menu"
        aria-expanded={open}
        onClick={() => setOpenPath(pathname)}
      >
        <BurgerIcon />
      </button>

      {/* rendered only while open so the backdrop animates in cleanly */}
      {open && <div className="rb-drawer-backdrop" onClick={close} />}

      <div className={`rb-drawer${open ? ' rb-drawer-open' : ''}`} aria-hidden={!open}>
        <div className="rb-drawer-head">
          <Avatar user={user as RetroUser} size={38} rounded={4} />
          <div style={{ minWidth: 0 }}>
            <div style={{ color: '#fff', fontSize: 12, textShadow: '1px 1px 0 rgba(0,0,0,.45)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 130 }}>
              {user.username}
            </div>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10, color: '#bcd8ef' }}>
              <OnlineDot online={user.online} /> {user.online ? 'Online' : 'Offline'}
              {isClientAdmin(user) && <span className="rb-admin-badge">ADMIN</span>}
            </span>
          </div>
          <button type="button" className="rb-drawer-x" aria-label="Close menu" onClick={close}>
            X
          </button>
        </div>

        <div className="rb-drawer-sec">Browse</div>
        {link('Games', '/games')}
        {link('Catalog', '/catalog')}
        {link('Videos', '/videos')}
        {link('Music', '/music')}
        {link('Groups', '/groups')}
        {link('RetroLabs', '/labs')}
        {link('Communities', '/community')}

        <div className="rb-drawer-sec">You</div>
        {link('My Games', '/my')}
        {link('Avatar Editor', '/avatar')}
        {link('Favorites', '/favorites')}
        {link('Friends', '/friends', pendingRequests || undefined)}
        {link('Tix Store', '/store')}
        {isClientAdmin(user) && link('Bot Cleanup', '/admin/bots')}
        {isClientAdmin(user) && link('Tix Admin', '/admin')}
        {isClientAdmin(user) && link('Site UI Editor', '/site-ui')}
        {link('Analytics', '/analytics')}
        {link('RetroBlox SDK', '/sdk')}
        {link('Settings', '/settings')}

        <div className="rb-drawer-logout">
          <AccountSwitcher currentUser={user} onSwitched={close} />
          <button className="rb-btn rb-btn-red" style={{ width: '100%', fontSize: 12 }} onClick={logout}>
            Log Out
          </button>
        </div>
      </div>
    </>
  )
}

function MobileTabs() {
  const { user, pendingRequests, unreadChats } = useRetro()
  const pathname = usePathname()
  if (!user) return null

  const profileHref = `/users/${user.id}`
  const tabs: { label: string; href: string; icon: React.ReactNode; badge?: number; active: boolean; create?: boolean }[] = [
    { label: 'Home', href: '/', icon: <TabHome />, active: pathname === '/' },
    { label: 'Games', href: '/games', icon: <TabGames />, active: pathname.startsWith('/games') || pathname.startsWith('/my') },
    { label: 'Create', href: '/create', icon: <CreatePlus />, active: pathname.startsWith('/create'), create: true },
    { label: 'Community', href: '/community', icon: <TabCommunity />, active: pathname.startsWith('/community') || pathname.startsWith('/labs') || pathname.startsWith('/subs') || pathname.startsWith('/videos') },
    { label: 'Chat', href: '/chat', icon: <TabChat />, badge: unreadChats || undefined, active: pathname.startsWith('/chat') },
    { label: 'Profile', href: profileHref, icon: <TabProfile />, badge: pendingRequests || undefined, active: pathname === profileHref || pathname.startsWith('/settings') || pathname.startsWith('/favorites') || pathname.startsWith('/friends') || pathname.startsWith('/users') || pathname.startsWith('/analytics') },
  ]

  return (
    <nav className="rb-mobile-tabs" aria-label="Mobile navigation">
      {tabs.map((t) =>
        t.create ? (
          <Link
            key={t.label}
            href={t.href}
            className={`rb-mobile-tab rb-mobile-tab-create${t.active ? ' rb-tab-active' : ''}`}
            aria-label={t.label}
            aria-current={t.active ? 'page' : undefined}
          >
            <span className="rb-create-fab">{t.icon}</span>
            <span className="rb-ctab-label">{t.label}</span>
          </Link>
        ) : (
          <Link
            key={t.label}
            href={t.href}
            className={`rb-mobile-tab${t.active ? ' rb-tab-active' : ''}`}
            aria-label={t.label}
            aria-current={t.active ? 'page' : undefined}
          >
            {t.icon}
            <span>{t.label}</span>
            {t.badge ? <span className="rb-badge">{t.badge}</span> : null}
          </Link>
        )
      )}
    </nav>
  )
}

/* ---------------- Page shell (gate + chrome) ---------------- */

/** Sets a per-page browser tab title (every page is its own URL). */
export function Title({ t }: { t: string }) {
  const siteName = useSiteUi((s) => s.config.siteName)
  useEffect(() => {
    document.title = t === siteName ? t : `${t} - ${siteName}`
  }, [t, siteName])
  return null
}

export function BootScreen() {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(180deg,#0b1c2c,#123a5c)',
        color: '#ffd34e',
        fontSize: 16,
        fontFamily: 'Verdana, sans-serif',
        flexDirection: 'column',
        gap: 16,
      }}
    >
      <img src="/retro/logo-wordmark.png" alt="ReTROBLOX" style={{ display: 'block', height: 44, width: 'auto' }} />
      Loading RetroBlox...
    </div>
  )
}

/**
 * Roots a guest may browse without an account — like the old Roblox, you
 * could wander games and the catalog before signing up. Everything else
 * (create, chat, wallet, settings...) bounces to /login.
 */
const PUBLIC_ROOTS = ['/', '/games', '/catalog', '/labs', '/community', '/groups', '/music', '/videos', '/users', '/sdk', '/launcher', '/colorworld', '/download']
function isPublicPath(p: string) {
  return PUBLIC_ROOTS.some((r) => (r === '/' ? p === '/' : p === r || p.startsWith(r + '/')))
}

/**
 * Wraps every logged-in page: waits for boot, bounces guests to /login,
 * and renders the retro header + sidebar + footer chrome around children.
 */
export function Page({ children }: { children: React.ReactNode }) {
  const { booted, user } = useRetro()
  const footer = useSiteUi((s) => s.config.footer)
  const footerLogoUrl = useSiteUi((s) => s.config.footerLogoUrl)
  const siteName = useSiteUi((s) => s.config.siteName)
  const router = useRouter()
  const pathname = usePathname()
  const pub = isPublicPath(pathname)

  useEffect(() => {
    if (booted && !user && !pub) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`)
    }
  }, [booted, user, router, pathname, pub])

  /* per-page targeting for the owner's custom CSS: body[data-path^='/games'] */
  useEffect(() => {
    document.body.dataset.path = pathname
  }, [pathname])

  if (!booted) return <BootScreen />
  if (!user && !pub) return null

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <Header />
      <main
        className="rb-main"
        style={{
          flex: 1,
          width: '100%',
          maxWidth: 1280,
          margin: '0 auto',
          padding: '18px 22px',
          display: 'flex',
          flexWrap: 'wrap',
          gap: 14,
          alignItems: 'flex-start',
          boxSizing: 'border-box',
        }}
      >
        <Sidebar />
        <div style={{ flex: 1, minWidth: 0, paddingBottom: 12 }}>{children}</div>
      </main>
      <footer className="rb-footer">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
          <img
            src={footerLogoUrl || '/retro/logo-wordmark.png'}
            alt={siteName}
            style={{ display: 'block', height: 17, width: 'auto', filter: 'drop-shadow(0 1px 1px rgba(0,0,0,.55))' }}
          />
          <span>{footer.tagline}</span>
        </div>
        <div>
          <Link href="/" className="rb-link">Home</Link> · <Link href="/games" className="rb-link">Games</Link> ·{' '}
          <Link href="/webs" className="rb-link">Webs</Link> · <Link href="/videos" className="rb-link">Videos</Link> ·{' '}
          <Link href="/labs" className="rb-link">RetroLabs</Link> · <Link href="/community" className="rb-link">Communities</Link> ·{' '}
          <Link href="/groups" className="rb-link">Groups</Link> ·{' '}
          <Link href="/music" className="rb-link">Music</Link> ·{' '}
          <Link href="/catalog" className="rb-link">Catalog</Link> ·{' '}
          <Link href="/store" className="rb-link">Tix Store</Link> ·{' '}
          <Link href="/avatar" className="rb-link">Avatar</Link> · <Link href="/launcher" className="rb-link">Launcher</Link> · <Link href="/sdk" className="rb-link">RetroBlox SDK</Link> · <Link href="/colorworld" className="rb-link">ColorWorld</Link> ·{' '}
          <Link href="/create" className="rb-link">Create</Link> ·{' '}
          {new Date().getFullYear()} RetroBlox Corporation
        </div>
        <div style={{ fontSize: 10, color: '#7fa8c9' }}>{footer.bottom}</div>
      </footer>
      {user && <MobileTabs />}
    </div>
  )
}
