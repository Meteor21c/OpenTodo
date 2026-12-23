// Short-lived in-memory draft & photo vault scoped by account + workspace +
// entry source (P1-9): preserves text and attached images across in-app
// navigation to AI model settings after 422 images_unsupported, while NEVER
// persisting photos to disk/localStorage/IndexedDB and never auto-resubmitting.
import type { PreparedPhoto } from '../../lib/assistantImages'
import { resettable } from '../../lib/moduleState'

const VAULT_TTL_MS = 15 * 60_000

interface VaultEntry {
  photos: PreparedPhoto[]
  text: string
  imagesUnsupported: boolean
  updatedAt: number
}

const vault = new Map<string, VaultEntry>()

function revokePhotos(photos: readonly PreparedPhoto[]): void {
  for (const p of photos) {
    if (p.preview && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(p.preview)
    }
  }
}

function purgeExpired(now = Date.now()): void {
  for (const [k, entry] of vault) {
    if (now - entry.updatedAt > VAULT_TTL_MS) {
      revokePhotos(entry.photos)
      vault.delete(k)
    }
  }
}

resettable('meteor:photoVault', () => {
  for (const entry of vault.values()) revokePhotos(entry.photos)
  vault.clear()
})

export function photoVaultKey(userId: string, scopeKey: string, source: 'capture' | 'calendar-agent'): string {
  return JSON.stringify([userId, scopeKey, source])
}

export function readPhotoVault(key: string | undefined): { photos: PreparedPhoto[]; text: string; imagesUnsupported: boolean } | null {
  if (!key) return null
  purgeExpired()
  const entry = vault.get(key)
  if (!entry) return null
  return { photos: entry.photos, text: entry.text, imagesUnsupported: entry.imagesUnsupported }
}

export function writePhotoVaultPhotos(
  key: string | undefined,
  photos: PreparedPhoto[],
  imagesUnsupported: boolean,
): void {
  if (!key) return
  purgeExpired()
  const prev = vault.get(key)
  if (!photos.length && !imagesUnsupported && !prev?.text) {
    vault.delete(key)
    return
  }
  vault.set(key, {
    photos,
    text: prev?.text ?? '',
    imagesUnsupported,
    updatedAt: Date.now(),
  })
}

export function writePhotoVaultText(key: string | undefined, text: string): void {
  if (!key) return
  purgeExpired()
  const prev = vault.get(key)
  if (!text && !prev?.photos.length && !prev?.imagesUnsupported) {
    vault.delete(key)
    return
  }
  vault.set(key, {
    photos: prev?.photos ?? [],
    text,
    imagesUnsupported: prev?.imagesUnsupported ?? false,
    updatedAt: Date.now(),
  })
}

export function clearPhotoVault(key: string | undefined, revoke = true): void {
  if (!key) return
  const prev = vault.get(key)
  if (prev && revoke) revokePhotos(prev.photos)
  vault.delete(key)
}
