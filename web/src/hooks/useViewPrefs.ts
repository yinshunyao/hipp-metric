import { useCallback, useEffect, useState } from 'react'

/** 框线粗细档位：粗 = 历史默认 2px */
export type BoxWeight = 'thin' | 'medium' | 'thick'

export const BOX_WEIGHT_PX: Record<BoxWeight, number> = {
  thin: 1,
  medium: 1.5,
  thick: 2,
}

export const BOX_WEIGHT_LABEL: Record<BoxWeight, string> = {
  thin: '细',
  medium: '中',
  thick: '粗',
}

export const BRIGHTNESS_RANGE = { min: 50, max: 200 }
export const CONTRAST_RANGE = { min: 50, max: 200 }

export type ViewPrefs = {
  boxWeight: BoxWeight
  /** 亮度 %，100 = 原图 */
  brightness: number
  /** 对比度 %，100 = 原图 */
  contrast: number
  /** 显示框的检测/分类置信度（阈值对照），默认隐藏 */
  showConf: boolean
}

export const DEFAULT_VIEW_PREFS: ViewPrefs = {
  boxWeight: 'medium',
  brightness: 100,
  contrast: 100,
  showConf: false,
}

/** 审核页的画面偏好（框线粗细 / 明暗 / 对比度）跨样本、跨页沿用 */
const STORAGE_KEY = 'hipp-metric:review-view-prefs'

function clampPct(value: unknown, fallback: number) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(200, Math.max(50, Math.round(n)))
}

function loadPrefs(): ViewPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_VIEW_PREFS
    const parsed = JSON.parse(raw) as Partial<ViewPrefs>
    const weight = parsed.boxWeight
    return {
      boxWeight:
        weight === 'thin' || weight === 'medium' || weight === 'thick'
          ? weight
          : DEFAULT_VIEW_PREFS.boxWeight,
      brightness: clampPct(parsed.brightness, 100),
      contrast: clampPct(parsed.contrast, 100),
      showConf: parsed.showConf === true,
    }
  } catch {
    return DEFAULT_VIEW_PREFS
  }
}

/** 图片明暗/对比度：叠加在 <img> 上的 CSS filter（100% 时不改变画面） */
export function imageFilter(prefs: ViewPrefs) {
  return `brightness(${prefs.brightness}%) contrast(${prefs.contrast}%)`
}

export function useViewPrefs() {
  const [prefs, setPrefs] = useState<ViewPrefs>(loadPrefs)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
    } catch {
      // 隐私模式/禁用存储时只本次生效
    }
  }, [prefs])

  const patch = useCallback((next: Partial<ViewPrefs>) => {
    setPrefs((prev) => ({ ...prev, ...next }))
  }, [])

  const reset = useCallback(() => setPrefs(DEFAULT_VIEW_PREFS), [])

  return { prefs, patch, reset }
}
