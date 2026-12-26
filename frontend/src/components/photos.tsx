import { Camera, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ApiError, errorMessage } from '../lib/api'
import { isLocalPhoto, localPhotoBlob, savePhotoLocally } from '../lib/offline/photos'
import { photoUrl, shrinkImage, uploadPhoto } from '../lib/photo'
import { useFeedback } from './feedback'
import { Button, cx } from './ui'

/** Takes/attaches a photo and uploads it at once; reports the uploaded photo id. Without a
 *  connection the photo is kept on the phone (a "local:" id) and uploaded with the report. */
export function PhotoPicker({
  value,
  onChange,
  label = 'צירוף תמונה',
  compact = false,
}: {
  value: string | null
  onChange: (id: string | null) => void
  label?: string
  compact?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const { toast } = useFeedback()

  const pick = async (file: File | undefined) => {
    if (!file) return
    setUploading(true)
    try {
      const photo = await uploadPhoto(file)
      onChange(photo.id)
    } catch (error) {
      if (error instanceof ApiError && error.status === 0) {
        onChange(await savePhotoLocally(await shrinkImage(file)))
        toast('אין חיבור - התמונה נשמרה בטלפון ותועלה עם הדיווח.', 'info')
      } else {
        toast(errorMessage(error), 'error')
      }
    } finally {
      setUploading(false)
      if (input.current) input.current.value = ''
    }
  }

  return (
    <div className="flex items-center gap-2">
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => void pick(e.target.files?.[0])}
      />
      {value ? (
        <div className="flex items-center gap-2">
          <PhotoThumb id={value} />
          <button
            type="button"
            onClick={() => onChange(null)}
            className="rounded-full p-1.5 text-muted hover:bg-gray-100 hover:text-red-700"
            aria-label="הסרת התמונה"
          >
            <X className="size-4" />
          </button>
        </div>
      ) : (
        <Button
          variant="neutral"
          size={compact ? 'sm' : 'md'}
          loading={uploading}
          icon={<Camera className="size-4" aria-hidden />}
          onClick={() => input.current?.click()}
        >
          {uploading ? 'מעלה...' : label}
        </Button>
      )}
    </div>
  )
}

/** A thumbnail that opens the photo full size. */
export function PhotoThumb({ id, className }: { id: string; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cx('overflow-hidden rounded-lg border border-line', className)}
        aria-label="הצגת התמונה"
      >
        <img src={usePhotoSrc(id)} alt="" className="size-12 object-cover" loading="lazy" />
      </button>
      {open && <PhotoViewer id={id} onClose={() => setOpen(false)} />}
    </>
  )
}


/** Where to load a photo from: the server, or the phone for one taken without a connection. */
function usePhotoSrc(id: string): string | undefined {
  const local = isLocalPhoto(id)
  const [objectUrl, setObjectUrl] = useState<string>()
  useEffect(() => {
    if (!local) return
    let url: string | undefined
    let cancelled = false
    void localPhotoBlob(id).then((blob) => {
      if (cancelled || !blob) return
      url = URL.createObjectURL(blob)
      setObjectUrl(url)
    })
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, local])
  return local ? objectUrl : photoUrl(id)
}

function PhotoViewer({ id, onClose }: { id: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className="m-auto max-h-[92dvh] max-w-[95vw] rounded-xl bg-black p-0 backdrop:bg-black/80"
    >
      <img src={usePhotoSrc(id)} alt="תמונה" className="max-h-[85dvh] max-w-[95vw] object-contain" />
      <div className="flex justify-center p-2">
        <Button variant="neutral" size="sm" onClick={onClose}>
          סגירה
        </Button>
      </div>
    </dialog>
  )
}
