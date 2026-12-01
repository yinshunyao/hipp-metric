import { SampleObject } from './types'

/** 框坐标相对预测框是否被拖动/缩放（像素容差，避免浮点误差误判） */
const BOX_EPS = 0.5

export function movedBox(o: SampleObject): boolean {
  const pairs: Array<[number | null | undefined, number | null | undefined]> = [
    [o.x1, o.review_x1],
    [o.y1, o.review_y1],
    [o.x2, o.review_x2],
    [o.y2, o.review_y2],
  ]
  return pairs.some(([a, b]) => {
    if (a == null || b == null) return false
    return Math.abs(Number(a) - Number(b)) > BOX_EPS
  })
}

/**
 * 快速审核保存时的对象判定：未做任何改动的模型框=通过（保存即确认），
 * 改类/挪框/人工新增=已改，人工判过的 fail 保留。
 */
export function verdictFor(o: SampleObject): string {
  if (!o.pred_name) return 'corrected' // 画框/复制新增
  if (o.review_name && o.review_name !== o.pred_name) return 'corrected' // 改类
  if (o.verdict === 'fail') return 'fail' // 已人工驳回
  if (movedBox(o)) return 'corrected' // 挪框/缩放
  return 'pass'
}

/**
 * 详细审核保存：图片状态已确定时，未人工判过的框按实际改动落判定，
 * 未改动的模型框直接通过，避免整图已改/已通过仍有「待定」框。
 */
export function verdictForFinal(o: SampleObject): string {
  const current = o.verdict || 'pending'
  if (current !== 'pending') return current
  return verdictFor(o)
}
