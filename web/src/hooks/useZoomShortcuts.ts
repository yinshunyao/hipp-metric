import { useCallback, useEffect, useRef } from 'react'

export const ZOOM_MIN = 0.1
export const ZOOM_MAX = 8
export const ZOOM_STEP = 1.25

export function clampZoom(z: number) {
  if (!Number.isFinite(z)) return 1
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z))
}

/**
 * 审核页缩放：默认 1（整图适应窗口完整展示）。
 * - `+` / `=` 放大，`-` 缩小，`0` 复位适应窗口
 * - 支持数字键盘 `NumpadAdd` / `NumpadSubtract`
 */
export function useZoomShortcuts(
  zoom: number,
  setZoom: (z: number) => void,
  enabled = true,
) {
  // 始终拿到最新的 setZoom，避免闭包过期
  const setZoomRef = useRef(setZoom)
  setZoomRef.current = setZoom

  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (!enabled) return
      const k = e.key.toLowerCase()
      const isAdd =
        k === '+' || k === '=' || e.code === 'NumpadAdd' || e.code === 'Equal'
      const isSub =
        k === '-' || k === '_' || e.code === 'NumpadSubtract' || e.code === 'Minus'
      if (isAdd) {
        e.preventDefault()
        setZoomRef.current(clampZoom(zoom * ZOOM_STEP))
        return
      }
      if (isSub) {
        e.preventDefault()
        setZoomRef.current(clampZoom(zoom / ZOOM_STEP))
        return
      }
      if (k === '0') {
        e.preventDefault()
        setZoomRef.current(1)
      }
    },
    [zoom, enabled],
  )

  useEffect(() => {
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onKey])
}
