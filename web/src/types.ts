export type TaskType = 'detect' | 'classify' | 'detect_cls'
export type ReviewStatus = 'pending' | 'passed' | 'failed' | 'corrected'
export type Verdict = 'pending' | 'pass' | 'fail' | 'corrected'

export type TopKItem = { name: string; conf: number }

export type SampleObject = {
  id: string
  x1?: number | null
  y1?: number | null
  x2?: number | null
  y2?: number | null
  pred_name: string
  det_conf?: number | null
  cls_conf?: number | null
  cls_topk_raw: TopKItem[]
  review_name?: string | null
  review_x1?: number | null
  review_y1?: number | null
  review_x2?: number | null
  review_y2?: number | null
  verdict: Verdict
  sort_index?: number
}

export type Sample = {
  id: string
  project_id: string
  external_id?: string | null
  image: { url?: string; path?: string; relpath?: string }
  review_status: ReviewStatus
  created_at: string
  /** 推送时对象数（列表） */
  orig_object_count?: number
  /** 已裁决（pass/fail/corrected）对象数（列表） */
  confirmed_object_count?: number
  objects?: SampleObject[]
}

export type Project = {
  id: string
  name: string
  task_type: TaskType
  labels: string[]
  /** 仅创建/轮换时返回明文 */
  api_key?: string
  api_key_masked?: string
  api_key_set?: boolean
  /** @deprecated 兼容旧字段 */
  ingest_token?: string
  status: string
  created_at: string
  owner_phone?: string
  /** 列表接口按样本 review_status 聚合 */
  sample_count?: number
  pending_count?: number
  passed_count?: number
  failed_count?: number
  corrected_count?: number
}

export const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = {
  pending: '待审',
  passed: '通过',
  failed: '不通过',
  corrected: '已改',
}

export const TASK_TYPE_LABEL: Record<TaskType, string> = {
  detect: '检测',
  classify: '分类',
  detect_cls: '检测+分类',
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  pending: '待定',
  pass: '通过',
  fail: '不通过',
  corrected: '已改',
}
