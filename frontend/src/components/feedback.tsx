/** Modal confirm/alert dialogs (await-able, like the desktop app's MessageDialog) and toasts. */

import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Button, cx } from './ui'

type Tone = 'info' | 'success' | 'warning' | 'error'

interface DialogOptions {
  title: string
  message: ReactNode
  tone?: Tone
  confirmLabel?: string
  cancelLabel?: string
}

interface DialogState extends DialogOptions {
  kind: 'alert' | 'confirm'
  resolve: (ok: boolean) => void
}

interface Toast {
  id: number
  text: string
  tone: Tone
}

interface FeedbackApi {
  confirm: (options: DialogOptions) => Promise<boolean>
  alert: (options: DialogOptions) => Promise<void>
  toast: (text: string, tone?: Tone) => void
}

const FeedbackContext = createContext<FeedbackApi | null>(null)

const icons: Record<Tone, ReactNode> = {
  info: <Info className="size-6 text-blue-600" aria-hidden />,
  success: <CheckCircle2 className="size-6 text-green-600" aria-hidden />,
  warning: <AlertTriangle className="size-6 text-amber-600" aria-hidden />,
  error: <XCircle className="size-6 text-red-600" aria-hidden />,
}

function Dialog({ state, close }: { state: DialogState; close: (ok: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close(false)
      }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-line bg-card p-0 text-ink shadow-xl backdrop:bg-black/40"
      aria-labelledby="dialog-title"
    >
      <div className="flex gap-3 p-5">
        <div className="shrink-0 pt-0.5">{icons[state.tone ?? 'info']}</div>
        <div className="min-w-0 flex-1">
          <h2 id="dialog-title" className="text-lg font-bold">
            {state.title}
          </h2>
          <div className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-ink">{state.message}</div>
        </div>
      </div>
      <div className="flex flex-row-reverse flex-wrap justify-start gap-2 border-t border-line bg-page/60 px-5 py-3">
        {state.kind === 'confirm' && (
          <Button variant="neutral" onClick={() => close(false)}>
            {state.cancelLabel ?? 'ביטול'}
          </Button>
        )}
        <Button
          autoFocus
          variant={state.tone === 'error' && state.kind === 'confirm' ? 'danger' : 'primary'}
          onClick={() => close(true)}
        >
          {state.confirmLabel ?? (state.kind === 'confirm' ? 'אישור' : 'סגירה')}
        </Button>
      </div>
    </dialog>
  )
}

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(1)

  const confirm = useCallback(
    (options: DialogOptions) => new Promise<boolean>((resolve) => setDialog({ ...options, kind: 'confirm', resolve })),
    [],
  )
  const alert = useCallback(
    (options: DialogOptions) =>
      new Promise<void>((resolve) => setDialog({ ...options, kind: 'alert', resolve: () => resolve() })),
    [],
  )
  const toast = useCallback((text: string, tone: Tone = 'success') => {
    const id = nextId.current++
    setToasts((t) => [...t, { id, text, tone }])
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500)
  }, [])

  const close = (ok: boolean) => {
    dialog?.resolve(ok)
    setDialog(null)
  }

  return (
    <FeedbackContext.Provider value={{ confirm, alert, toast }}>
      {children}
      {dialog && <Dialog key={dialog.title + String(dialog.message)} state={dialog} close={close} />}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cx(
              'pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-lg px-4 py-3 text-sm font-medium text-white shadow-lg',
              t.tone === 'error' ? 'bg-red-700' : t.tone === 'warning' ? 'bg-amber-700' : 'bg-gray-900',
            )}
          >
            <span className="flex-1">{t.text}</span>
            <button
              type="button"
              aria-label="סגירה"
              onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))}
              className="rounded p-1 hover:bg-white/15"
            >
              <X className="size-4" />
            </button>
          </div>
        ))}
      </div>
    </FeedbackContext.Provider>
  )
}

export function useFeedback(): FeedbackApi {
  const ctx = useContext(FeedbackContext)
  if (!ctx) throw new Error('useFeedback outside FeedbackProvider')
  return ctx
}
