/** Thin fetch wrapper for the API: same-origin cookie session, CSRF header, Hebrew errors. */

export class ApiError extends Error {
  readonly status: number
  readonly code?: string
  readonly fields: Record<string, string>
  readonly data: Record<string, unknown>

  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.code = typeof data.code === 'string' ? data.code : undefined
    this.fields = (data.fields as Record<string, string> | undefined) ?? {}
    this.data = data
  }
}

const GENERIC_ERROR = 'אירעה שגיאה. נסו שוב.'
const NETWORK_ERROR = 'אין חיבור לשרת. בדקו את החיבור לאינטרנט ונסו שוב.'

let onUnauthorized: (() => void) | null = null

/** Called when the session has expired, so the app can return to the login screen. */
export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler
}

async function parseError(response: Response): Promise<ApiError> {
  let detail: unknown
  try {
    detail = ((await response.json()) as { detail?: unknown }).detail
  } catch {
    detail = undefined
  }
  if (typeof detail === 'string') return new ApiError(response.status, detail)
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
    const data = detail as Record<string, unknown>
    const message = typeof data.message === 'string' ? data.message : GENERIC_ERROR
    return new ApiError(response.status, message, data)
  }
  return new ApiError(response.status, response.status >= 500 ? 'שגיאת שרת. נסו שוב בעוד רגע.' : GENERIC_ERROR)
}

type Query = Record<string, string | number | boolean | null | undefined>

function withQuery(path: string, query?: Query): string {
  if (!query) return path
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

export async function request<T>(
  method: string,
  path: string,
  options: { body?: unknown; query?: Query; form?: FormData } = {},
): Promise<T> {
  const headers: Record<string, string> = { 'X-Requested-With': 'fetch', Accept: 'application/json' }
  let body: BodyInit | undefined
  if (options.form) {
    body = options.form
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.body)
  }
  let response: Response
  try {
    response = await fetch(withQuery(`/api${path}`, options.query), {
      method,
      headers,
      body,
      credentials: 'same-origin',
    })
  } catch {
    throw new ApiError(0, NETWORK_ERROR)
  }
  if (!response.ok) {
    const error = await parseError(response)
    if (response.status === 401 && !path.startsWith('/auth/')) onUnauthorized?.()
    throw error
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

/** Downloads a file the API makes (e.g. an Excel export) and saves it on the device. */
export async function download(path: string, query: Query, filename: string): Promise<void> {
  let response: Response
  try {
    response = await fetch(withQuery(`/api${path}`, query), {
      headers: { 'X-Requested-With': 'fetch' },
      credentials: 'same-origin',
    })
  } catch {
    throw new ApiError(0, NETWORK_ERROR)
  }
  if (!response.ok) {
    const error = await parseError(response)
    if (response.status === 401) onUnauthorized?.()
    throw error
  }
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const api = {
  get: <T>(path: string, query?: Query) => request<T>('GET', path, { query }),
  post: <T>(path: string, body?: unknown, query?: Query) => request<T>('POST', path, { body, query }),
  put: <T>(path: string, body?: unknown, query?: Query) => request<T>('PUT', path, { body, query }),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, { body }),
  delete: <T = void>(path: string) => request<T>('DELETE', path),
  upload: <T>(path: string, form: FormData) => request<T>('POST', path, { form }),
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  return GENERIC_ERROR
}
