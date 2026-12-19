'use client'

/* ================= Catalog (/catalog) =================
   Avatar UGC made by the community: hats, faces, back accessories,
   shirts, pants and gear. Items are free or paid in Tix — paid items
   are bought from your server-side wallet (the price the creator set
   is the price you pay, limiteds included), "Get" grabs free items.
   Everything lands in your inventory, the Avatar Editor wears it,
   and games download it by asset id. Owners can edit their own items
   right on the card. */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { useRetro, api, flash, refreshBalance, attachUpload } from '@/lib/economy/store'
import { Avatar } from '@/components/retro/layout/Shell'
import {
  UGC_TYPES,
  UGC_TYPE_LABELS,
  DEFAULT_AVATAR,
  buildPreviewParts,
  resolveDefaultAsset,
  is3DType,
  isRiggedType,
  ANIM_SLOTS,
  ANIM_SLOT_LABELS,
  type AnimSlot,
  type AnimClipsT,
  type AnimTargetT,
  placementJson,
  type Placement,
} from '@/lib/avatar/avatarAssets'
import { MODEL_ACCEPT, fileToGlb, fileToGlbWithCheck, modelTooBig, inspectGlbAnimations } from '@/lib/three/convert'
import { parseRbxAnimationPackage, buildR6AnimationGlb } from '@/lib/avatar/rbxAnimParser'
import { captureNoobThumb, captureRiggedThumb } from '@/lib/three/animCapture'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { AvatarLook3D } from '@/lib/three/rig'
import { clipHasBoneTracks } from '@/lib/three/rig'

/* 3D pieces load on demand (three.js is heavy and browser-only) */
const PlacementEditor = dynamic(() => import('@/components/retro/avatar/PlacementEditor'), { ssr: false })
const Player3DView = dynamic(() => import('@/components/retro/games/Player3DView'), { ssr: false })
/** live item-only white thumbnail — replaces stale baked shots (blue sky /
 *  player model / gizmo arrows) for every 3D item, no re-upload needed */
const ItemThumb3D = dynamic(() => import('@/components/retro/avatar/ItemThumb3D'), { ssr: false })

/* singular label per type for the template link ("Hat template", not "Hats template") */
const TYPE_SINGULAR: Record<string, string> = {
  hat: 'Hat', hair: 'Hair', face: 'Face', tshirt: 'T-Shirt', shirt: 'Shirt', pants: 'Pants',
  gear: 'Gear', accessory: 'Back Accessory', neck: 'Neck Accessory',
  shoulder: 'Shoulder Accessory', front: 'Front Accessory', waist: 'Waist Accessory',
  emote: 'Emote', bundle: 'Bundle', anim: 'Animation Pack',
}

/* A never-blank placeholder for a thumbnail whose image failed to load
   (the "wheres the icon of the ugc" bug): the item type drawn on a soft
   card so the slot ALWAYS shows something meaningful. */
function thumbPlaceholder(type: string): string {
  const label = (type === 'accessory' ? 'BACK' : type || 'UGC').toUpperCase()
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='220' height='220'>`
    + `<rect width='220' height='220' fill='#f2f6fa'/>`
    + `<rect x='10' y='10' width='200' height='200' fill='none' stroke='#d4dce4' stroke-width='3' stroke-dasharray='8 6' rx='12'/>`
    + `<circle cx='110' cy='88' r='34' fill='none' stroke='#b8c6d2' stroke-width='5'/>`
    + `<path d='M60 168 L92 118 L114 142 L134 112 L162 168 Z' fill='#dbe4ec'/>`
    + `<text x='110' y='196' font-family='Verdana,sans-serif' font-size='17' font-weight='bold' fill='#9aa7b4' text-anchor='middle'>${label}</text>`
    + `</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/* Blender's glTF/FBX exports sometimes name animations "Armature|wave" —
   the prefix is the ARMATURE object, not the action. The dropdowns and the
   timeline show just the action tail; the RAW name still rides to publish
   (the Godot kit looks the clip up by exactly that name in the same GLB). */
function clipLabel(name: string): string {
  const i = name.lastIndexOf('|')
  return i >= 0 ? name.slice(i + 1).trim() : name
}

/* short placement hint per type — placement is the creator's call, we never move it */
const TYPE_HINTS: Record<string, string> = {
  hat: 'Upload a 3D model (FBX / GLB / OBJ / RBXM), then place it on the player model in 3D. It renders exactly where you leave it.',
  hair: 'Upload a 3D hairstyle (FBX / GLB / OBJ) and place it on the head in 3D where it belongs.',
  accessory: 'Upload a 3D model — wings, capes, backpacks — and place it on the back in 3D where it belongs.',
  neck: 'Upload a 3D model — scarves, necklaces, collars — and place it around the neck in 3D.',
  shoulder: 'Upload a 3D model — pauldrons, shoulder buddies — and place it on a shoulder in 3D.',
  front: 'Upload a 3D model — badges, chest plates — and place it on the chest in 3D.',
  waist: 'Upload a 3D model — belts, capes ties, pouches — and place it around the waist in 3D.',
  gear: 'Upload a 3D model (FBX / GLB / OBJ / RBXM) — a tool or prop — and place it in 3D.',
  face: 'The whole box is the face on the front of the head. The default face is the classic Smile.',
  tshirt: 'Just an image — it goes on the FRONT of the torso, exactly where you draw it.',
  shirt: 'A texture that wraps the torso and arms. Paint inside the RIGHT ARM / TORSO / LEFT ARM zones.',
  pants: 'A texture that wraps the legs. Paint inside the RIGHT LEG / LEFT LEG zones.',
  emote: 'A Roblox animation (.rbxm / .rbxmx) or rigged GLB from Blender — the character performs it. Preview it right here before publishing.',
  bundle: 'A rigged body model that REPLACES body parts — import a model with a rig, or animate it too. The parts are detected from their names.',
  anim: 'A rigged GLB whose clips replace the REAL idle / walk / jump / climb / fall — they play in realtime. Map each move to a clip below.',
}

/* the classic BrickColor palette — the same swatches the old color pickers
   gave you (Body Colors, Studio parts). Flat-painting a UGC model should
   feel exactly like painting a part in 2016. */
const BRICK_COLORS: [string, string][] = [
  ['White', '#F2F3F3'],
  ['Medium stone grey', '#A3A2A5'],
  ['Dark stone grey', '#635F62'],
  ['Black', '#1B2A35'],
  ['Bright red', '#C4281C'],
  ['Bright orange', '#DA8541'],
  ['Bright yellow', '#F5CD30'],
  ['Brick yellow', '#D7C59A'],
  ['Nougat', '#CC8E69'],
  ['Reddish brown', '#694028'],
  ['Bright green', '#4B974B'],
  ['Pastel blue', '#80BBDB'],
  ['Bright blue', '#0D69AC'],
  ['Bright violet', '#6B327C'],
  ['Pink', '#FF66CC'],
  ['Cyan', '#04AFEC'],
]

/** the shared swatch row used by publish + edit — one classic palette */
function BrickSwatches({
  value,
  onPick,
  disabled,
}: {
  value?: string
  onPick: (hex: string) => void
  disabled?: boolean
}) {
  return (
    <div
      className="rb-brick-swatches"
      role="group"
      aria-label="Classic BrickColors"
      title={disabled ? 'Remove the texture to paint flat colors' : undefined}
    >
      {BRICK_COLORS.map(([name, hex]) => (
        <button
          key={hex}
          type="button"
          className="rb-brick-swatch"
          title={name}
          aria-label={`Flat color ${name}`}
          disabled={disabled}
          data-on={value && value.toLowerCase() === hex.toLowerCase() ? '1' : '0'}
          style={{ background: hex }}
          onClick={() => onPick(hex)}
        />
      ))}
    </div>
  )
}

/**
 * The upload preview shows ONLY the item — no player model behind it, no
 * template clutter — on white so the art reads exactly like the catalog.
 * (The "how it sits on you" check happens in the Avatar Editor and the 3D
 * try-on; the publish preview is about the art itself.)
 */
const PREVIEW_BG = '#ffffff'

interface CatalogItem {
  id: string
  assetId: string
  name: string
  description: string
  tags?: string
  type: string
  price: number
  isLimited: boolean
  isSuperLimited?: boolean
  stock: number | null
  bestPrice?: number | null
  rap?: number | null
  sold: number
  remaining: number | null
  ownersBoost: number
  owners: number
  buyPrice: number // what a buyer pays — limiteds: the RISING price
  imageFileId: string
  modelFileId: string | null
  textureFileId: string | null
  baseColor: string | null
  placement: Placement | null
  animClips?: AnimClipsT | null
  animTarget?: AnimTargetT | null
  bundleParts?: string[] | null
  hasRig?: boolean
  creator: { id: string; username: string; avatarUrl: string | null }
  group: { id: string; name: string } | null
  createdAt: string
  deletedAt?: string | null
}

interface GroupOpt { id: string; name: string }

export function CatalogView({ initialType = '', initialQ = '' }: { initialType?: string; initialQ?: string }) {
  const { user, setToast } = useRetro()
  const [items, setItems] = useState<CatalogItem[]>([])
  const [ownedIds, setOwnedIds] = useState<string[]>([])
  const [type, setType] = useState(initialType)
  const [q, setQ] = useState(initialQ)
  const [onlyLimited, setOnlyLimited] = useState(false)
  const [loading, setLoading] = useState(true)
  const [showPublish, setShowPublish] = useState(false)
  const [myGroups, setMyGroups] = useState<GroupOpt[]>([])
  const [tryOn, setTryOn] = useState<CatalogItem | null>(null)
  const [editing, setEditing] = useState<CatalogItem | null>(null)
  const isAdmin = user?.role === 'admin'

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (type) params.set('type', type)
      if (q.trim()) params.set('q', q.trim())
      if (onlyLimited) params.set('limited', '1')
      const res = await api<{ items: CatalogItem[]; ownedItemIds: string[] }>(`/api/catalog?${params}`)
      setItems(res.items)
      setOwnedIds(res.ownedItemIds)
    } catch { /* ignore */ } finally {
      setLoading(false)
    }
  }, [type, q, onlyLimited])

  useEffect(() => { load() }, [load])

  // group memberships drive both the publish-as-group dropdown and group-owner delete rights
  useEffect(() => {
    if (!user) return
    api<{ groups: GroupOpt[] }>('/api/groups').then((res) => setMyGroups(res.groups)).catch(() => {})
  }, [user])

  async function getItem(item: CatalogItem) {
    const isBuy = item.buyPrice > 0
    try {
      const res = await api<{ message: string; balanceAfter?: number }>(`/api/catalog/${item.id}`, {
        method: 'POST',
        body: JSON.stringify({ action: isBuy ? 'buy' : 'get' }),
      })
      flash(setToast, res.message || (isBuy ? 'Purchased!' : 'Added to your inventory!'))
      setOwnedIds((ids) => [...ids, item.id])
      if (isBuy) refreshBalance()
    } catch (e) {
      flash(setToast, e instanceof Error ? e.message : 'Failed', 3000)
    }
  }

  async function removeItem(item: CatalogItem) {
    if (!window.confirm(`Permanently delete "${item.name}"? This cannot be undone.`)) return
    try {
      await api(`/api/catalog/${item.id}`, { method: 'DELETE' })
      flash(setToast, 'UGC permanently deleted.')
      load()
    } catch (e) {
      flash(setToast, e instanceof Error ? e.message : 'Delete failed', 2400)
    }
  }

  const canDelete = (item: CatalogItem) =>
    !!user && (user.role === 'admin' || user.id === item.creator.id || (!!item.group && item.group.id && myGroups.some((g) => g.id === item.group!.id)))

  const canManage = (item: CatalogItem) =>
    canDelete(item) // same rule as delete: creator, group owner, or site admin

  return (
    <div>
      {/* hero — human words, not robot words */}
      <div className="rb-box" style={{ marginBottom: 12 }}>
        <div className="rb-panel-head"><span>Catalog</span></div>
        <div style={{ padding: 14, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div style={{ fontSize: 17, color: '#1c2733' }}>Hats, faces and gear made by players</div>
            <div style={{ fontSize: 11, color: '#5a6b7b', marginTop: 4 }}>
              Grab the official template, paint your item, publish it — it lands here with its own asset id.
              Get it, wear it in the <Link href="/avatar" className="rb-link">Avatar Editor</Link>,
              and it follows you into every RetroBlox game.
            </div>
          </div>
          {user && (
            <button className="rb-btn rb-btn-green" onClick={() => setShowPublish(!showPublish)}>
              {showPublish ? 'Close' : '+ Publish UGC'}
            </button>
          )}
        </div>
      </div>

      {showPublish && user && <PublishForm onDone={() => { setShowPublish(false); load() }} groups={myGroups} />}

      {/* search + type tabs */}
      <div className="rb-box" style={{ padding: 10, marginBottom: 12 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            className="rb-input"
            placeholder="Search the catalog..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            style={{ flex: 1, minWidth: 160, fontSize: 11 }}
            aria-label="Search catalog"
          />
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 8 }}>
          <button
            key="limiteds"
            type="button"
            onClick={() => setOnlyLimited(!onlyLimited)}
            aria-pressed={onlyLimited}
            style={{
              fontSize: 11,
              padding: '4px 10px',
              cursor: 'pointer',
              fontWeight: 'bold',
              border: onlyLimited ? '1px solid #1f9e33' : '1px solid #b7c6d4',
              background: onlyLimited ? 'linear-gradient(180deg,#3ec94e,#1f9e33)' : '#fff',
              color: onlyLimited ? '#fff' : '#1f9e33',
            }}
          >
            Limiteds
          </button>
          {['', ...UGC_TYPES].map((t) => (
            <button
              key={t || 'all'}
              type="button"
              onClick={() => setType(t)}
              aria-pressed={type === t}
              style={{
                fontSize: 11,
                padding: '4px 10px',
                cursor: 'pointer',
                border: type === t ? '1px solid #0069a8' : '1px solid #b7c6d4',
                background: type === t ? '#0085cf' : '#fff',
                color: type === t ? '#fff' : '#1c4e7c',
              }}
            >
              {t ? UGC_TYPE_LABELS[t] : 'Everything'}
            </button>
          ))}
        </div>
      </div>



      {/* item grid */}
      {loading ? (
        <div className="rb-box" style={{ padding: 40, textAlign: 'center', color: '#5a6b7b' }}>Loading the catalog...</div>
      ) : items.length === 0 ? (
        <div className="rb-box" style={{ padding: 40, textAlign: 'center', color: '#5a6b7b', fontSize: 12 }}>
          Nothing here yet — the catalog is a blank canvas.
          {user && <> Be the first: hit + Publish UGC and give RetroBlox its first hat.</>}
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(205px, 1fr))', gap: 10 }}>
          {items.map((item) => {
            const owned = ownedIds.includes(item.id)
            return (
              <div key={item.id} className="rb-box rb-card" style={{ padding: 0, overflow: 'hidden' }}>
                <div style={{ background: '#ffffff', borderBottom: '1px solid #dbe4ec', position: 'relative', aspectRatio: '1' }}>
                  {item.imageFileId ? (
                    <img
                      src={`/api/files/${item.imageFileId}`}
                      alt={item.name}
                      loading="lazy"
                      onError={(e) => {
                        const ph = thumbPlaceholder(item.type)
                        if (!e.currentTarget.src.startsWith('data:')) e.currentTarget.src = ph
                      }}
                      style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', background: '#ffffff' }}
                    />
                  ) : item.modelFileId ? (
                    <ItemThumb3D
                      modelUrl={`/api/files/${item.modelFileId}`}
                      placement={item.placement}
                      alt={item.name}
                      textureUrl={item.textureFileId ? `/api/files/${item.textureFileId}` : undefined}
                      color={item.baseColor || undefined}
                      style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', background: '#ffffff' }}
                    />
                  ) : (
                    <img
                      src={`/api/files/${item.imageFileId}`}
                      alt={item.name}
                      loading="lazy"
                      onError={(e) => {
                        // dead file id / truncated upload -> draw the type placeholder instead of a white hole
                        const ph = thumbPlaceholder(item.type)
                        if (!e.currentTarget.src.startsWith('data:')) e.currentTarget.src = ph
                      }}
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                  )}
                  <span
                    style={{
                      position: 'absolute', top: 6, left: 6, fontSize: 9, padding: '2px 6px',
                      background: '#0d69ac', color: '#fff', textTransform: 'uppercase', letterSpacing: '0.5px',
                    }}
                  >
                    {item.type === 'accessory' ? 'back' : item.type}
                  </span>
                  {item.isLimited && (
                    <span
                      title={item.stock != null ? `Limited — only ${item.stock} copies will ever exist` : "Limited — a collectible. When it's gone, it's gone."}
                      style={{
                        position: 'absolute', bottom: 6, left: 6, fontSize: 9, fontWeight: 'bold', padding: '2px 7px',
                        background: 'linear-gradient(180deg,#3ec94e,#1f9e33)', color: '#fff',
                        textTransform: 'uppercase', letterSpacing: '0.5px', border: '1px solid #fff',
                        borderRadius: 3, boxShadow: '1px 1px 3px rgba(0,0,0,.35)',
                      }}
                    >
                      LIMITED
                    </span>
                  )}
                  {item.isLimited && item.remaining != null && (
                    <span
                      title={`${item.remaining} of ${item.stock} copies left`}
                      style={{
                        position: 'absolute', top: 6, right: 6, fontSize: 9, fontWeight: 'bold', padding: '2px 6px',
                        background: item.remaining === 0 ? '#a81a13' : 'rgba(20,32,44,0.78)', color: '#fff',
                        border: '1px solid #fff', borderRadius: 3,
                      }}
                    >
                      {item.remaining === 0 ? 'SOLD OUT' : `${item.remaining} left`}
                    </span>
                  )}
                  {item.modelFileId && (
                    <button
                      type="button"
                      onClick={() => setTryOn(item)}
                      title="See it on the player model in 3D"
                      style={{
                        position: 'absolute', bottom: 6, right: 6, zIndex: 2, fontSize: 9, padding: '3px 8px',
                        background: '#0d69ac', color: '#fff', border: '1px solid #fff', cursor: 'pointer',
                      }}
                    >
                      Try on in 3D
                    </button>
                  )}
                  {/* the whole artwork clicks through to the item's own page —
                      the try-on button sits above this overlay */}
                  <Link
                    href={`/catalog/${item.id}`}
                    aria-label={`View ${item.name}`}
                    style={{ position: 'absolute', inset: 0, zIndex: 1 }}
                  />
                </div>
                <div style={{ padding: 8 }}>
                  <Link href={`/catalog/${item.id}`} className="rb-link" style={{ display: 'block', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.name}
                  </Link>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, margin: '3px 0 6px', fontSize: 10, color: '#5a6b7b' }}>
                    <Avatar user={item.creator} size={14} rounded={3} />
                    <Link href={`/users/${item.creator.id}`} className="rb-link" style={{ fontSize: 10 }}>
                      By {item.group ? item.group.name : item.creator.username}
                    </Link>
                  </div>
                  <div style={{ fontSize: 13, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', marginTop: 3 }}>
                    {item.buyPrice > 0 ? (
                      <>
                        {/* the little Tix coin */}
                        <span
                          aria-hidden="true"
                          style={{
                            width: 15, height: 15, borderRadius: '50%', flexShrink: 0,
                            background: 'radial-gradient(circle at 35% 30%, #ffe08a, #f0b429 55%, #8a6d1a)',
                            border: '1px solid #6d5510',
                            color: '#5d4a0a', fontSize: 7, fontWeight: 'bold',
                            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                            fontFamily: 'Verdana, sans-serif',
                          }}
                        >
                          T$
                        </span>
                        <span
                          style={{
                            fontFamily: 'monospace', fontWeight: 'bold',
                            color: item.isLimited ? '#8a6d1a' : '#1c4e7c',
                          }}
                        >
                          {item.buyPrice.toLocaleString('en-US')}
                        </span>
                        {item.isSuperLimited && <span style={{ fontSize: 9, color: '#9b51e0', fontWeight: 'bold' }}> (2x on buy)</span>}
                        {item.isLimited && item.sold > 0 && (
                          <span
                            title="The original price — it rises as copies sell"
                            style={{ fontSize: 9, color: '#9aa7b4', fontFamily: 'monospace' }}
                          >
                            <span style={{ textDecoration: 'line-through' }}>was {item.price.toLocaleString('en-US')}</span>
                          </span>
                        )}
                      </>
                    ) : (
                      <span style={{ color: '#2c6e31', fontWeight: 'bold', fontSize: 10 }}>FREE</span>
                    )}
                  </div>
                  {/* buyers + stock — scarcity is visible at a glance */}
                  {(item.isLimited || item.owners > 0) && (
                    <div style={{ fontSize: 9, color: '#5a6b7b', marginBottom: 4 }}>
                      {item.owners.toLocaleString('en-US')} owned
                      {item.isLimited && item.stock != null && ` · ${item.sold.toLocaleString('en-US')}/${item.stock} sold`}
                    </div>
                  )}
                  {item.tags && (
                    <div style={{ fontSize: 9, color: '#0d69ac', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 4 }} title={item.tags}>
                      {item.tags.split(',').map(t => t.trim()).filter(Boolean).map(t => '#' + t).join(' ')}
                    </div>
                  )}
                  <div style={{ fontSize: 9, fontFamily: 'monospace', color: '#9aa7b4', marginBottom: 6 }}>{item.assetId}</div>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {owned ? (
                      <>
                        <Link href={`/catalog/${item.id}`} className="rb-btn" style={{ fontSize: 10, textDecoration: 'none', padding: '3px 8px' }}>View</Link>
                        <Link href="/avatar" className="rb-btn" style={{ fontSize: 10, textDecoration: 'none', padding: '3px 8px' }}>Wear</Link>
                        <span style={{ fontSize: 10, color: '#3e8e41', alignSelf: 'center' }}>In inventory</span>
                      </>
                    ) : (
                      <button
                        className={item.buyPrice > 0 ? 'rb-btn rb-btn-green' : 'rb-btn'}
                        style={{ fontSize: 10, padding: '3px 8px' }}
                        disabled={item.isLimited && item.remaining === 0}
                        title={item.isLimited && item.remaining === 0 ? 'Every copy of this limited is gone forever' : undefined}
                        onClick={() => getItem(item)}
                      >
                        {item.isLimited && item.remaining === 0
                          ? 'Sold out'
                          : item.buyPrice > 0
                            ? `Buy T$ ${item.buyPrice.toLocaleString('en-US')}`
                            : 'Get'}
                      </button>
                    )}
                    {canManage(item) && (
                      <button className="rb-btn" style={{ fontSize: 10, padding: '3px 8px' }} onClick={() => setEditing(item)}>
                        Edit
                      </button>
                    )}
                    {canDelete(item) && (
                      <button className="rb-btn rb-btn-red" style={{ fontSize: 10, padding: '3px 8px' }} onClick={() => removeItem(item)}>
                        Delete
                      </button>
                    )}
                    <a
                      href={item.modelFileId
                        ? `/api/files/${item.modelFileId}?dl=1&name=${encodeURIComponent(item.name.replace(/[^\w\d_.-]/g, '_'))}.glb`
                        : `/api/files/${item.imageFileId}?dl=1&name=${encodeURIComponent(item.name.replace(/[^\w\d_.-]/g, '_'))}.png`
                      }
                      download={item.modelFileId
                        ? `${item.name.replace(/[^\w\d_.-]/g, '_')}.glb`
                        : `${item.name.replace(/[^\w\d_.-]/g, '_')}.png`
                      }
                      className="rb-btn"
                      style={{ fontSize: 10, padding: '3px 8px', textDecoration: 'none' }}
                      title={item.modelFileId ? 'Download 3D UGC model (.glb) to your drive' : 'Download UGC image to your drive'}
                    >
                      Download
                    </a>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* 3D try-on — the same scene every game renders through the SDK */}
      {tryOn && <TryOnModal item={tryOn} onClose={() => setTryOn(null)} />}

      {/* owner edit — change name / description / price on your own items */}
      {editing && (
        <EditItemModal
          item={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            load()
          }}
        />
      )}
    </div>
  )
}

/* ---------------- 3D try-on modal ---------------- */

function itemLook(item: CatalogItem): AvatarLook3D {
  // the default blockhead wearing just this item — "try it on" like Roblox
  const base = buildPreviewParts(DEFAULT_AVATAR, (id) => resolveDefaultAsset(id))
  const look: AvatarLook3D = {
    skin: base.skin,
    shirtColor: base.shirtColor,
    shirtImage: base.shirtImage || null,
    pantsColor: base.pantsColor,
    pantsImage: base.pantsImage || null,
    faceUrl: base.faceUrl,
    tshirtUrls: [],
    models: [],
  }
  const fileUrl = (id: string) => `/api/files/${id}`
  if (item.type === 'tshirt') look.tshirtUrls = [fileUrl(item.imageFileId)]
  else if (item.type === 'shirt') look.shirtImage = fileUrl(item.imageFileId)
  else if (item.type === 'pants') look.pantsImage = fileUrl(item.imageFileId)
  else if (item.type === 'face') look.faceUrl = fileUrl(item.imageFileId)
  else if (item.type === 'bundle' && item.modelFileId) look.bundle = { url: fileUrl(item.modelFileId) }
  else if (item.modelFileId)
    look.models = [{
      url: fileUrl(item.modelFileId),
      imageUrl: fileUrl(item.imageFileId),
      placement: item.placement,
      textureUrl: item.textureFileId ? fileUrl(item.textureFileId) : undefined,
      color: item.baseColor || undefined,
      animClips: item.type === 'emote' || item.hasRig ? item.animClips?.clips : undefined,
    }]
  else look.models = [{ url: '', imageUrl: fileUrl(item.imageFileId), placement: null }] // legacy image-only accessory
  return look
}

function TryOnModal({ item, onClose }: { item: CatalogItem; onClose: () => void }) {
  const look = useMemo(() => itemLook(item), [item])
  // emotes / anim packs: pick which clip plays on the body
  const clips = item.animClips?.clips || []
  const isAnimPack = item.type === 'anim'
  const [clip, setClip] = useState(clips[0] || '')
  const slotOrder = isAnimPack && item.animClips?.map
    ? ANIM_SLOTS.map((s) => item.animClips!.map![s]).filter(Boolean) as string[]
    : []
  const anim = clips.length > 0 && item.modelFileId
    ? { url: `/api/files/${item.modelFileId}`, clips: isAnimPack ? (slotOrder.length ? slotOrder : clips) : [clip], single: !isAnimPack }
    : null
  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 90, background: 'rgba(20,32,44,0.72)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14,
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`Try on ${item.name} in 3D`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="rb-box" style={{ width: 'min(640px, 100%)', background: '#fff' }}>
        <div className="rb-panel-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>Trying on: {item.name}</span>
          <button className="rb-btn" style={{ fontSize: 10, padding: '2px 8px' }} onClick={onClose}>X</button>
        </div>
        <div style={{ padding: 12 }}>
          <Player3DView look={look} height={380} anim={anim} selfAnim={item.type === 'emote'} />
          {clips.length > 1 && !isAnimPack && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
              <span style={{ fontSize: 11, color: '#1c4e7c' }}>Clip:</span>
              <select className="rb-input" value={clip} onChange={(e) => setClip(e.target.value)} style={{ fontSize: 11, flex: 1 }} aria-label="Animation clip">
                {clips.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          )}
          {isAnimPack && slotOrder.length > 0 && (
            <div style={{ fontSize: 10, color: '#5a6b7b', marginTop: 10 }}>
              Playing the mapped moves in sequence: {slotOrder.join(' → ')} — the pack takes over the classic moves in realtime.
            </div>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginTop: 10 }}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ fontSize: 12, color: '#1c2733' }}>{item.description || 'No description.'}</div>
              <div style={{ fontSize: 10, fontFamily: 'monospace', color: '#7b8896', marginTop: 2 }}>
                {item.assetId} · drag to spin the camera
              </div>
            </div>
            {item.modelFileId && (
              <a
                href={`/api/files/${item.modelFileId}?dl=1&name=${encodeURIComponent(item.name.replace(/[^\w\d_.-]/g, '_'))}.glb`}
                download={`${item.name.replace(/[^\w\d_.-]/g, '_')}.glb`}
                className="rb-btn"
                style={{ fontSize: 11, padding: '3px 10px', textDecoration: 'none' }}
                title="Download 3D UGC model (.glb) to your drive"
              >
                Download Model (GLB / RBXM)
              </a>
            )}
            {item.textureFileId && (
              <a
                href={`/api/files/${item.textureFileId}?dl=1&name=${encodeURIComponent(item.name.replace(/[^\w\d_.-]/g, '_'))}_texture.png`}
                download={`${item.name.replace(/[^\w\d_.-]/g, '_')}_texture.png`}
                className="rb-btn"
                style={{ fontSize: 11, padding: '3px 10px', textDecoration: 'none' }}
                title="Download texture (.png) to your drive"
              >
                Download Texture
              </a>
            )}
            <Link href="/avatar" className="rb-btn rb-btn-green" style={{ fontSize: 11, textDecoration: 'none' }}>
              Wear it in the Avatar Editor
            </Link>
          </div>
          <div style={{ fontSize: 10, color: '#8ba0b3', marginTop: 8 }}>
            {item.type === 'bundle'
              ? 'This bundle replaces the body parts its creator modeled — the classic blocky body steps aside.'
              : item.type === 'emote'
                ? 'This plays the creator\u2019s uploaded model doing the animation — exactly what players see when they do the emote in-game.'
                : item.type === 'anim'
                  ? 'Clips retarget onto the body by part name — animate against the R6 template and it plays right on your character.'
                  : 'This is the exact spot its creator left it in — RetroBlox never moves UGC on its own.'}
          </div>
        </div>
      </div>
    </div>
  )
}

/* ---------------- owner edit modal ---------------- */

function EditItemModal({
  item,
  onClose,
  onSaved,
}: {
  item: CatalogItem
  onClose: () => void
  onSaved: () => void
}) {
  const { user, setToast } = useRetro()
  const isAdmin = user?.role === 'admin'
  const [name, setName] = useState(item.name)
  const [description, setDescription] = useState(item.description || '')
  const [tags, setTags] = useState(item.tags || '')
  const [priceMode, setPriceMode] = useState<'free' | 'paid'>(item.price > 0 ? 'paid' : 'free')
  const [price, setPrice] = useState(item.price > 0 ? String(item.price) : '')
  const [limited, setLimited] = useState(item.isLimited)
  const [superLimited, setSuperLimited] = useState(item.isSuperLimited || false)
  // limited economy: the print run + the displayed-buyers boost (admin only)
  const [stock, setStock] = useState(item.stock != null ? String(item.stock) : '')
  const [ownersBoost, setOwnersBoost] = useState(item.ownersBoost ? String(item.ownersBoost) : '0')
  const [newImage, setNewImage] = useState<File | null>(null)
  const [newImagePreview, setNewImagePreview] = useState<string | null>(null)
  // 3D items: placement editor, texture or tint
  const [editorOpen, setEditorOpen] = useState(false)
  const [modelBlob, setModelBlob] = useState<Blob | null>(null)
  const [loadingModel, setLoadingModel] = useState(false)
  const [curPlacement, setCurPlacement] = useState<Placement | null>(item.placement || null)
  const [newTexture, setNewTexture] = useState<File | null>(null)
  const [newTexturePreview, setNewTexturePreview] = useState<string | null>(null)
  const [clearTexture, setClearTexture] = useState(false)
  const [tintOn, setTintOn] = useState(!!item.baseColor)
  const [tint, setTint] = useState(item.baseColor || '#b8663a')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const imageRef = useRef<HTMLInputElement>(null)
  const textureRef = useRef<HTMLInputElement>(null)
  const priceNum = Math.floor(Number(price) || 0)

  async function openPlacementEditor() {
    if (!item.modelFileId) return
    setLoadingModel(true)
    setError('')
    try {
      const res = await fetch(`/api/files/${item.modelFileId}`)
      if (!res.ok) throw new Error('Could not download 3D model')
      const b = await res.blob()
      setModelBlob(b)
      setEditorOpen(true)
    } catch {
      setError('Failed to load 3D model for editing.')
    } finally {
      setLoadingModel(false)
    }
  }

  function onPlaced(result: { placement: Placement; thumb: Blob }) {
    setCurPlacement(result.placement)
    setNewImage(new File([result.thumb], 'thumbnail.png', { type: 'image/png' }))
    setNewImagePreview(URL.createObjectURL(result.thumb))
    setEditorOpen(false)
  }

  function pickImage(f: File | null) {
    setNewImage(f)
    if (!f) {
      setNewImagePreview(null)
      return
    }
    const r = new FileReader()
    r.onload = () => setNewImagePreview(String(r.result))
    r.readAsDataURL(f)
  }

  function pickTexture(f: File | null) {
    setNewTexture(f)
    setClearTexture(false)
    if (!f) {
      setNewTexturePreview(null)
      return
    }
    const r = new FileReader()
    r.onload = () => setNewTexturePreview(String(r.result))
    r.readAsDataURL(f)
  }

  async function save() {
    setError('')
    if (name.trim().length < 3) {
      setError('Give it a name (3+ characters).')
      return
    }
    const finalPrice = priceMode === 'paid' ? priceNum : 0
    if (priceMode === 'paid' && finalPrice < 1) {
      setError('Paid items need a price of at least T$ 1 (or mark it Free).')
      return
    }
    if (limited && finalPrice < 1) {
      setError('Limited items need a price of at least T$ 1.')
      return
    }
    setBusy(true)
    try {
      const fd = new FormData()
      fd.append('name', name.trim())
      fd.append('description', description.trim())
      fd.append('tags', tags.trim())
      fd.append('tags', tags.trim())
      fd.append('price', String(finalPrice))
      fd.append('limited', limited ? '1' : '0')
      fd.append('superLimited', superLimited ? '1' : '0')
      if (limited) fd.append('stock', stock.trim())
      if (isAdmin) fd.append('ownersBoost', ownersBoost.trim() === '' ? '0' : ownersBoost.trim())
      if (curPlacement) fd.append('placement', JSON.stringify(curPlacement))
      if (newImage) await attachUpload(fd, 'image', newImage, newImage.name || 'image.png', newImage.type || 'image/png')
      if (item.modelFileId) {
        // texture / tint — only sent for 3D items; the API ignores them otherwise
        if (newTexture) await attachUpload(fd, 'texture', newTexture, newTexture.name || 'texture.png', newTexture.type || 'image/png')
        if (clearTexture) fd.append('clearTexture', '1')
        if (tintOn) fd.append('color', tint)
        else if (item.baseColor) fd.append('clearColor', '1')
      }
      await api(`/api/catalog/${item.id}`, {
        method: 'PATCH',
        body: fd,
      })
      flash(setToast, 'Item updated!')
      onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Update failed')
      setBusy(false)
    }
  }

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 90, background: 'rgba(20,32,44,0.72)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14,
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${item.name}`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="rb-box" style={{ width: 'min(460px, 100%)', background: '#fff' }}>
        <div className="rb-panel-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>Edit: {item.name}</span>
          <button className="rb-btn" style={{ fontSize: 10, padding: '2px 8px' }} onClick={onClose}>X</button>
        </div>
        <div style={{ padding: 12 }}>
          <div style={{ fontSize: 10, fontFamily: 'monospace', color: '#7b8896', marginBottom: 10 }}>
            {item.assetId} · you own this, so you can change its listing
          </div>
          {/* thumbnail / artwork — current one shown, owner can swap it */}
          <div style={{ display: 'flex', gap: 10, marginBottom: 10, alignItems: 'flex-start' }}>
            <div
              style={{
                width: 72, height: 72, flexShrink: 0, border: '1px solid #b7c6d4', overflow: 'hidden',
                background: PREVIEW_BG,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              {item.imageFileId || newImagePreview ? (
                <img
                  src={newImagePreview || `/api/files/${item.imageFileId}`}
                  alt={item.name}
                  style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', display: 'block' }}
                />
              ) : item.modelFileId ? (
                <ItemThumb3D
                  modelUrl={`/api/files/${item.modelFileId}`}
                  placement={item.placement}
                  alt={item.name}
                  fallbackSrc={`/api/files/${item.imageFileId}`}
                  style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', display: 'block' }}
                />
              ) : (
                <img
                  src={newImagePreview || `/api/files/${item.imageFileId}`}
                  alt={item.name}
                  style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', display: 'block' }}
                />
              )}
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 11, color: '#1c4e7c', marginBottom: 3 }}>Thumbnail / artwork</div>
              <div style={{ fontSize: 10, color: '#5a6b7b', lineHeight: 1.45, marginBottom: 4 }}>
                {item.modelFileId
                  ? 'This is the catalog shot. Upload a new image, or re-frame it in the placement editor when you wear it.'
                  : 'Upload a new image if you want a different look.'}
              </div>
              <button type="button" className="rb-btn" style={{ fontSize: 10, padding: '3px 9px' }} onClick={() => imageRef.current?.click()}>
                {newImage ? 'Choose a different image' : 'Replace image'}
              </button>
              {item.modelFileId && (
                <button
                  type="button"
                  className="rb-btn rb-btn-green"
                  style={{ fontSize: 10, padding: '3px 9px', marginLeft: 6 }}
                  onClick={openPlacementEditor}
                  disabled={loadingModel}
                >
                  {loadingModel ? 'Loading 3D...' : 'Adjust 3D Placement & Frame'}
                </button>
              )}
              {newImage && (
                <button
                  type="button"
                  className="rb-link"
                  style={{ background: 'none', border: 'none', padding: 0, fontSize: 10, marginLeft: 8 }}
                  onClick={() => pickImage(null)}
                >
                  undo
                </button>
              )}
              <input
                ref={imageRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={(e) => {
                  pickImage(e.target.files?.[0] || null)
                  e.target.value = ''
                }}
              />
            </div>
          </div>
          {item.modelFileId && (
            /* texture & tint — the model's surface, editable by the owner */
            <div style={{ border: '1px solid #dbe4ec', background: '#f8fbfe', padding: '8px 10px', marginBottom: 10 }}>
              <div style={{ fontSize: 11, color: '#1c4e7c', marginBottom: 5 }}>Texture &amp; color (3D model surface)</div>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', fontSize: 11 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ color: '#5a6b7b' }}>Texture:</span>
                  <span
                    style={{
                      width: 30, height: 30, border: '1px solid #b7c6d4', display: 'inline-flex',
                      alignItems: 'center', justifyContent: 'center', background: '#fff', overflow: 'hidden', fontSize: 8, color: '#8ba0b3',
                    }}
                  >
                    {newTexturePreview ? (
                      <img src={newTexturePreview} alt="New texture" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    ) : clearTexture ? (
                      'none'
                    ) : item.textureFileId ? (
                      <img src={`/api/files/${item.textureFileId}`} alt="Current texture" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    ) : (
                      'none'
                    )}
                  </span>
                  <button type="button" className="rb-btn" style={{ fontSize: 10, padding: '3px 9px' }} onClick={() => textureRef.current?.click()}>
                    {newTexture ? '↺ Different image' : item.textureFileId ? 'Replace texture' : 'Add texture'}
                  </button>
                  {(item.textureFileId || newTexture) && !clearTexture && (
                    <button
                      type="button"
                      className="rb-link"
                      style={{ background: 'none', border: 'none', padding: 0, fontSize: 10 }}
                      onClick={() => { setNewTexture(null); setNewTexturePreview(null); setClearTexture(true) }}
                    >
                      remove
                    </button>
                  )}
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                  <input type="checkbox" checked={tintOn} onChange={(e) => setTintOn(e.target.checked)} />
                  Tint color
                  <input
                    type="color"
                    value={tint}
                    onChange={(e) => setTint(e.target.value)}
                    disabled={!tintOn}
                    style={{ width: 30, height: 22, padding: 0, border: '1px solid #b7c6d4', background: '#fff' }}
                    aria-label="Model tint color"
                  />
                </label>
              </div>
              <div style={{ marginTop: 8 }}>
                <div style={{ fontSize: 10, color: '#7b8896', marginBottom: 4 }}>Classic colors:</div>
                <BrickSwatches
                  value={tintOn ? tint : undefined}
                  onPick={(hex) => { setTint(hex); setTintOn(true) }}
                />
              </div>
              <div style={{ fontSize: 10, color: '#8ba0b3', marginTop: 4 }}>
                A texture wraps every surface that has no texture of its own. The tint only paints the parts that arrived plain white —
                the model&rsquo;s own Blender colors always show.
              </div>
              <input
                ref={textureRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={(e) => {
                  pickTexture(e.target.files?.[0] || null)
                  e.target.value = ''
                }}
              />
            </div>
          )}
          <label style={{ display: 'block', fontSize: 11, color: '#1c4e7c', marginBottom: 8 }}>
            Name
            <input className="rb-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} style={{ width: '100%', fontSize: 11, marginTop: 2 }} />
          </label>
          <label style={{ display: 'block', fontSize: 11, color: '#1c4e7c', marginBottom: 8 }}>
            Description
            <textarea className="rb-input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={600} rows={2} style={{ width: '100%', fontSize: 11, marginTop: 2, resize: 'vertical' }} />
          </label>
          <label style={{ display: 'block', fontSize: 11, color: '#1c4e7c', marginBottom: 8 }}>
            Tags <span style={{ color: '#8ba0b3' }}>(comma-separated, e.g. hat, dominus, cool)</span>
            <input className="rb-input" value={tags} onChange={(e) => setTags(e.target.value)} maxLength={300} style={{ width: '100%', fontSize: 11, marginTop: 2 }} placeholder="traffic, cone, hat, orange" />
          </label>
          <div style={{ border: '1px solid #dbe4ec', background: '#f8fbfe', padding: '8px 10px', marginBottom: 10 }}>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', fontSize: 11 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                <input type="radio" name={`pm-${item.id}`} checked={priceMode === 'free'} onChange={() => setPriceMode('free')} />
                Free
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                <input type="radio" name={`pm-${item.id}`} checked={priceMode === 'paid'} onChange={() => setPriceMode('paid')} />
                Paid:
                <span style={{ color: '#5d4a0a', fontFamily: 'monospace' }}>T$</span>
                <input
                  className="rb-input"
                  type="number"
                  min={1}
                  max={1000000}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  disabled={priceMode !== 'paid' || (limited && item.isLimited && !isAdmin)}
                  style={{ width: 90, fontSize: 11 }}
                  aria-label="Price in Tix"
                />
              </label>
              <label
                style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', color: limited ? '#8a6d1a' : '#1c4e7c' }}
                title="Limited — a collectible badge for rare items"
              >
                <input type="checkbox" checked={limited} onChange={(e) => setLimited(e.target.checked)} />
                Limited
              </label>
              {isAdmin && (
                <label
                  style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', color: superLimited ? '#e65100' : '#1c4e7c' }}
                  title="Super Limited — price doubles (2x) with every single sale!"
                >
                  <input
                    type="checkbox"
                    checked={superLimited}
                    onChange={(e) => {
                      const c = e.target.checked
                      setSuperLimited(c)
                      if (c) setLimited(true)
                    }}
                  />
                  Super Limited (2x price on buy)
                </label>
              )}
            </div>
            <div style={{ fontSize: 10, color: '#8ba0b3', marginTop: 4 }}>
              {limited && item.isLimited && !isAdmin
                ? 'Limited prices are locked — the price rises automatically as copies sell.'
                : limited
                  ? 'Limiteds are collectibles — buyers pay exactly this price.'
                  : priceMode === 'paid'
                    ? 'Buyers pay this price in Tix from their wallet.'
                    : 'Anyone can grab it for free.'}
            </div>
            {limited && (
              <div style={{ marginTop: 8, fontSize: 11, color: '#1c4e7c', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span>Stock (total copies ever):</span>
                <input
                  className="rb-input"
                  type="number"
                  min={1}
                  value={stock}
                  onChange={(e) => setStock(e.target.value)}
                  placeholder="unlimited"
                  style={{ width: 90, fontSize: 11 }}
                  aria-label="Limited stock"
                />
                <span style={{ fontSize: 10, color: '#8ba0b3' }}>
                  {stock.trim() === ''
                    ? 'empty = unlimited copies'
                    : item.sold >= Math.max(1, Math.floor(Number(stock) || 1))
                      ? `SOLD OUT — all ${stock} copies are gone`
                      : `${Math.max(0, Math.floor(Number(stock) || 0) - item.sold)} left after ${item.sold} sold`}
                </span>
              </div>
            )}
          </div>
          {error && <div style={{ fontSize: 11, color: '#a81a13', marginBottom: 6 }}>{error}</div>}
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="rb-btn rb-btn-green" style={{ fontSize: 11, flex: 1 }} disabled={busy} onClick={save}>
              {busy ? 'Saving...' : 'Save changes'}
            </button>
            <button className="rb-btn" style={{ fontSize: 11 }} onClick={onClose} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      </div>
      {editorOpen && modelBlob && (
        <PlacementEditor
          glb={modelBlob}
          textureUrl={newTexturePreview || (item.textureFileId ? `/api/files/${item.textureFileId}` : undefined)}
          color={tintOn ? tint : undefined}
          initialPlacement={curPlacement}
          onCancel={() => setEditorOpen(false)}
          onSave={onPlaced}
        />
      )}
    </div>
  )
}

/* ---------------- publish form ---------------- */

function PublishForm({ onDone, groups }: { onDone: () => void; groups: GroupOpt[] }) {
  const { user, setToast } = useRetro()
  const isAdmin = user?.role === 'admin'
  const [name, setName] = useState('')
  const [type, setType] = useState('hat')
  const [description, setDescription] = useState('')
  const [tags, setTags] = useState('')
  const [groupId, setGroupId] = useState('')
  const [image, setImage] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [converting, setConverting] = useState(false)
  // progress line for big (chunked) uploads — shown on the publish button
  const [uploadNote, setUploadNote] = useState('')
  // pricing: free or paid in Tix;  Limited is a collectible badge — the price is the price
  const [priceMode, setPriceMode] = useState<'free' | 'paid'>('free')
  const [price, setPrice] = useState('')
  const [limited, setLimited] = useState(false)
  const [superLimited, setSuperLimited] = useState(false)
  // limited stock: how many copies will ever exist (empty = unlimited)
  const [stockInput, setStockInput] = useState('')
  // 3D flow state: the converted GLB, the creator's placement, the thumbnail
  const [modelBlob, setModelBlob] = useState<Blob | null>(null)
  const [placement, setPlacement] = useState<Placement | null>(null)
  const [thumbUrl, setThumbUrl] = useState<string | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  // set when the uploaded model arrived with no material colors — the classic
  // "my UGC is plain white in game" Blender export trap, caught at upload
  const [modelNotice, setModelNotice] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  // creator surface: a texture image wrapped around the model, or a flat tint
  const [texture, setTexture] = useState<File | null>(null)
  const [textureUrl, setTextureUrl] = useState<string | null>(null)
  const [colorOn, setColorOn] = useState(false)
  const [itemColor, setItemColor] = useState('#4da6ff')
  const textureRef = useRef<HTMLInputElement>(null)
  const textureUrlRef = useRef<string | null>(null)
  const is3D = is3DType(type)
  const rigged = isRiggedType(type)
  const priceNum = Math.floor(Number(price) || 0)
  // ---- rigged pipeline (emote / bundle / anim) ----
  const [clipNames, setClipNames] = useState<string[]>([])
  const [clipMap, setClipMap] = useState<Partial<Record<AnimSlot, string>>>({})
  const [previewClip, setPreviewClip] = useState('')
  const [detectedParts, setDetectedParts] = useState<string[]>([])
  // "animate a bundle / normal avatar / with ugc" — the preview context
  const [targetKind, setTargetKind] = useState<'avatar' | 'bundle' | 'ugc'>('avatar')
  const [targetAssetId, setTargetAssetId] = useState('')
  const [marketRigs, setMarketRigs] = useState<CatalogItem[]>([])
  const [marketUgc, setMarketUgc] = useState<CatalogItem[]>([])
  // ---- emote studio: preview body + the icon timeline ----
  // 'self' = the UPLOADED MODEL plays its own clip (WYSIWYG — byte-for-byte
  // what the Godot game does with a custom emote: spawn the GLB, play its
  // own AnimationPlayer, hide the body). 'target' / 'noob' = retarget
  // previews for clips animated against the official R6 template.
  const [previewBody, setPreviewBody] = useState<'self' | 'target' | 'noob'>('self')
  const [scrub, setScrub] = useState<number | null>(null) // null = the clip plays
  const [clipDur, setClipDur] = useState(0)
  const [iconPose, setIconPose] = useState<{ clip: string; t: number } | null>(null)
  const [iconThumb, setIconThumb] = useState<Blob | null>(null)
  const handleClipTime = useCallback((d: number) => setClipDur(d), [])

  /* live painted preview — the picked GLB as a local object URL so the
     picker box shows the model WITH its texture / flat color the moment
     you choose one, before you ever publish */
  const previewModelUrl = useMemo(
    () => (modelBlob ? URL.createObjectURL(modelBlob) : null),
    [modelBlob]
  )

  /* the preview context: classic avatar, a marketplace bundle, or wearing a
     marketplace UGC piece — "animate a bundle or normal avatar or with ugc" */
  const previewLook = useMemo<AvatarLook3D>(() => {
    const base = buildPreviewParts(DEFAULT_AVATAR, (id) => resolveDefaultAsset(id))
    const look: AvatarLook3D = {
      skin: base.skin,
      shirtColor: base.shirtColor,
      shirtImage: base.shirtImage || null,
      pantsColor: base.pantsColor,
      pantsImage: base.pantsImage || null,
      faceUrl: base.faceUrl,
      tshirtUrls: [],
      models: [],
    }
    if (previewBody !== 'target') {
      // the GREY NOOB emote guy — the plain all-grey classic body, nothing worn
      // (the WYSIWYG 'self' mode hides the body anyway and plays the model)
      look.skin = '#9aa0a6'
      look.shirtColor = '#8f959c'
      look.shirtImage = null
      look.pantsColor = '#868c93'
      look.pantsImage = null
      look.faceUrl = null
      look.tshirtUrls = []
      look.models = []
      look.bundle = null
      return look
    }
    if (targetKind === 'bundle' && targetAssetId) {
      const b = marketRigs.find((r) => r.assetId === targetAssetId)
      if (b?.modelFileId) look.bundle = { url: `/api/files/${b.modelFileId}` }
    } else if (targetKind === 'ugc' && targetAssetId) {
      const u = marketUgc.find((r) => r.assetId === targetAssetId)
      if (u?.modelFileId) {
        look.models = [{
          url: `/api/files/${u.modelFileId}`,
          imageUrl: `/api/files/${u.imageFileId}`,
          placement: u.placement,
          textureUrl: u.textureFileId ? `/api/files/${u.textureFileId}` : undefined,
          color: u.baseColor || undefined,
          animClips: u.animClips?.clips,
        }]
      }
    }
    return look
  }, [targetKind, targetAssetId, marketRigs, marketUgc, previewBody])

  /* the realtime cycle order for an anim pack: mapped slots first (the moves
     that take over the classic ones), any remaining clips after. Two slots
     mapped to the SAME clip must not queue it twice — the cycle would play
     the same move back to back. */
  const animCycleClips = useMemo(() => {
    const mapped = [...new Set(ANIM_SLOTS.map((s) => clipMap[s]).filter(Boolean) as string[])]
    const rest = clipNames.filter((c) => !mapped.includes(c))
    return [...mapped, ...rest].slice(0, 6)
  }, [clipMap, clipNames])

  /* the clip the timeline drives: the picked NLA track for an emote, the
     Idle move (or first clip) for an animation pack */
  const timelineClip = type === 'anim'
    ? (clipMap.idle || animCycleClips[0] || '')
    : (previewClip || clipNames[0] || '')

  /* lock the CURRENT timeline moment as the emote icon: the grey noob is
     photographed mid-clip and that shot rides to the marketplace AND the
     in-game emote wheel */
  async function setIconFromMarker() {
    if (!previewModelUrl) return
    const t = scrub ?? 0
    try {
      // the icon is captured on the body being previewed: 'self' photographs
      // the creator's OWN model at the marker (what the game shows), the
      // retarget previews photograph the classic grey noob
      const blob = previewBody === 'self'
        ? await captureRiggedThumb(previewModelUrl, timelineClip || undefined, 512, t)
        : await captureNoobThumb(previewModelUrl, timelineClip || undefined, t)
      setIconThumb(blob)
      setIconPose({ clip: timelineClip, t })
      setThumbUrl((old) => {
        if (old) URL.revokeObjectURL(old)
        return URL.createObjectURL(blob)
      })
    } catch { /* keep the previous thumbnail */ }
  }
  useEffect(() => {
    return () => {
      if (previewModelUrl) URL.revokeObjectURL(previewModelUrl)
    }
  }, [previewModelUrl])

  /* ---- rigged GLB intake: enumerate the Blender clips + detect body parts,
     then auto-capture the catalog thumbnail from a mid-clip pose. This is
     the door for "upload a rig with anims and preview the anim". */
  async function ingestRiggedGlb(glb: Blob, original: File | Blob) {
    const url = URL.createObjectURL(glb)
    try {
      const loader = new GLTFLoader()
      const gltf = await loader.loadAsync(url)
      // empty clips (Blender can emit an animation with zero channels) would
      // sit in the NLA dropdown as a dead pick — drop them up front. So do
      // OBJECT-LEVEL clips (the "Head|Run" / "Left Arm|Run" leftovers an
      // imported FBX keeps inside Blender): they animate mesh nodes, never
      // bones, and only clutter the track picker with dead names. A rig with
      // no bones at all (blocky mesh characters) keeps every clip — the
      // self-model fallback plays those on the uploaded model itself.
      const withTracks = (gltf.animations || []).filter((c: { tracks?: unknown[] }) => (c.tracks || []).length > 0)
      const boneClips = withTracks.filter((c) => clipHasBoneTracks(c as never, gltf.scene))
      const usable = boneClips.length > 0 ? boneClips : withTracks
      // NEVER drop an unnamed clip on top of that — Blender's "Scene" mode
      // (and some FBX takes) export clips with an EMPTY name, and a plain
      // .filter(Boolean) throws them away so the NLA dropdown shows nothing
      // even though the file DID carry the animation. Unnamed clips become
      // "Clip 1", "Clip 2", ... and play exactly the same.
      const names = usable.map((c: { name?: string }, i: number) => (c.name && c.name.trim() ? c.name.trim() : `Clip ${i + 1}`))
      // a GLB can export the SAME action twice under one name (two Blender
      // NLA strips of one action) — that used to list "two of the same
      // actions" in every dropdown and play the move with doubled weight.
      // Keep the first entry only.
      const uniqNames = [...new Set(names)]
      setClipNames(uniqNames)
      setPreviewClip(uniqNames[0] || '')
      if (names.length === 0) {
        // the file plays nothing — tell the creator WHICH export step went
        // wrong instead of leaving an empty dropdown. The raw-JSON peek
        // distinguishes "no animation exported at all" from "animation is
        // in the file but the loader could not bind it".
        const info = await inspectGlbAnimations(original)
        if (info.rawCount === 0) {
          setModelNotice(
            'No animations were found inside this file, so there is nothing to preview. Blender recipe: 1) click your ARMATURE (not just the mesh), 2) in the Dope Sheet press Push Down on your action (or leave it active), 3) File > Export > glTF 2.0, 4) tick ANIMATION with mode "Actions" (FBX instead: tick Bake Animation), 5) upload the fresh file here.'
          )
        } else {
          setModelNotice(
            `Your file DOES hold ${info.rawCount} animation clip${info.rawCount === 1 ? '' : 's'} (${info.rawNames.join(', ')}) but the browser could not bind any of them to bones — usually the keys sit on objects that did not export. Re-export with the ARMATURE selected, Animation mode "Actions", and try again.`
          )
        }
      } else {
        setModelNotice('')
      }
      // a fresh model resets the studio: no marker, no icon, timeline at play
      setScrub(null)
      setIconPose(null)
      setIconThumb(null)
      setClipDur(0)
      // keep any existing mapping whose clip still exists (re-picking a model)
      setClipMap((old) => {
        const next: Partial<Record<AnimSlot, string>> = {}
        for (const slot of ANIM_SLOTS) {
          const v = old[slot]
          if (v && names.includes(v)) next[slot] = v
        }
        return next
      })
      // bundle parts are detected from the mesh names (matchPart aliases)
      const aliaseNames: Record<string, string[]> = {
        head: ['head'], torso: ['torso'],
        armL: ['left arm', 'leftarm', 'arm_l', 'l arm'], armR: ['right arm', 'rightarm', 'arm_r', 'r arm'],
        legL: ['left leg', 'leftleg', 'leg_l', 'l leg'], legR: ['right leg', 'rightleg', 'leg_r', 'r leg'],
      }
      const norm = (s: string) => s.toLowerCase().replace(/[\s._]+/g, ' ').trim()
      const parts = new Set<string>()
      gltf.scene.traverse((o: { name?: string; isMesh?: boolean }) => {
        if (!(o as unknown as { isMesh?: boolean }).isMesh) return
        const n = norm(o.name || '')
        for (const [key, aliases] of Object.entries(aliaseNames)) {
          if (aliases.some((a) => n === a || n.startsWith(a + ' ') || n.startsWith(a + '_'))) parts.add(key)
        }
      })
      setDetectedParts([...parts])
      // auto-capture the catalog shot from a nice mid-clip pose
      try {
        const thumb = await captureRiggedThumb(url, names[0] || undefined)
        setThumbUrl((old) => {
          if (old) URL.revokeObjectURL(old)
          return URL.createObjectURL(thumb)
        })
      } catch { /* the publish still works — the creator can edit the thumb later */ }
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  /* ---- file opening that works EVERYWHERE ----------------------------
   * The old picker was a <div onClick> opening a display:none input —
   * brittle in exactly the ways that make people say "the + button can't
   * be clicked". Now: the picker is a real <button>, the input is
   * visually-hidden (NOT display:none, so every browser opens a chooser
   * for it), showPicker() is tried first where supported, and a big green
   * Choose button gives a second, unmistakable path. */
  function openFile(input: HTMLInputElement | null) {
    if (!input) return
    const withPicker = input as HTMLInputElement & { showPicker?: () => void }
    if (typeof withPicker.showPicker === 'function') {
      try {
        withPicker.showPicker()
        return
      } catch {
        /* Safari/older engines refuse showPicker outside a gesture — click() below */
      }
    }
    input.click()
  }

  function applyTexture(f: File) {
    if (f.size > 8 * 1024 * 1024) { setError('Texture too large (max 8MB).'); return }
    if (f.type && !f.type.startsWith('image/')) { setError('Textures must be images (PNG / JPG).'); return }
    setError('')
    setTexture(f)
    if (textureUrlRef.current) URL.revokeObjectURL(textureUrlRef.current)
    const u = URL.createObjectURL(f)
    textureUrlRef.current = u
    setTextureUrl(u)
  }

  function removeTexture() {
    setTexture(null)
    if (textureUrlRef.current) {
      URL.revokeObjectURL(textureUrlRef.current)
      textureUrlRef.current = null
    }
    setTextureUrl(null)
    if (textureRef.current) textureRef.current.value = ''
  }

  /** one validation + routing path for EVERY way a file can arrive:
   *  picker click, Choose button, drop on the box, drop ANYWHERE on the page */
  function acceptDroppedFile(f: File) {
    if (is3DType(type) || rigged) {
      // dropped an image on a 3D publish — that's a texture, not a mistake
      if (is3DType(type) && (/\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name) || f.type.startsWith('image/'))) {
        applyTexture(f)
        return
      }
      if (!/\.(fbx|glb|gltf|obj|rbxm|rbxmx)$/i.test(f.name)) {
        setError(`${TYPE_SINGULAR[type] || type} takes a 3D model (FBX / GLB / OBJ) — "${f.name}" is not one.${is3DType(type) ? ' Images dropped here become the model texture.' : ''}`)
        return
      }
      pick(f)
      return
    }
    if (!f.type.startsWith('image/')) {
      setError(`${TYPE_SINGULAR[type] || type} takes an image (PNG / JPG / GIF) — "${f.name}" is not one.`)
      return
    }
    pick(f)
  }

  // latest routing readable from the window-level drop listener
  const acceptRef = useRef(acceptDroppedFile)
  acceptRef.current = acceptDroppedFile

  /* dropping ANYWHERE while this form is open uploads the file — and the
   * document-level preventDefault stops the browser from navigating to the
   * file (which looks like the whole site "ate" your session — a classic
   * way people think their UGC got deleted) */
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
        e.preventDefault()
        setDragOver(true)
      }
    }
    const onDragLeave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragOver(false)
    }
    const onDrop = (e: DragEvent) => {
      e.preventDefault()
      setDragOver(false)
      const f = e.dataTransfer?.files?.[0]
      if (f) acceptRef.current(f)
    }
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [])

  // mid-publish protection: never lose a picked model / running upload to an
  // accidental tab close or refresh
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (busy || converting || modelBlob || image) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [busy, converting, modelBlob, image])

  // switching type only resets the pick when the MODE changes (rigged <-> 3D
  // <-> image) — a shirt image can't become a hat model, but a picked hat
  // model survives moving to Gear, so nobody's upload silently "disappears"
  function publishMode(t: string): 'rigged' | '3d' | 'image' {
    if (isRiggedType(t)) return 'rigged'
    if (is3DType(t)) return '3d'
    return 'image'
  }
  function switchType(t: string) {
    const was = publishMode(type)
    const will = publishMode(t)
    setType(t)
    // emotes default to the WYSIWYG self preview; animation packs replace
    // the classic moves on the real body, so they default to the retarget
    setPreviewBody(t === 'anim' ? 'target' : 'self')
    setError('')
    if (was !== will) {
      setImage(null)
      setPreview(null)
      setModelBlob(null)
      setPlacement(null)
      setThumbUrl(null)
      setClipNames([])
      setClipMap({})
      setPreviewClip('')
      setDetectedParts([])
      setModelNotice('')
      removeTexture()
      setColorOn(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  function pick(f: File | null) {
    setError('')
    if (rigged) {
      // rigged: convert to GLB KEEPING the Blender clips (or parse .rbxm/.rbxmx AnimSaves), then enumerate them
      if (!f) return
      const tooBig = modelTooBig(f)
      if (tooBig) { setError(tooBig); return }
      setConverting(true)
      const lowerName = f.name.toLowerCase()
      if (lowerName.endsWith('.rbxm') || lowerName.endsWith('.rbxmx')) {
        parseRbxAnimationPackage(f)
          .then(async (pkg) => {
            if (!pkg || pkg.animations.length === 0) {
              throw new Error('No KeyframeSequence animations were found in this .rbxm / .rbxmx file.')
            }
            const glb = await buildR6AnimationGlb(pkg)
            setModelBlob(glb)
            setEditorOpen(false)
            await ingestRiggedGlb(glb, f)
            if (pkg.animSavesCount > 1) {
              setModelNotice(`Found ${pkg.animSavesCount} animations in AnimSaves (${pkg.clipNames.join(', ')}). Choose which emote to preview and publish below.`)
            }
          })
          .catch((e) => setError(e instanceof Error ? e.message : 'Could not parse that Roblox animation file.'))
          .finally(() => setConverting(false))
        return
      }
      fileToGlb(f, { keepAnimations: true })
        .then(async (glb) => {
          setModelBlob(glb)
          setEditorOpen(false)
          await ingestRiggedGlb(glb, f)
        })
        .catch((e) => setError(
          `${e instanceof Error ? e.message : 'Could not read that model.'} `
          + `Tip: Blender users — File > Export > glTF 2.0 and pick FORMAT glTF Binary (.glb). `
          + `"glTF Separate" (.gltf + .bin) cannot be read here.`
        ))
        .finally(() => setConverting(false))
      return
    }
    if (is3DType(type)) {
      // 3D: convert to GLB in the browser, then open the placement editor.
      // The conversion also checks the materials — a model that landed with
      // no colors at all would be plain white in game, so we say so NOW.
      if (!f) return
      const lowerName = f.name.toLowerCase()
      if (lowerName.endsWith('.rbxm') || lowerName.endsWith('.rbxmx')) {
        setError('Roblox .rbxm / .rbxmx animation files must be uploaded as an Emote or Animation Pack. Switch the Item Type above to Emote or Animation Pack, then pick this file again.')
        return
      }
      const tooBig = modelTooBig(f)
      if (tooBig) { setError(tooBig); return }
      setConverting(true)
      fileToGlbWithCheck(f)
        .then(({ glb, colorWarning }) => {
          setModelBlob(glb)
          setModelNotice(colorWarning || '')
          setEditorOpen(true)
        })
        .catch((e) => setError(e instanceof Error ? e.message : 'Could not read that model.'))
        .finally(() => setConverting(false))
      return
    }
    setImage(f)
    if (f) {
      const r = new FileReader()
      r.onload = () => setPreview(String(r.result))
      r.readAsDataURL(f)
    } else setPreview(null)
  }

  function onPlaced(result: { placement: Placement; thumb: Blob }) {
    setPlacement(result.placement)
    setThumbUrl((old) => {
      if (old) URL.revokeObjectURL(old)
      return URL.createObjectURL(result.thumb)
    })
    setEditorOpen(false)
    setModelBlob((mb) => (mb ? new File([mb], 'model.glb', { type: 'model/gltf-binary' }) : mb))
    setImage((_) => null)
  }

  // marketplace rigs + UGC for the "preview on / base it on" pickers
  useEffect(() => {
    if (!rigged) return
    let alive = true
    Promise.all([
      api<{ items: CatalogItem[] }>('/api/catalog?type=emote').catch(() => ({ items: [] })),
      api<{ items: CatalogItem[] }>('/api/catalog?type=anim').catch(() => ({ items: [] })),
      api<{ items: CatalogItem[] }>('/api/catalog?type=bundle').catch(() => ({ items: [] })),
      api<{ items: CatalogItem[] }>('/api/catalog').catch(() => ({ items: [] })),
    ]).then(([emotes, anims, bundles, all]) => {
      if (!alive) return
      const rigs = [...emotes.items, ...anims.items, ...bundles.items].filter((i) => i.modelFileId)
      setMarketRigs(rigs)
      setMarketUgc(all.items.filter((i) => i.modelFileId && (is3DType(i.type) || i.type === 'bundle')))
    })
    return () => { alive = false }
  }, [rigged])

  /** base an emote/anim on a marketplace rig that already exists — its GLB is
   *  fetched and re-published as the creator's own item with fresh clips. */
  async function useMarketplaceRig(assetId: string) {
    const src = marketRigs.find((r) => r.assetId === assetId)
    if (!src?.modelFileId) return
    setError('')
    setConverting(true)
    try {
      const res = await fetch(`/api/files/${src.modelFileId}`)
      const blob = await res.blob()
      const file = new File([blob], `${src.assetId}.glb`, { type: 'model/gltf-binary' })
      setModelBlob(file)
      await ingestRiggedGlb(file, file)
      flash(setToast, `Rig from "${src.name}" loaded — map your clips and publish.`)
    } catch {
      setError('Could not load that rig — try uploading your own GLB.')
    } finally {
      setConverting(false)
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (name.trim().length < 3) { setError('Give it a name (3+ characters).'); return }
    const finalPrice = priceMode === 'paid' ? priceNum : 0
    if (priceMode === 'paid' && finalPrice < 1) { setError('Paid items need a price of at least T$ 1 (or mark it Free).'); return }
    if (limited && finalPrice < 1) { setError('Limited items need a price of at least T$ 1.'); return }
    if (rigged) {
      if (!modelBlob) { setError('Pick a rigged GLB or FBX first (exported from Blender with its rig + animations).'); return }
      if (type === 'anim' && clipNames.length === 0) { setError('Your GLB has no animation clips — an animation pack needs at least one.'); return }
      if (type === 'anim' && Object.keys(clipMap).length === 0) { setError('Map at least one move (Idle / Walk / Jump / Climb / Fall) to a clip from your GLB.'); return }
    } else if (is3D) {
      if (!modelBlob) { setError('Pick a 3D model file first (FBX, GLB or OBJ).'); return }
      if (!placement) { setError('Place the item on the player model in 3D before publishing.'); return }
      if (!thumbUrl) { setError('Missing the preview image — place the item again.'); return }
    } else if (!image) {
      setError('Pick an image for your item.'); return
    }
    setBusy(true)
    setUploadNote('')
    try {
      const fd = new FormData()
      fd.append('name', name.trim())
      fd.append('type', type)
      fd.append('description', description.trim())
      fd.append('price', String(finalPrice))
      fd.append('limited', limited ? '1' : '0')
      if (isAdmin && superLimited) fd.append('superLimited', '1')
      if (limited && stockInput.trim() !== '') fd.append('stock', stockInput.trim())
      if (groupId) fd.append('groupId', groupId)
      if (rigged && modelBlob) {
        // the rigged GLB IS the item; the catalog shot is the marker pose
        // when the creator locked one, else an automatic mid-clip moment
        await attachUpload(fd, 'model', modelBlob, 'model.glb', 'model/gltf-binary', setUploadNote)
        const capUrl = previewModelUrl || URL.createObjectURL(modelBlob)
        try {
          const thumbBlob = iconThumb
            ? iconThumb
            : await captureRiggedThumb(capUrl, type === 'anim' ? (clipMap.idle || clipNames[0]) : (previewClip || clipNames[0] || undefined))
          await attachUpload(fd, 'image', thumbBlob, 'thumbnail.png', 'image/png', setUploadNote)
        } catch {
          throw new Error('Could not capture the preview image — re-pick the model and try again.')
        }
        if (type === 'bundle') {
          if (detectedParts.length > 0) fd.append('bundleParts', JSON.stringify(detectedParts))
        } else {
          // useClip + iconTime: the NLA track the creator picked and the
          // timeline moment they locked — games play THAT clip and the
          // wheel shows THAT pose
          fd.append('animClips', JSON.stringify({
            clips: clipNames,
            ...(type === 'anim' ? { map: clipMap } : {}),
            ...(type === 'emote' && (iconPose?.clip || previewClip)
              ? { useClip: iconPose?.clip || previewClip, ...(iconPose ? { iconTime: iconPose.t } : {}) }
              : {}),
          }))
          fd.append('animTarget', JSON.stringify({ kind: targetKind, ...(targetKind !== 'avatar' && targetAssetId ? { assetId: targetAssetId } : {}) }))
        }
      } else if (is3D && modelBlob && placement && thumbUrl) {
        await attachUpload(fd, 'model', modelBlob, 'model.glb', 'model/gltf-binary', setUploadNote)
        const thumbBlob = await (await fetch(thumbUrl)).blob()
        await attachUpload(fd, 'image', thumbBlob, 'thumbnail.png', 'image/png', setUploadNote)
        fd.append('placement', placementJson(placement))
        // the creator's surface: texture first, flat color when there is none
        if (texture) await attachUpload(fd, 'texture', texture, texture.name || 'texture.png', texture.type || 'image/png', setUploadNote)
        else if (colorOn) fd.append('color', itemColor)
      } else if (image) {
        await attachUpload(fd, 'image', image, image.name || 'image.png', image.type || 'image/png', setUploadNote)
      }
      const res = await api<{ item: { assetId: string; name: string } }>('/api/catalog', { method: 'POST', body: fd })
      flash(setToast, `Published! Asset id: ${res.item.assetId}`)
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Publish failed')
      setUploadNote('')
      setBusy(false)
    }
  }

  return (
    <div className="rb-box" style={{ marginBottom: 12 }}>
      <div className="rb-panel-head"><span>Publish Avatar UGC</span></div>
      {/* full-page drop target — drop a file ANYWHERE while publishing;
          pointer-events none so the overlay itself never blocks the drop */}
      {dragOver && (
        <div
          aria-hidden
          style={{
            position: 'fixed', inset: 0, zIndex: 80, pointerEvents: 'none',
            background: 'rgba(46,158,62,0.12)', border: '3px dashed #2e9e3e',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <div className="rb-box" style={{ padding: '14px 24px', fontSize: 14, color: '#1c2733' }}>
            Drop to upload {is3D ? 'your model — images become its texture' : 'your image'}
          </div>
        </div>
      )}
      <form onSubmit={submit} style={{ padding: 12, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {/* picker / thumbnail preview — a REAL button, so the click always
            lands (the old div-onClick was the "+ button you can't click") */}
        <div style={{ width: 140, flexShrink: 0 }}>
          <button
            type="button"
            aria-label="Choose or drop a file"
            onClick={() => openFile(fileRef.current)}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            style={{
              width: 140, height: 140, border: `2px dashed ${dragOver ? '#2e9e3e' : '#8ba0b3'}`,
              background: dragOver ? '#e9f7ea' : PREVIEW_BG,
              display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
              flexDirection: 'column', gap: 4, overflow: 'hidden', textAlign: 'center',
              outline: dragOver ? '2px solid #2e9e3e' : undefined, padding: 0, fontFamily: 'inherit',
            }}
          >
            {rigged ? (
              thumbUrl ? (
                <img src={thumbUrl} alt="Your rig — auto-captured catalog shot" style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
              ) : converting ? (
                <span style={{ fontSize: 10, color: '#5a7b9a', padding: 6 }}>Reading the rig...</span>
              ) : (
                <>
                  <span style={{ fontSize: 26, color: '#5a7b9a' }}>+</span>
                  <span style={{ fontSize: 10, color: '#5a7b9a' }}>Rigged model</span>
                  <span style={{ fontSize: 8, color: '#8ba0b3', padding: '0 6px' }}>rig + animations · GLB or FBX</span>
                </>
              )
            ) : is3D ? (
              previewModelUrl ? (
                /* live render of the picked model — repaints instantly when
                   a texture or flat color is chosen (baked shot as fallback) */
                <ItemThumb3D
                  modelUrl={previewModelUrl}
                  placement={placement}
                  alt="Live preview of your item"
                  fallbackSrc={thumbUrl || undefined}
                  textureUrl={textureUrl || undefined}
                  color={textureUrl ? undefined : colorOn ? itemColor : undefined}
                  style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', background: '#fff' }}
                />
              ) : thumbUrl ? (
                <img src={thumbUrl} alt="Your item — the clean catalog shot" style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
              ) : converting ? (
                <span style={{ fontSize: 10, color: '#5a7b9a', padding: 6 }}>Reading the model...</span>
              ) : (
                <>
                  <span style={{ fontSize: 26, color: '#5a7b9a' }}>+</span>
                  <span style={{ fontSize: 10, color: '#5a7b9a' }}>3D model</span>
                  <span style={{ fontSize: 8, color: '#8ba0b3', padding: '0 6px' }}>Click or drop · FBX · GLB · OBJ</span>
                </>
              )
            ) : preview ? (
              <img src={preview} alt="Item preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <>
                <span style={{ fontSize: 26, color: '#5a7b9a' }}>+</span>
                <span style={{ fontSize: 10, color: '#5a7b9a' }}>Item image</span>
                <span style={{ fontSize: 8, color: '#8ba0b3', padding: '0 6px' }}>Click or drop</span>
              </>
            )}
          </button>
          {/* visually hidden, NOT display:none — display:none inputs refuse to
              open their chooser in some browsers; a 1px transparent input
              always works, and focus reaches it for keyboard users */}
          <input
            ref={fileRef}
            type="file"
            accept={is3D || rigged ? MODEL_ACCEPT : 'image/*'}
            style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}
            onChange={(e) => pick(e.target.files?.[0] || null)}
          />
          <button
            type="button"
            className="rb-btn rb-btn-green"
            style={{ fontSize: 11, width: '100%', marginTop: 6 }}
            onClick={() => openFile(fileRef.current)}
          >
            {is3D || rigged ? 'Choose 3D model' : 'Choose image'}
          </button>
          {is3D || rigged ? (
            <>
              <div style={{ fontSize: 9, color: '#7b8896', marginTop: 4 }}>
                {rigged ? 'Click or drop — rigged GLB, FBX, or Roblox .rbxm/.rbxmx (AnimSaves), max 24MB' : 'Click or drop — FBX / GLB / OBJ, max 24MB'}
              </div>
              {rigged && (
                <div style={{ fontSize: 9, color: '#1c4e7c', marginTop: 3, lineHeight: 1.4 }}>
                  <strong>Made in Blender?</strong> File &gt; Export &gt; glTF 2.0, format = <strong>glTF Binary (.glb)</strong> — a .blend itself cannot be read in the browser. FBX works too (Path Mode Copy + Embed Textures when you use textures).
                </div>
              )}
              {is3D && (
                <div style={{ fontSize: 9, color: '#1c4e7c', marginTop: 3, lineHeight: 1.4 }}>
                  <strong>Using materials or textures? Upload .glb.</strong> Blender: File &gt; Export &gt; glTF 2.0
                  (format = glTF Binary) — GLB always keeps every material and texture. FBX drops them unless you use
                  Path Mode Copy + Embed Textures.
                </div>
              )}
              {is3D && modelBlob && (
                <button
                  type="button"
                  className="rb-btn"
                  style={{ fontSize: 10, width: '100%', marginTop: 6 }}
                  onClick={() => setEditorOpen(true)}
                >
                  {thumbUrl ? 'Edit thumbnail' : 'Place it in 3D'}
                </button>
              )}
              {is3D && modelNotice && (
                <div
                  style={{
                    border: '1px solid #e0c98a', background: '#fff8e8', padding: '6px 8px',
                    marginTop: 6, fontSize: 9.5, color: '#7a5c0e', lineHeight: 1.5,
                  }}
                  role="alert"
                >
                  <strong style={{ fontSize: 10 }}>Note: No material colors found in this model.</strong>
                  <br />
                  {modelNotice}
                  <br />
                  <span style={{ color: '#5d4a0a' }}>
                    Blender recipe: Shading workspace → New Material → Base Color → pick grey / brown / anything →
                    File Export → glTF 2.0 (.glb). That export always keeps your colors.
                  </span>
                </div>
              )}
              {rigged && modelNotice && (
                <div
                  style={{
                    border: '1px solid #e0c98a', background: '#fff8e8', padding: '6px 8px',
                    marginTop: 6, fontSize: 9.5, color: '#7a5c0e', lineHeight: 1.5,
                  }}
                  role="alert"
                >
                  <strong style={{ fontSize: 10 }}>Note: Animation check for this upload.</strong>
                  <br />
                  {modelNotice}
                </div>
              )}
              {thumbUrl && (
                <div style={{ fontSize: 9, color: '#3e8e41', marginTop: 4, lineHeight: 1.4 }}>
                  [Saved] Thumbnail saved — just the item on a transparent background. Re-open any time to re-frame it.
                </div>
              )}
            </>
          ) : (
            <>
              <div style={{ fontSize: 9, color: '#7b8896', marginTop: 4 }}>Click or drop — PNG / JPG / GIF, max 8MB</div>
              {/* official paint template (classic Roblox style: download -> paint -> upload) */}
              <a
                className="rb-link"
                style={{ fontSize: 10, display: 'inline-block', marginTop: 4 }}
                href={`/ugc-templates/${type}-template.png`}
                download
              >
                Official {TYPE_SINGULAR[type] || type} template
              </a>
            </>
          )}
          <div style={{ fontSize: 9, color: '#8ba0b3', marginTop: 2, maxWidth: 140 }}>
            {is3D
              ? 'The catalog shot is the item alone — no player model behind it, no grid, no clutter.'
              : `${TYPE_HINTS[type] || 'Download it, paint your item, upload.'} Keep the background transparent.`}
          </div>
          {/* the item, big and alone — no avatar behind it, so the art is
              the only thing on screen (checkerboard shows transparency) */}
          {!is3D && preview && (
            <div style={{ marginTop: 8, textAlign: 'center' }}>
              <div
                style={{
                  width: 140, height: 140, border: '1px solid #b7c6d4', display: 'flex',
                  alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
                  background: PREVIEW_BG, margin: '0 auto',
                }}
              >
                <img
                  src={preview}
                  alt="Your item"
                  style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', display: 'block' }}
                />
              </div>
              <div style={{ fontSize: 9, color: '#7b8896', marginTop: 2 }}>Your item — transparent areas stay see-through</div>
            </div>
          )}
        </div>

        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            <label style={{ flex: 2, minWidth: 150, fontSize: 11, color: '#1c4e7c' }}>
              Name
              <input className="rb-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} style={{ width: '100%', fontSize: 11, marginTop: 2 }} placeholder="Golden Bloxy Hat" />
            </label>
            <label style={{ flex: 1, minWidth: 110, fontSize: 11, color: '#1c4e7c' }}>
              Type
              <select className="rb-input" value={type} onChange={(e) => switchType(e.target.value)} style={{ width: '100%', fontSize: 11, marginTop: 2 }}>
                {UGC_TYPES.map((t) => <option key={t} value={t}>{UGC_TYPE_LABELS[t]}</option>)}
              </select>
            </label>
          </div>
          <label style={{ display: 'block', fontSize: 11, color: '#1c4e7c', marginBottom: 8 }}>
            Description <span style={{ color: '#8ba0b3' }}>(optional)</span>
            <textarea className="rb-input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={600} rows={2} style={{ width: '100%', fontSize: 11, marginTop: 2, resize: 'vertical' }} placeholder="What is it? Who made it? Any story?" />
          </label>
          <label style={{ display: 'block', fontSize: 11, color: '#1c4e7c', marginBottom: 8 }}>
            Tags <span style={{ color: '#8ba0b3' }}>(comma-separated, e.g. hat, dominus, cool)</span>
            <input className="rb-input" value={tags} onChange={(e) => setTags(e.target.value)} maxLength={300} style={{ width: '100%', fontSize: 11, marginTop: 2 }} placeholder="traffic, cone, hat, orange" />
          </label>
          {rigged && (
            /* the rigged pipeline: live animation preview on the chosen body,
               clip enumeration, move mapping and the marketplace-rig reuse */
            <div style={{ border: '1px solid #dbe4ec', background: '#f8fbfe', padding: '10px 12px', marginBottom: 8, width: '100%' }}>
              <div style={{ fontSize: 11, color: '#1c4e7c', marginBottom: 6, fontWeight: 'bold' }}>
                {type === 'emote' ? 'Emote preview' : type === 'bundle' ? 'Bundle preview' : 'Animation pack — realtime moves'}
              </div>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ width: 260, flexShrink: 0 }}>
                  {previewModelUrl ? (
                    <div style={{ border: '1px solid #b7c6d4' }}>
                      <Player3DView
                        key={previewModelUrl}
                        look={previewLook}
                        height={300}
                        scrub={scrub}
                        onClipTime={handleClipTime}
                        selfAnim={previewBody === 'self'}
                        anim={previewModelUrl ? { url: previewModelUrl, clips: type === 'anim' ? animCycleClips : [previewClip || clipNames[0]], single: type !== 'anim' } : null}
                      />
                      {type !== 'bundle' && timelineClip && clipDur > 0 && (
                        /* THE ICON TIMELINE — pause on your pose, lock it: the
                           grey noob at this exact moment becomes the icon that
                           shows on the marketplace card AND in the emote wheel */
                        <div style={{ padding: '6px 8px', borderTop: '1px solid #dbe4ec', background: '#fff' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <button
                              type="button"
                              className="rb-btn"
                              style={{ fontSize: 10, padding: '1px 7px', flexShrink: 0 }}
                              onClick={() => setScrub((s) => (s == null ? (iconPose?.t ?? Math.min(0.5, clipDur / 2)) : null))}
                            >
                              {scrub == null ? 'II Pause' : '> Play'}
                            </button>
                            <input
                              type="range"
                              min={0}
                              max={Math.max(clipDur, 0.05)}
                              step={0.02}
                              value={scrub ?? 0}
                              onChange={(e) => setScrub(Number(e.target.value))}
                              style={{ flex: 1, minWidth: 0 }}
                              aria-label="Emote timeline"
                            />
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 10, fontFamily: 'monospace', color: '#5a6b7b' }}>
                              {(scrub ?? 0).toFixed(2)}s / {clipDur.toFixed(2)}s
                            </span>
                            <button
                              type="button"
                              className="rb-btn rb-btn-green"
                              style={{ fontSize: 10, padding: '1px 7px' }}
                              disabled={scrub == null}
                              title={scrub == null ? 'Pause on the pose you want first' : 'This pose becomes the emote icon'}
                              onClick={setIconFromMarker}
                            >
                              Set icon at this pose
                            </button>
                            {iconPose && (
                              <button
                                type="button"
                                className="rb-link"
                                style={{ background: 'none', border: 'none', padding: 0, fontSize: 10 }}
                                onClick={() => { setIconPose(null); setIconThumb(null) }}
                              >
                                clear
                              </button>
                            )}
                          </div>
                          <div style={{ fontSize: 9, color: '#8ba0b3', marginTop: 3, lineHeight: 1.4 }}>
                            {iconPose
                              ? `Icon locked: ${clipLabel(iconPose.clip)} @ ${iconPose.t.toFixed(2)}s — ${previewBody === 'self' ? 'YOUR model' : 'the grey noob'} at this pose rides to the marketplace + your emote wheel.`
                              : 'Move the timeline, pause on your pose, lock it as the icon.'}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div style={{ height: 300, border: '1px dashed #b7c6d4', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: '#7b8896', textAlign: 'center', padding: 12 }}>
                      Pick a rigged GLB or FBX above and your animation preview plays here.
                    </div>
                  )}
                  {clipNames.length > 0 && (
                    <div style={{ fontSize: 10, color: '#3e8e41', marginTop: 6 }}>
                      Found {clipNames.length} clip{clipNames.length === 1 ? '' : 's'} in your model
                      {detectedParts.length > 0 && type === 'bundle' && ` · replaces: ${detectedParts.join(', ')}`}
                    </div>
                  )}
                </div>
                <div style={{ flex: 1, minWidth: 220, fontSize: 11 }}>
                  {type !== 'bundle' && clipNames.length > 0 && (
                    <div style={{ marginBottom: 8 }}>
                      <div style={{ color: '#1c4e7c', marginBottom: 3 }}>
                        {type === 'anim'
                          ? 'Map each move to a clip from your model'
                          : (clipNames.length > 1 ? 'Choose emote to publish (multiple animations found)' : 'NLA track (the action that plays)')}
                      </div>
                      {type === 'anim' ? (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 5 }}>
                          {ANIM_SLOTS.map((slot) => (
                            <label key={slot} style={{ fontSize: 10, color: '#41586c' }}>
                              {ANIM_SLOT_LABELS[slot]}
                              <select
                                className="rb-input"
                                value={clipMap[slot] || ''}
                                onChange={(e) => setClipMap((m) => ({ ...m, [slot]: e.target.value || undefined }))}
                                style={{ width: '100%', fontSize: 10, marginTop: 1 }}
                                aria-label={`${ANIM_SLOT_LABELS[slot]} clip`}
                              >
                                <option value="">— classic —</option>
                                {clipNames.map((c) => <option key={c} value={c}>{clipLabel(c)}</option>)}
                              </select>
                            </label>
                          ))}
                        </div>
                      ) : (
                        <>
                          <select className="rb-input" value={previewClip} onChange={(e) => { setPreviewClip(e.target.value); setScrub(null) }} style={{ fontSize: 11, width: '100%' }} aria-label="Preview clip">
                            {clipNames.map((c) => <option key={c} value={c}>{clipLabel(c)}</option>)}
                          </select>
                          {clipNames.length > 1 && (
                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 5 }}>
                              {clipNames.map((c) => (
                                <button
                                  key={c}
                                  type="button"
                                  className={previewClip === c ? 'rb-btn rb-btn-primary' : 'rb-btn'}
                                  style={{ fontSize: 10, padding: '2px 7px' }}
                                  onClick={() => { setPreviewClip(c); setScrub(null) }}
                                >
                                  {clipLabel(c)}
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                  {type !== 'bundle' && (
                    <div style={{ marginBottom: 8 }}>
                      <div style={{ color: '#1c4e7c', marginBottom: 3 }}>Preview it on…</div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 5 }}>
                        {([['self', 'My model'], ['avatar', 'Normal avatar'], ['noob', 'Grey noob'], ['bundle', 'A bundle'], ['ugc', 'Avatar + UGC']] as const).map(([k, label]) => {
                          const active = k === 'self'
                            ? previewBody === 'self'
                            : k === 'noob'
                              ? previewBody === 'noob'
                              : targetKind === k && previewBody === 'target'
                          return (
                            <button
                              key={k}
                              type="button"
                              onClick={() => {
                                if (k === 'self') {
                                  setPreviewBody('self')
                                  setTargetKind('avatar')
                                  setTargetAssetId('')
                                } else if (k === 'noob') {
                                  setPreviewBody((b) => (b === 'noob' ? 'target' : 'noob'))
                                  if (previewBody !== 'noob') { setTargetKind('avatar'); setTargetAssetId('') }
                                } else {
                                  setPreviewBody('target')
                                  setTargetKind(k)
                                  setTargetAssetId('')
                                }
                              }}
                              aria-pressed={active}
                              style={{
                                fontSize: 10, padding: '2px 8px', cursor: 'pointer',
                                border: active ? '1px solid #0069a8' : '1px solid #b7c6d4',
                                background: active ? '#0085cf' : '#fff',
                                color: active ? '#fff' : '#1c4e7c',
                              }}
                            >
                              {label}
                            </button>
                          )
                        })}
                      </div>
                      {targetKind === 'bundle' && (
                        <select className="rb-input" value={targetAssetId} onChange={(e) => setTargetAssetId(e.target.value)} style={{ fontSize: 11, width: '100%' }} aria-label="Bundle to preview on">
                          <option value="">— pick a bundle —</option>
                          {marketRigs.filter((i) => i.type === 'bundle').map((i) => <option key={i.assetId} value={i.assetId}>{i.name} ({i.assetId})</option>)}
                        </select>
                      )}
                      {targetKind === 'ugc' && (
                        <select className="rb-input" value={targetAssetId} onChange={(e) => setTargetAssetId(e.target.value)} style={{ fontSize: 11, width: '100%' }} aria-label="UGC to wear in preview">
                          <option value="">— pick a marketplace item —</option>
                          {marketUgc.map((i) => <option key={i.assetId} value={i.assetId}>{i.name} ({UGC_TYPE_LABELS[i.type] || i.type})</option>)}
                        </select>
                      )}
                      <div style={{ fontSize: 9, color: '#8ba0b3', marginTop: 3 }}>
                        {previewBody === 'self' && 'YOUR model plays its own animation — exactly what the game shows when you do this emote. Only switch to Normal avatar if you animated on the official R6 template.'}
                        {previewBody === 'noob' && 'The grey noob emote guy — exactly what your icon shows.'}
                        {previewBody === 'target' && targetKind === 'avatar' && 'Plays on the classic blocky body.'}
                        {previewBody === 'target' && targetKind === 'bundle' && 'Plays on the bundle you pick — animate a bundle!'}
                        {previewBody === 'target' && targetKind === 'ugc' && 'Your item worn with a marketplace UGC piece — pets flying around you.'}
                      </div>
                    </div>
                  )}
                  <div>
                    <div style={{ color: '#1c4e7c', marginBottom: 3 }}>No rig yet? Start from one that exists:</div>
                    <select
                      className="rb-input"
                      value=""
                      onChange={(e) => { if (e.target.value) useMarketplaceRig(e.target.value) }}
                      style={{ fontSize: 11, width: '100%' }}
                      aria-label="Use a marketplace rig"
                    >
                      <option value="">— use a marketplace rig ({marketRigs.length}) —</option>
                      {marketRigs.map((i) => <option key={i.assetId} value={i.assetId}>{i.name} · {UGC_TYPE_LABELS[i.type] || i.type}</option>)}
                    </select>
                    <a className="rb-link" style={{ fontSize: 10, display: 'inline-block', marginTop: 5 }} href="/models/retroblox-rig-template.glb" download>
                      Official R6 rig template (.glb) — animate these parts in Blender
                    </a>
                  </div>
                </div>
              </div>
            </div>
          )}
          {is3D && (
            /* the model's surface: a texture image wrapped around it, or a
               flat tint when there is no texture — visible in the placement
               editor while you place, and on the catalog card forever */
            <div style={{ border: '1px solid #dbe4ec', background: '#f8fbfe', padding: '8px 10px', marginBottom: 8 }}>
              <div style={{ fontSize: 11, color: '#1c4e7c', marginBottom: 5 }}>Texture or color — how your model is painted</div>
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', fontSize: 11 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <button
                    type="button"
                    aria-label="Choose or drop a texture image"
                    onClick={() => openFile(textureRef.current)}
                    style={{
                      width: 44, height: 44, border: '2px dashed #8ba0b3', background: textureUrl ? '#fff' : '#fbfdff',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
                      overflow: 'hidden', padding: 0, flexShrink: 0,
                    }}
                  >
                    {textureUrl ? (
                      <img src={textureUrl} alt="Your texture" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    ) : (
                      <span style={{ fontSize: 18, color: '#5a7b9a' }}>+</span>
                    )}
                  </button>
                  <div>
                    <div style={{ fontSize: 11, color: '#1c2733' }}>{texture ? texture.name.slice(0, 22) : 'Texture image'}</div>
                    <div style={{ fontSize: 9, color: '#7b8896' }}>PNG / JPG · wraps the whole model</div>
                    {texture && (
                      <button
                        type="button"
                        className="rb-link"
                        style={{ background: 'none', border: 'none', padding: 0, fontSize: 10 }}
                        onClick={removeTexture}
                      >
                        remove texture
                      </button>
                    )}
                  </div>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={colorOn}
                    onChange={(e) => setColorOn(e.target.checked)}
                    disabled={!!texture}
                  />
                  Flat color
                  <input
                    type="color"
                    value={itemColor}
                    onChange={(e) => { setItemColor(e.target.value); setColorOn(true) }}
                    disabled={!!texture}
                    style={{ width: 30, height: 24, padding: 0, border: '1px solid #b7c6d4', background: '#fff' }}
                    aria-label="Model color"
                  />
                </label>
              </div>
              <div style={{ marginTop: 8 }}>
                <div style={{ fontSize: 10, color: '#7b8896', marginBottom: 4 }}>
                  Classic colors{texture ? ' — remove the texture to use these' : ':'}
                </div>
                <BrickSwatches
                  value={colorOn ? itemColor : undefined}
                  disabled={!!texture}
                  onPick={(hex) => { setItemColor(hex); setColorOn(true) }}
                />
              </div>
              <div style={{ fontSize: 10, color: '#8ba0b3', marginTop: 4 }}>
                {texture
                  ? 'A texture wraps every surface that has no texture of its own — your model\'s own colors and textures always show.'
                  : 'No texture? A flat color only paints the parts that arrived plain white — your model\'s own Blender colors always show. You can also just drop an image anywhere on this form.'}
              </div>
              <input
                ref={textureRef}
                type="file"
                accept="image/*"
                style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) applyTexture(f)
                  e.target.value = ''
                }}
              />
            </div>
          )}
          {/* pricing — free for everyone, or Tix;  Limited marks a collectible */}
          <div style={{ border: '1px solid #dbe4ec', background: '#f8fbfe', padding: '8px 10px', marginBottom: 8 }}>
            <div style={{ fontSize: 11, color: '#1c4e7c', marginBottom: 5 }}>Price</div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', fontSize: 11 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                <input type="radio" name="priceMode" checked={priceMode === 'free'} onChange={() => setPriceMode('free')} />
                Free
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                <input type="radio" name="priceMode" checked={priceMode === 'paid'} onChange={() => setPriceMode('paid')} />
                Paid:
                <span style={{ color: '#5d4a0a', fontFamily: 'monospace' }}>T$</span>
                <input
                  className="rb-input"
                  type="number"
                  min={1}
                  max={1000000}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  disabled={priceMode !== 'paid'}
                  style={{ width: 90, fontSize: 11 }}
                  aria-label="Price in Tix"
                />
              </label>
              <label
                style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', color: limited ? '#8a6d1a' : '#1c4e7c' }}
                title="Limited — a collectible badge for rare items"
              >
                <input type="checkbox" checked={limited} onChange={(e) => setLimited(e.target.checked)} />
                [LIMITED] Limited
              </label>
              {isAdmin && (
                <label
                  style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer', color: superLimited ? '#e65100' : '#1c4e7c', fontWeight: 'bold' }}
                  title="Super Limited — price doubles (2x) with every single sale and NEVER loses value in trades!"
                >
                  <input
                    type="checkbox"
                    checked={superLimited}
                    onChange={(e) => {
                      const c = e.target.checked
                      setSuperLimited(c)
                      if (c) setLimited(true)
                    }}
                  />
                  [SUPER LIMITED] (2x price on purchase, never loses value)
                </label>
              )}
            </div>
            <div style={{ fontSize: 10, color: limited ? '#8a6d1a' : '#8ba0b3', marginTop: 4 }}>
              {limited
                ? priceMode === 'paid' && priceNum >= 1
                  ? `The ORIGINAL price is T$ ${priceNum.toLocaleString('en-US')} — it DOUBLES with every copy sold: T$ ${(priceNum * 2).toLocaleString('en-US')}, then T$ ${(priceNum * 4).toLocaleString('en-US')}...`
                  : 'Limiteds are collectibles — give yours a price of T$ 1 or more.'
                : priceMode === 'paid'
                  ? 'Buyers pay your price in Tix from their wallet.'
                  : 'Anyone can grab it for free.'}
            </div>
            {limited && (
              <div style={{ marginTop: 8, fontSize: 11, color: '#1c4e7c', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span>Stock (total copies ever):</span>
                <input
                  className="rb-input"
                  type="number"
                  min={1}
                  value={stockInput}
                  onChange={(e) => setStockInput(e.target.value)}
                  placeholder="unlimited"
                  style={{ width: 90, fontSize: 11 }}
                  aria-label="Limited stock"
                />
                <span style={{ fontSize: 10, color: '#8ba0b3' }}>
                  {stockInput.trim() === ''
                    ? 'empty = unlimited copies'
                    : `only ${stockInput} will ever exist — when they are gone, it is SOLD OUT forever`}
                </span>
              </div>
            )}
          </div>
          {groups.length > 0 && (
            <label style={{ display: 'block', fontSize: 11, color: '#1c4e7c', marginBottom: 8 }}>
              Publish as group
              <select className="rb-input" value={groupId} onChange={(e) => setGroupId(e.target.value)} style={{ width: '100%', fontSize: 11, marginTop: 2 }}>
                <option value="">— Just me (personal UGC) —</option>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </label>
          )}
          {error && <div style={{ fontSize: 11, color: '#a81a13', marginBottom: 6 }}>{error}</div>}
          <button className="rb-btn rb-btn-green" type="submit" disabled={busy} style={{ fontSize: 11 }}>
            {busy ? (uploadNote || 'Publishing...') : 'Publish to Catalog'}
          </button>
          <div style={{ fontSize: 10, color: '#8ba0b3', marginTop: 6 }}>
            Publishing is free. You get the first copy automatically and can delete your own items any time.
          </div>
        </div>
      </form>

      {/* the 3D space: player model in the middle, creator places the item */}
      {editorOpen && modelBlob && (
        <PlacementEditor
          glb={modelBlob}
          textureUrl={textureUrl || undefined}
          color={textureUrl ? undefined : colorOn ? itemColor : undefined}
          onCancel={() => setEditorOpen(false)}
          onSave={onPlaced}
        />
      )}
    </div>
  )
}
