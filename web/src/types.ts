export type TaskType = 'detect' | 'classify' | 'detect_cls'
export type ReviewStatus = 'pending' | 'passed' | 'failed' | 'corrected'
export type Verdict = 'pending' | 'pass' | 'fail' | 'corrected'

export type TopKItem = { name: string; conf: number }

/** 审核框来源：模型检出 / 复制预标注 / 复制已有框 / 手绘新建；'' = 历史未记录 */
export type ObjectSource = 'model' | 'pre_anno' | 'box_copy' | 'manual' | ''

export const SOURCE_LABEL: Record<string, string> = {
  model: '模型',
  pre_anno: '预标注',
  box_copy: '复制框',
  manual: '手绘',
  unknown: '未记录',
  '': '未记录',
}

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
  /** 框来源（model/pre_anno/box_copy/manual；空为历史未记录） */
  source?: ObjectSource | null
}

export type PreAnno = {
  name: string
  bbox: [number, number, number, number] | number[]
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
  /** 预标注框数（列表） */
  pre_anno_count?: number
  /** 该样本当前类名集合（审核类优先，未改类取预测类；列表筛「缺陷类型」用） */
  labels?: string[]
  objects?: SampleObject[]
  /** 预标注只读层（灰框） */
  pre_annos?: PreAnno[]
  /** 人工删掉的框留痕（可恢复） */
  deleted_objects?: DeletedObject[]
}

/** 被删除的框留存记录：保留原 id 供恢复时复用 */
export type DeletedObject = {
  id: string
  name: string
  pred_name?: string
  review_name?: string
  bbox?: (number | null)[]
  review_bbox?: (number | null)[]
  source?: string
  /** 置信度与 topk：旧留痕可能为空，后端按推送快照尽力补齐 */
  det_conf?: number | null
  cls_conf?: number | null
  cls_topk_raw?: TopKItem[] | null
  verdict?: string | null
  deleted_at?: string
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
  /** 分享 token：非空=已开启只读分享链接 `/s/{token}` */
  share_token?: string
  /** 下拉用类目：项目 labels ∪ 数据中出现的类（仅项目详情接口返回） */
  labels_all?: string[]
  /** 列表接口按样本 review_status 聚合 */
  sample_count?: number
  pending_count?: number
  passed_count?: number
  failed_count?: number
  corrected_count?: number
  /** 带预标注的样本数 */
  pre_anno_sample_count?: number
  /** 预标注框总数 */
  pre_anno_count?: number
}

export const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = {
  pending: '待审',
  passed: '通过',
  failed: '不通过',
  corrected: '已改',
}

export const REVIEW_STATUS_COLOR: Record<ReviewStatus, string> = {
  pending: 'default',
  passed: 'green',
  failed: 'red',
  corrected: 'blue',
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

/** 审核后算法指标（GET /api/projects/{id}/metrics） */
export type ClassMetric = {
  name: string
  gt: number
  pred: number
  tp: number
  fp: number
  fn: number
  precision: number
  recall: number
  f1: number
}

export type MetricReport = {
  project_id: string
  task_type: TaskType
  params: {
    min_det_conf: number
    iou_thr: number
    top_k: number
    include_pending: boolean
  }
  scope: {
    sample_count: number
    reviewed_sample_count: number
    pending_sample_count: number
    object_count: number
    gt_count: number
    pred_count: number
    deleted_pred_count: number
    suppressed_pred_count: number
    /** 人工拖动/缩放过位置的模型框数（仍计入正常 P/R 与分类） */
    bbox_adjusted_count?: number
    /** 审核框来源分布（model/pre_anno/box_copy/manual/unknown） */
    source_count?: Record<string, number>
  }
  detection: {
    tp: number
    fp: number
    fn: number
    precision: number
    recall: number
    f1: number
  }
  classification: {
    evaluated: number
    correct: number
    accuracy: number
    top_k: number
    topk_evaluated: number
    topk_hit: number
    topk_hit_rate: number
  }
  sample_level: {
    all_correct: number
    all_correct_rate: number
  }
  /** 图片级：只统计已审图片与人工审核确认框；报对不校验 IoU */
  image_level?: {
    total: number
    with_gt: number
    hit_any: number
    hit_all: number
  }
  unclassified_fp: number
  /** 分类混淆矩阵：行=真值类，列=预测类；miss/extra 按 labels 对齐 */
  confusion?: {
    labels: string[]
    matrix: number[][]
    miss: number[]
    extra: number[]
    pairs: number
    mismatched: number
    loc_fail_total: number
  }
  classes: ClassMetric[]
}
