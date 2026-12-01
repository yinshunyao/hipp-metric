import {
  MANAGER_TOKEN_KEY,
  broadcastLogout,
  getManagerToken,
  markLogin,
  setManagerToken,
  shouldClearLocal,
} from './sso'

const appBase = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')
const apiOverride = (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '')

export const API_BASE = apiOverride || `${appBase}/api`

const TOKEN_KEY = 'hipp_metric_token'

export function getToken(): string {
  if (shouldClearLocal()) {
    localStorage.removeItem(TOKEN_KEY)
    return ''
  }
  return localStorage.getItem(TOKEN_KEY) || ''
}

export function setSession(token: string, managerToken?: string) {
  localStorage.setItem(TOKEN_KEY, token)
  if (managerToken) setManagerToken(managerToken)
  markLogin()
}

export function clearSession(opts?: { broadcast?: boolean }) {
  localStorage.removeItem(TOKEN_KEY)
  if (opts?.broadcast !== false) {
    setManagerToken(null)
    broadcastLogout()
  }
}

export { getManagerToken, MANAGER_TOKEN_KEY }

export async function api<T = unknown>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers || {})
  if (!headers.has('Content-Type') && init.body && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }
  const token = getToken()
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  const mt = getManagerToken()
  if (mt && !headers.has('X-Manager-Token')) {
    headers.set('X-Manager-Token', mt)
  }
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(
      (data && (data.message || data.detail)) || `HTTP ${res.status}`,
    ) as Error & { code?: number; status?: number }
    err.code = data?.code
    err.status = res.status
    throw err
  }
  return data as T
}

export async function ssoExchange(): Promise<boolean> {
  const managerToken = getManagerToken()
  if (!managerToken) return false
  try {
    const data = await api<{ token: string; manager_token?: string }>('/auth/sso', {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
      body: '{}',
    })
    setSession(data.token, data.manager_token || managerToken)
    return true
  } catch {
    return false
  }
}

export function mediaUrl(path?: string, url?: string): string {
  // 同源 path 优先（可裁剪/代理）；仅有外链 url 时再回退
  if (path) {
    if (path.startsWith('http')) return path
    if (path.startsWith('/api/')) return `${API_BASE}${path.slice(4)}`
    return `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`
  }
  if (url) return url
  return ''
}
