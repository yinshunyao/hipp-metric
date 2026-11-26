export const SSO_LOGOUT_AT = 'hipp.sso.logout_at'
export const SSO_LOGIN_AT_PREFIX = 'hipp.sso.login_at.'
export const SSO_SESSION_AT = 'hipp.sso.session_at'
export const MANAGER_TOKEN_KEY = 'hipp_manager_token'
export const PRODUCT = 'metric'

export function getManagerToken(): string | null {
  return localStorage.getItem(MANAGER_TOKEN_KEY)
}

export function setManagerToken(token: string | null) {
  if (token) localStorage.setItem(MANAGER_TOKEN_KEY, token)
  else localStorage.removeItem(MANAGER_TOKEN_KEY)
}

export function markLogin() {
  const now = String(Date.now())
  localStorage.setItem(`${SSO_LOGIN_AT_PREFIX}${PRODUCT}`, now)
  localStorage.setItem(SSO_SESSION_AT, now)
}

export function broadcastLogout() {
  localStorage.setItem(SSO_LOGOUT_AT, String(Date.now()))
}

export function shouldClearLocal(): boolean {
  const logoutAt = Number(localStorage.getItem(SSO_LOGOUT_AT) || 0)
  if (!logoutAt) return false
  const sessionAt = Number(localStorage.getItem(SSO_SESSION_AT) || 0)
  const loginAt = Number(localStorage.getItem(`${SSO_LOGIN_AT_PREFIX}${PRODUCT}`) || 0)
  const effectiveLogin = Math.max(sessionAt, loginAt)
  if (!effectiveLogin) return false
  return logoutAt >= effectiveLogin
}

export function onRemoteLogout(handler: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === SSO_LOGOUT_AT && e.newValue) handler()
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}
