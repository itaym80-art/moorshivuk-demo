/**
 * Photos taken without a connection stay on the phone under a local id ("local:...") and are
 * uploaded just before the report that uses them is sent.
 */
import { api } from '../api'
import type { UploadedPhoto } from '../photo'
import { offlineStore } from './store'

const PREFIX = 'local:'

interface LocalPhoto {
  blob: Blob
  createdAt: string
}

export const isLocalPhoto = (id: string | null | undefined): id is string => !!id && id.startsWith(PREFIX)

export async function savePhotoLocally(blob: Blob): Promise<string> {
  const id = `${PREFIX}${crypto.randomUUID()}`
  await offlineStore.put('photos', id, { blob, createdAt: new Date().toISOString() } satisfies LocalPhoto)
  return id
}

export async function localPhotoBlob(id: string): Promise<Blob | undefined> {
  return (await offlineStore.get<LocalPhoto>('photos', id))?.blob
}

/** Uploads a photo kept on the phone and returns its server id (the local copy is then removed). */
export async function uploadLocalPhoto(id: string): Promise<string> {
  const blob = await localPhotoBlob(id)
  if (!blob) throw new Error('התמונה שנשמרה בטלפון לא נמצאה.')
  const form = new FormData()
  form.append('file', blob, 'photo.jpg')
  const photo = await api.upload<UploadedPhoto>('/photos', form)
  await offlineStore.remove('photos', id)
  return photo.id
}
