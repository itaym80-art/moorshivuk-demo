import { api } from './api'

export interface UploadedPhoto {
  id: string
  width: number
  height: number
  size_bytes: number
}

const MAX_SIDE = 1600

/** Downscale on the phone before upload - field connections are slow. The server
 *  re-encodes again (and strips metadata), so this is only about bandwidth. */
export async function shrinkImage(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/') || typeof createImageBitmap !== 'function') return file
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size < 1_500_000) {
      bitmap.close()
      return file
    }
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    return blob ?? file
  } catch {
    return file
  }
}

export async function uploadPhoto(file: File): Promise<UploadedPhoto> {
  const form = new FormData()
  form.append('file', await shrinkImage(file), 'photo.jpg')
  return api.upload<UploadedPhoto>('/photos', form)
}

export function photoUrl(id: string): string {
  return `/api/photos/${id}`
}
