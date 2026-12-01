import { Sample, SampleObject } from './types'

/** 审核顶栏用的文件名：优先 external_id，否则图片路径末段。 */
export function sampleFileLabel(sample: Sample | null | undefined): string {
  if (!sample) return ''
  const ext = (sample.external_id || '').trim()
  if (ext) return ext
  const path =
    sample.image?.relpath || sample.image?.path || sample.image?.url || ''
  if (!path) return ''
  const base = path.split('?')[0].split('/').filter(Boolean).pop() || ''
  try {
    return decodeURIComponent(base)
  } catch {
    return base
  }
}

/** 置信度两位小数；无值返回空串 */
export function confValue(value: number | null | undefined): string {
  if (value == null) return ''
  const n = Number(value)
  return Number.isFinite(n) ? n.toFixed(2) : ''
}

/** 「阈值显示」用的框置信度文本：det 0.70 · cls 0.55 */
export function objectConfText(o: SampleObject): string {
  const parts: string[] = []
  const det = confValue(o.det_conf)
  const cls = confValue(o.cls_conf)
  if (det) parts.push(`det ${det}`)
  if (cls) parts.push(`cls ${cls}`)
  return parts.join(' · ')
}
