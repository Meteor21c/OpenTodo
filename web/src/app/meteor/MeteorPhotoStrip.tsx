// Shared multimodal image attachment hook, thumbnail strip & unsupported-model
// banner for Meteor Capture and Calendar Agent (meteor-image-capture-and-recurrence).
import { useEffect, useRef, useState } from 'react'
import type { PreparedPhoto } from '../../lib/assistantImages'
import type { CaptureImage } from '../../meteor/parse'
import { Icon } from '../../ui'
import { navigate } from '../router'
import { connectionRoute } from './connection'
import { clearPhotoVault, readPhotoVault, writePhotoVaultPhotos } from './meteorPhotoVault'
import { r31Copy } from './r31Copy'

// The in-memory vault keeps the same photo objects across page changes. An
// explicit text-only choice follows those photos, never a newly attached one.
const excludedPhotos = new WeakSet<PreparedPhoto>()

export function useMeteorPhotos(busy: boolean, vaultKey?: string) {
  const initial = readPhotoVault(vaultKey)
  const [photos, setPhotos] = useState<PreparedPhoto[]>(() => initial?.photos ?? [])
  const [photoError, setPhotoError] = useState('')
  const [imagesUnsupported, setImagesUnsupportedState] = useState(() => initial?.imagesUnsupported ?? false)
  const [preparing, setPreparing] = useState(false)
  const preparingCount = useRef(0)
  const photosRef = useRef<PreparedPhoto[]>(photos)
  photosRef.current = photos
  const vaultKeyRef = useRef(vaultKey)
  vaultKeyRef.current = vaultKey

  // Sync from memory vault when switching account/workspace/entry key (P1-9).
  useEffect(() => {
    const saved = readPhotoVault(vaultKey)
    setPhotos(saved?.photos ?? [])
    setImagesUnsupportedState(saved?.imagesUnsupported ?? false)
    setPhotoError('')
  }, [vaultKey])

  // Only revoke object URLs on unmount if NOT stored in the short-lived memory vault.
  useEffect(() => () => {
    if (vaultKeyRef.current && readPhotoVault(vaultKeyRef.current)?.photos.length) return
    for (const p of photosRef.current) {
      if (p.preview && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(p.preview)
    }
  }, [])

  function setImagesUnsupported(next: boolean) {
    setImagesUnsupportedState(next)
    writePhotoVaultPhotos(vaultKeyRef.current, photosRef.current, next)
  }

  async function addFiles(files: File[]) {
    if (!files.length || busy) return
    setPhotoError('')
    setImagesUnsupportedState(false)
    preparingCount.current += 1
    setPreparing(true)
    try {
      const mod = await import('../../lib/assistantImages')
      const res = await mod.addPhotos(photosRef.current, files)
      setPhotos(res.photos)
      writePhotoVaultPhotos(vaultKeyRef.current, res.photos, false)
      if (res.error) setPhotoError(res.error)
    } finally {
      preparingCount.current = Math.max(0, preparingCount.current - 1)
      if (preparingCount.current === 0) setPreparing(false)
    }
  }

  function remove(id: string) {
    setPhotoError('')
    setImagesUnsupportedState(false)
    setPhotos((cur) => {
      const target = cur.find((p) => p.id === id)
      if (target?.preview && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(target.preview)
      const next = cur.filter((p) => p.id !== id)
      writePhotoVaultPhotos(vaultKeyRef.current, next, false)
      return next
    })
  }

  function clear() {
    setPhotoError('')
    setImagesUnsupportedState(false)
    if (vaultKeyRef.current) clearPhotoVault(vaultKeyRef.current, true)
    else {
      for (const p of photosRef.current) {
        if (p.preview && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(p.preview)
      }
    }
    setPhotos([])
  }

  function toWireImages(textOnly = false): CaptureImage[] | undefined {
    if (textOnly) for (const photo of photosRef.current) excludedPhotos.add(photo)
    const included = photosRef.current.filter(p => !excludedPhotos.has(p))
    return included.length
      ? included.map((p) => ({ media_type: p.mediaType, data: p.data }))
      : undefined
  }

  return {
    photos,
    photoError,
    imagesUnsupported,
    preparing,
    setPhotoError,
    setImagesUnsupported,
    addFiles,
    remove,
    clear,
    toWireImages,
  }
}

export function MeteorPhotoStrip({
  photos,
  busy,
  preparing = false,
  photoError,
  imagesUnsupported,
  needAIWarning,
  onRemove,
  onClearAll,
}: {
  photos: readonly PreparedPhoto[]
  busy: boolean
  preparing?: boolean
  photoError?: string
  imagesUnsupported?: boolean
  needAIWarning?: boolean
  onRemove: (id: string) => void
  onClearAll?: () => void
}) {
  if (!photos.length && !preparing && !photoError && !imagesUnsupported) return null
  return (
    <div className="mt-photo-strip" data-testid="meteor-photo-strip">
      {preparing && (
        <p className="mt-photo-note" role="status" data-testid="meteor-photo-preparing">
          {r31Copy.photoPreparing}
        </p>
      )}
      {photos.length > 0 && (
        <div className="mt-photo-thumbs" role="list" aria-label={r31Copy.photoCountLabel(photos.length)}>
          {photos.map((p, idx) => (
            <div key={p.id} className="mt-photo-thumb" role="listitem">
              {p.preview ? (
                <img src={p.preview} alt={r31Copy.photoCountLabel(idx + 1)} />
              ) : (
                <span className="mt-photo-fallback" aria-hidden="true"><Icon name="image" size={18} /></span>
              )}
              <button
                type="button"
                className="mt-photo-rm"
                disabled={busy}
                aria-label={r31Copy.removePhotoAria(idx)}
                onClick={() => onRemove(p.id)}
              >
                <Icon name="x" size={12} />
              </button>
            </div>
          ))}
          <span className="mt-photo-note">{photos.some(p => excludedPhotos.has(p))
            ? r31Copy.excludedPhotoHint(photos.filter(p => !excludedPhotos.has(p)).length)
            : r31Copy.attachPhotoHint}</span>
        </div>
      )}

      {needAIWarning && photos.length > 0 && !imagesUnsupported && (
        <p className="mt-photo-warn" role="status">
          <Icon name="circle-alert" size={14} />
          <span>{r31Copy.photoNeedAI}</span>
        </p>
      )}

      {photoError && (
        <p className="mt-late" role="alert">{photoError}</p>
      )}

      {imagesUnsupported && (
        <div className="mt-vision-banner" role="alert" data-testid="meteor-vision-unsupported">
          <div className="mt-vision-banner-body">
            <strong>
              <Icon name="circle-alert" size={14} />
              {r31Copy.imagesUnsupportedTitle}
            </strong>
            <p>{r31Copy.imagesUnsupportedBody}</p>
          </div>
          <div className="mt-vision-banner-acts">
            <button
              type="button"
              className="mt-chip is-primary"
              data-testid="meteor-switch-model-btn"
              onClick={() => navigate(connectionRoute)}
            >
              {r31Copy.switchModelBtn}
            </button>
            {onClearAll && photos.length > 0 && (
              <button type="button" className="mt-chip" onClick={onClearAll}>
                {r31Copy.dismissUnsupportedBtn}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
