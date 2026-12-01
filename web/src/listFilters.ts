import { ReviewStatus, Sample } from './types'

/** 样本列表查询条件：图片状态（多选） + 缺陷类型（多选，任一命中） */
export type ListFilters = {
  statuses: ReviewStatus[]
  types: string[]
}

const STATUS_VALUES: ReviewStatus[] = ['pending', 'passed', 'failed', 'corrected']

/** URL 参数：`status=passed&status=corrected&type=开胶`（可重复，避免类名含逗号被拆） */
export const LIST_FILTER_KEYS = { status: 'status', type: 'type' }

export function readListFilters(params: URLSearchParams): ListFilters {
  const statuses = params
    .getAll(LIST_FILTER_KEYS.status)
    .filter((v): v is ReviewStatus => (STATUS_VALUES as string[]).includes(v))
  const types = params.getAll(LIST_FILTER_KEYS.type).filter(Boolean)
  return { statuses, types }
}

/** 把条件写回参数副本（先清空再追加，便于地址栏保持一致） */
export function writeListFilters(
  params: URLSearchParams,
  filters: ListFilters,
): URLSearchParams {
  const next = new URLSearchParams(params)
  next.delete(LIST_FILTER_KEYS.status)
  next.delete(LIST_FILTER_KEYS.type)
  filters.statuses.forEach((s) => next.append(LIST_FILTER_KEYS.status, s))
  filters.types.forEach((t) => next.append(LIST_FILTER_KEYS.type, t))
  return next
}

export function hasListFilters(filters: ListFilters): boolean {
  return filters.statuses.length > 0 || filters.types.length > 0
}

/** 单条样本是否满足条件：状态在多选内、类名命中任一所选缺陷类型 */
export function matchListFilters(
  sample: Pick<Sample, 'review_status' | 'labels'>,
  filters: ListFilters,
): boolean {
  if (
    filters.statuses.length &&
    !filters.statuses.includes(sample.review_status)
  ) {
    return false
  }
  if (
    filters.types.length &&
    !(sample.labels || []).some((l) => filters.types.includes(l))
  ) {
    return false
  }
  return true
}

/** 把条件拼到站内链接上（无条件下原样返回） */
export function withListFilters(path: string, filters: ListFilters): string {
  const q = writeListFilters(new URLSearchParams(), filters).toString()
  if (!q) return path
  return `${path}${path.includes('?') ? '&' : '?'}${q}`
}
