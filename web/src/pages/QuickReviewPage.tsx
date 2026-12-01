import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Popconfirm, Segmented, Space, Tag, Typography, message } from 'antd'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import CropCard from '../components/CropCard'
import ImageBoxes, { ZOOM_STEP, clampZoom } from '../components/ImageBoxes'
import LargeImageModal from '../components/LargeImageModal'
import ViewPrefsButton from '../components/ViewPrefsButton'
import { useZoomShortcuts } from '../hooks/useZoomShortcuts'
import { BOX_WEIGHT_PX, imageFilter, useViewPrefs } from '../hooks/useViewPrefs'
import {
  ListFilters,
  matchListFilters,
  readListFilters,
  withListFilters,
  writeListFilters,
} from '../listFilters'
import { sampleFileLabel } from '../sampleDisplay'
import { verdictFor } from '../reviewVerdict'
import {
  DeletedObject,
  Project,
  REVIEW_STATUS_LABEL,
  ReviewStatus,
  Sample,
  SampleObject,
} from '../types'

/** 审核状态色：与列表/详细审核语义一致（待审用默认灰） */
const REVIEW_STATUS_COLOR: Record<ReviewStatus, string> = {
  pending: '',
  passed: 'green',
  failed: 'red',
  corrected: 'blue',
}

function newId() {
  return crypto.randomUUID()
}

/** 删除留痕 → 普通卡对象（缩略图/类目复用 CropCard，仅状态与边框不同） */
function deletedToObject(d: DeletedObject, nameOverride?: string): SampleObject {
  const bbox = d.bbox || []
  const rev = d.review_bbox && d.review_bbox.length ? d.review_bbox : bbox
  const num = (v: number | null | undefined) =>
    v == null ? undefined : Number(v)
  return {
    id: d.id,
    x1: num(bbox[0]),
    y1: num(bbox[1]),
    x2: num(bbox[2]),
    y2: num(bbox[3]),
    pred_name: d.pred_name || d.name || '',
    review_name:
      nameOverride || d.name || d.review_name || d.pred_name || undefined,
    review_x1: num(rev[0]),
    review_y1: num(rev[1]),
    review_x2: num(rev[2]),
    review_y2: num(rev[3]),
    det_conf: d.det_conf ?? undefined,
    cls_conf: d.cls_conf ?? undefined,
    cls_topk_raw: d.cls_topk_raw || [],
    verdict: 'pending',
    source: (d.source || 'unknown') as SampleObject['source'],
  }
}

function isTypingTarget(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false
  const tag = el.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (el.isContentEditable) return true
  return Boolean(el.closest('.ant-select-dropdown, .ant-input, .ant-select'))
}

type ReviewObjectPayload = {
  id: string
  pred_name?: string
  review_name?: string
  review_x1?: number | null
  review_y1?: number | null
  review_x2?: number | null
  review_y2?: number | null
  x1?: number | null
  y1?: number | null
  x2?: number | null
  y2?: number | null
  det_conf?: number | null
  cls_conf?: number | null
  cls_topk_raw?: SampleObject['cls_topk_raw']
  verdict?: string
  source?: string
}

export default function QuickReviewPage() {
  const { projectId = '' } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [project, setProject] = useState<Project | null>(null)
  const [samples, setSamples] = useState<Sample[]>([])
  const [sample, setSample] = useState<Sample | null>(null)
  const [objects, setObjects] = useState<SampleObject[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  /** 选中的预标注下标（与 activeId 互斥） */
  const [preIndex, setPreIndex] = useState<number | null>(null)
  const [largeOpen, setLargeOpen] = useState(false)
  /** 从删除留痕卡打开大图时的只读对象（不参与上一卡/下一卡） */
  const [largeSingle, setLargeSingle] = useState<SampleObject | null>(null)
  /** 删除留痕卡的临时改类（仅展示；恢复时采用） */
  const [deletedNames, setDeletedNames] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [creating, setCreating] = useState(false)
  const [showBoxes, setShowBoxes] = useState(true)
  const [showLabels, setShowLabels] = useState(true)
  const [showPreAnnos, setShowPreAnnos] = useState(true)
  const [zoom, setZoom] = useState(1)
  const { prefs, patch, reset } = useViewPrefs()
  /** 列表查询条件随链接带入：翻张只在该条件下走 */
  const filters: ListFilters = readListFilters(params)
  /** 翻张范围：默认只在「待审」里走，可切到「全部」；带状态条件时按条件走 */
  const [scope, setScope] = useState<'pending' | 'all'>(
    filters.statuses.length ? 'all' : 'pending',
  )

  const sampleId = params.get('sample') || ''

  const loadList = useCallback(async () => {
    const [p, s] = await Promise.all([
      api<Project>(`/projects/${projectId}`),
      api<{ items: Sample[] }>(`/projects/${projectId}/samples`),
    ])
    setProject(p)
    setSamples(s.items || [])
    return s.items || []
  }, [projectId])

  // 用接口返回的样本覆盖页面状态（含无框时补「整图卡」）
  const applySample = useCallback((s: Sample) => {
    setSample(s)
    setCreating(false)
    setPreIndex(null)
    setLargeSingle(null)
    setDeletedNames({})
    const objs = s.objects || []
    if (!objs.length) {
      const whole: SampleObject = {
        id: 'whole',
        pred_name: '',
        review_name: '',
        cls_topk_raw: [],
        verdict: 'pending',
      }
      setObjects([whole])
      setActiveId('whole')
    } else {
      setObjects(objs)
      setActiveId(objs[0]?.id || null)
    }
  }, [])

  const loadSample = useCallback(
    async (id: string) => {
      applySample(await api<Sample>(`/samples/${id}`))
    },
    [applySample],
  )

  // 复原：丢弃人工审核痕迹，回到推送时的推理结果与预标注
  const resetReview = useCallback(async () => {
    if (!sample) return
    setSaving(true)
    try {
      const saved = await api<
        Sample & { reset_from_snapshot?: boolean; snapshot_missing?: number }
      >(`/samples/${sample.id}/reset`, { method: 'POST' })
      applySample(saved)
      await loadList()
      const missing = saved.snapshot_missing || 0
      if (missing > 0) {
        message.warning(
          `已复原，但历史快照缺少 ${missing} 个框，无法还原被删的框；建议重新推送该图`,
        )
      } else if (saved.reset_from_snapshot === false) {
        message.success('已复原：历史样本无快照，已按当前推理结果回退')
      } else {
        message.success('已复原为推送初始状态')
      }
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }, [sample, applySample, loadList])

  useEffect(() => {
    ;(async () => {
      try {
        const list = await loadList()
        // 只在本列表查询条件的样本里挑首张（没有条件时等于全量）
        const scoped = list.filter((s) => matchListFilters(s, filters))
        const firstPending = scoped.find((s) => s.review_status === 'pending')
        const id = sampleId || firstPending?.id || scoped[0]?.id
        if (id) {
          if (!sampleId) {
            const sp = writeListFilters(new URLSearchParams(), filters)
            sp.set('sample', id)
            navigate(`/projects/${projectId}/quick-review?${sp.toString()}`, {
              replace: true,
            })
          }
          await loadSample(id)
        }
      } catch (e) {
        message.error((e as Error).message)
      }
    })()
    // 条件来自地址栏，变化时由链接重新进入，不在此重跑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, sampleId, loadList, loadSample, navigate])

  /** 列表查询条件过滤后的样本（带状态条件时按条件判定范围） */
  const scopedSamples = useMemo(
    () => samples.filter((s) => matchListFilters(s, filters)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [samples, params],
  )

  const pendingCount = useMemo(
    () => scopedSamples.filter((s) => s.review_status === 'pending').length,
    [scopedSamples],
  )

  const inScope = useCallback(
    (s: Sample) =>
      (scope === 'all' || s.review_status === 'pending') &&
      matchListFilters(s, filters),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scope, params],
  )

  /** 快捷审核地址：始终带上列表查询条件与 sample */
  const quickUrl = useCallback(
    (id: string) => {
      const sp = writeListFilters(new URLSearchParams(), filters)
      sp.set('sample', id)
      return `/projects/${projectId}/quick-review?${sp.toString()}`
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectId, params],
  )

  const goSample = useCallback(
    (delta: number) => {
      const n = samples.length
      if (!n) return
      let start = samples.findIndex((s) => s.id === sample?.id)
      if (start < 0) start = 0
      // 在当前样本之后按方向找第一个落在范围内的样本（自动跳过范围外）
      for (let k = 1; k <= n; k += 1) {
        const cand = samples[(((start + delta * k) % n) + n) % n]
        if (inScope(cand)) {
          navigate(quickUrl(cand.id))
          return
        }
      }
      if (scope === 'pending') {
        message.info('没有其他待审图片了，可切换到「全部」继续翻看')
      }
    },
    [samples, sample, scope, inScope, navigate, quickUrl],
  )

  function switchScope(next: 'pending' | 'all') {
    setScope(next)
    if (next === 'pending' && sample && sample.review_status !== 'pending') {
      const firstPending = scopedSamples.find((s) => s.review_status === 'pending')
      if (firstPending) {
        navigate(quickUrl(firstPending.id))
      }
    }
  }

  const realObjects = useMemo(
    () => objects.filter((o) => o.id !== 'whole'),
    [objects],
  )

  function patchObject(id: string, patch: Partial<SampleObject>) {
    setObjects((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o)))
  }

  function addBoxFromRect(box: { x1: number; y1: number; x2: number; y2: number }) {
    const id = newId()
    const defaultName =
      labels[0] ||
      objects.find((o) => o.id !== 'whole' && (o.review_name || o.pred_name))
        ?.review_name ||
      objects.find((o) => o.id !== 'whole')?.pred_name ||
      ''
    const obj: SampleObject = {
      id,
      x1: box.x1,
      y1: box.y1,
      x2: box.x2,
      y2: box.y2,
      review_x1: box.x1,
      review_y1: box.y1,
      review_x2: box.x2,
      review_y2: box.y2,
      pred_name: '',
      review_name: defaultName,
      cls_topk_raw: [],
      source: 'manual',
      verdict: 'corrected',
    }
    setObjects((prev) => [...prev.filter((o) => o.id !== 'whole'), obj])
    setActiveId(id)
    setCreating(false)
    message.success('已新建框，改类后按 G 保存或 ⌘G 保存并下一张')
  }

  function startCreateMode() {
    setCreating(true)
    message.info('拖拽画框；Esc 取消')
  }

  function toPayloadObjects(list: SampleObject[]): ReviewObjectPayload[] {
    return list
      .filter((o) => o.id !== 'whole')
      .map((o) => ({
        id: o.id,
        pred_name: o.pred_name,
        review_name: o.review_name || o.pred_name,
        review_x1: o.review_x1 ?? o.x1,
        review_y1: o.review_y1 ?? o.y1,
        review_x2: o.review_x2 ?? o.x2,
        review_y2: o.review_y2 ?? o.y2,
        x1: o.x1,
        y1: o.y1,
        x2: o.x2,
        y2: o.y2,
        det_conf: o.det_conf,
        cls_conf: o.cls_conf,
        cls_topk_raw: o.cls_topk_raw,
        source: o.source || '',
        verdict: verdictFor(o),
      }))
  }

  const persistObjects = useCallback(
    async (nextObjects: SampleObject[]): Promise<boolean> => {
      if (!sample) return false
      const payloadObjects = toPayloadObjects(nextObjects)
      // 推送时就没有对象（图内无目标）：审核状态只能是「通过」（无框 = 认可空结果）或「已改」（删光了模型框）
      const origCount = Number(
        sample.orig_object_count ?? (sample.objects?.length || 0),
      )

      if (!payloadObjects.length) {
        const whole = nextObjects.find((o) => o.id === 'whole')
        const name = (whole?.review_name || whole?.pred_name || '').trim()
        if (name) {
          // 整图卡填了类名：按人工新增的整图结果（无框分类）保存
          payloadObjects.push({
            id: newId(),
            pred_name: '',
            review_name: name,
            verdict: 'corrected',
            source: 'manual',
            cls_topk_raw: [],
          })
        }
      }

      const anyFail = payloadObjects.some((o) => o.verdict === 'fail')
      const anyCorrected = payloadObjects.some((o) => o.verdict === 'corrected')
      const allPass =
        payloadObjects.length > 0 &&
        payloadObjects.every((o) => o.verdict === 'pass')
      // 与后端 quick_confirm/batch_confirm 同一口径：有驳回→不通过，有改动→已改，全通过→通过；
      // 无框保存：推送即无框→通过（保存即审核通过），曾推过框→已改（框被删光）
      const review_status = !payloadObjects.length
        ? origCount > 0
          ? 'corrected'
          : 'passed'
        : anyFail
          ? 'failed'
          : anyCorrected
            ? 'corrected'
            : allPass
              ? 'passed'
              : 'pending'

      setSaving(true)
      try {
        const saved = await api<Sample>(`/samples/${sample.id}/review`, {
          method: 'PUT',
          body: JSON.stringify({ review_status, objects: payloadObjects }),
        })
        setSample(saved)
        if (saved.objects?.length) {
          setObjects(saved.objects)
          setActiveId(saved.objects[0]?.id || null)
        } else {
          const whole: SampleObject = {
            id: 'whole',
            pred_name: '',
            review_name: '',
            cls_topk_raw: [],
            verdict: 'pending',
          }
          setObjects([whole])
          setActiveId('whole')
        }
        await loadList()
        return true
      } catch (e) {
        message.error((e as Error).message)
        return false
      } finally {
        setSaving(false)
      }
    },
    [sample, loadList],
  )

  const saveReview = useCallback(async (): Promise<boolean> => {
    return persistObjects(objects)
  }, [persistObjects, objects])

  async function removeObject(id: string) {
    if (id === 'whole') {
      message.info('整图卡无需删除，可直接改类')
      return
    }
    const next = objects.filter((o) => o.id !== id)
    const known = (sample?.objects || []).some((x) => x.id === id)
    if (!known) {
      setObjects(next.length ? next : [])
      setActiveId((prev) => {
        if (prev !== id) return prev
        const rest = next.filter((o) => o.id !== 'whole')
        return rest[0]?.id || null
      })
      message.success('已删除')
      return
    }
    const ok = await persistObjects(next)
    if (ok) message.success('已删除')
  }

  /** 恢复被删的框：复用原 id、预测字段与置信度，坐标回到删除前的审核位置 */
  async function restoreDeleted(d: DeletedObject) {
    const pred = (d.bbox || []).map((v) => (v == null ? undefined : Number(v)))
    const rev = (d.review_bbox || d.bbox || []).map((v) =>
      v == null ? undefined : Number(v),
    )
    const obj: SampleObject = {
      id: d.id,
      x1: pred[0],
      y1: pred[1],
      x2: pred[2],
      y2: pred[3],
      pred_name: d.pred_name || d.name,
      review_name:
        deletedNames[d.id] || d.name || d.review_name || d.pred_name,
      review_x1: rev[0],
      review_y1: rev[1],
      review_x2: rev[2],
      review_y2: rev[3],
      det_conf: d.det_conf ?? undefined,
      cls_conf: d.cls_conf ?? undefined,
      cls_topk_raw: d.cls_topk_raw || [],
      // 留痕只收模型框；旧记录 source 为空时按模型恢复
      source: (d.source as SampleObject['source']) || 'model',
      verdict: (d.verdict as SampleObject['verdict']) || 'corrected',
    }
    const next = [...objects, obj]
    const ok = await persistObjects(next)
    if (ok) {
      setActiveId(obj.id)
      message.success('已恢复')
    }
  }

  const saveAndNext = useCallback(async () => {
    const ok = await saveReview()
    if (!ok) return
    message.success('已保存')
    goSample(1)
  }, [saveReview, goSample])

  const saveCurrent = useCallback(async () => {
    const ok = await saveReview()
    if (!ok) return
    message.success('已保存')
  }, [saveReview])

  /** 追加一个与来源类型、坐标完全一致的新框（人工新增：pred_name 为空） */
  const appendExactCopy = useCallback(
    (
      box: { x1: number; y1: number; x2: number; y2: number },
      name: string,
      source: 'pre_anno' | 'box_copy',
    ) => {
      const nextId = newId()
      const obj: SampleObject = {
        id: nextId,
        x1: box.x1,
        y1: box.y1,
        x2: box.x2,
        y2: box.y2,
        review_x1: box.x1,
        review_y1: box.y1,
        review_x2: box.x2,
        review_y2: box.y2,
        pred_name: '',
        review_name: name,
        cls_topk_raw: [],
        source,
        verdict: 'corrected',
      }
      setObjects((prev) => [...prev.filter((o) => o.id !== 'whole'), obj])
      setActiveId(nextId)
      setPreIndex(null)
      setCreating(false)
      message.success('已复制为新框（类型与位置完全一致），按 G 保存')
    },
    [],
  )

  const duplicateObject = useCallback(
    (id: string) => {
      const src = objects.find((o) => o.id === id)
      if (!src || id === 'whole') {
        message.info('请先选中一个框再复制')
        return
      }
      appendExactCopy(
        {
          x1: Number(src.review_x1 ?? src.x1 ?? 0),
          y1: Number(src.review_y1 ?? src.y1 ?? 0),
          x2: Number(src.review_x2 ?? src.x2 ?? 0),
          y2: Number(src.review_y2 ?? src.y2 ?? 0),
        },
        src.review_name || src.pred_name || labels[0] || '',
        'box_copy',
      )
    },
    [objects, project, appendExactCopy],
  )

  /** 复制选中的预标注为新框（预标注只读，复制后可改/可保存） */
  const copyPreAnno = useCallback(
    (idx: number) => {
      const pa = (sample?.pre_annos || [])[idx]
      const bb = pa?.bbox || []
      const nums = [0, 1, 2, 3].map((i) => Number(bb[i]))
      if (!pa || nums.some((n) => !Number.isFinite(n))) {
        message.error('该预标注坐标无效，无法复制')
        return
      }
      appendExactCopy(
        { x1: nums[0], y1: nums[1], x2: nums[2], y2: nums[3] },
        (pa.name || '').trim() || labels[0] || '',
        'pre_anno',
      )
    },
    [sample, project, appendExactCopy],
  )

  /** ⌘D / 复制框：优先复制选中的预标注，其次复制选中的推理框 */
  const copySelected = useCallback(() => {
    if (preIndex != null) copyPreAnno(preIndex)
    else duplicateObject(activeId || '')
  }, [preIndex, copyPreAnno, duplicateObject, activeId])

  async function confirmOne(o: SampleObject) {
    if (!sample) return
    if (o.id === 'whole') {
      // 无框样本的整图卡：确认即保存，无框时记为审核通过
      const ok = await saveReview()
      if (ok) message.success('已确认：本图无框，记为审核通过')
      return
    }
    const known = (sample.objects || []).some((x) => x.id === o.id)
    if (!known) {
      const ok = await saveReview()
      if (ok) message.success('已保存')
      return
    }
    setSaving(true)
    try {
      const saved = await api<Sample>(`/samples/${sample.id}/quick-confirm`, {
        method: 'POST',
        body: JSON.stringify({
          items: [
            {
              object_id: o.id,
              name: o.review_name || o.pred_name,
              verdict: 'pass',
            },
          ],
        }),
      })
      setSample(saved)
      setObjects(saved.objects || [])
      message.success('已确认')
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (largeOpen) return
      const typing = isTypingTarget(e.target)

      if ((e.metaKey || e.ctrlKey) && (e.key === 'd' || e.key === 'D')) {
        e.preventDefault()
        copySelected()
        return
      }

      if ((e.metaKey || e.ctrlKey) && (e.key === 'g' || e.key === 'G')) {
        e.preventDefault()
        if (!saving) void saveAndNext()
        return
      }

      if (e.key === 'Escape') {
        if (creating) {
          setCreating(false)
          message.info('已取消画框')
        }
        return
      }

      if (typing) return

      const k = e.key.toLowerCase()
      if (k === 'h') {
        e.preventDefault()
        setShowBoxes((v) => !v)
        return
      }
      if (k === 'l') {
        e.preventDefault()
        setShowLabels((v) => !v)
        return
      }
      if (k === 'w') {
        e.preventDefault()
        startCreateMode()
        return
      }
      if (k === 'g') {
        e.preventDefault()
        if (!saving) void saveCurrent()
        return
      }
      if (k === 'a' || e.key === 'ArrowLeft') {
        setCreating(false)
        goSample(-1)
      }
      if (k === 'd' || e.key === 'ArrowRight') {
        setCreating(false)
        goSample(1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [goSample, largeOpen, creating, saving, saveAndNext, saveCurrent, copySelected])

  // 缩放快捷键：+ / = 放大，- 缩小，0 复位（大图弹层打开时禁用）
  useZoomShortcuts(zoom, setZoom, !largeOpen)

  const active = objects.find((o) => o.id === activeId) || null
  /** 下拉类目：项目 labels 自动并集数据中出现的类，避免缺类 */
  const labels = project?.labels_all?.length
    ? project.labels_all
    : project?.labels || []
  const objIndex = objects.findIndex((o) => o.id === activeId)
  const fileLabel = sampleFileLabel(sample)
  const imgFilter = imageFilter(prefs)
  const boxPx = BOX_WEIGHT_PX[prefs.boxWeight]

  return (
    <div className="page-fill">
      <Space style={{ marginBottom: 8 }} wrap>
        <Link to={withListFilters(`/projects/${projectId}`, filters)}>← 样本</Link>
        <Typography.Title level={4} style={{ margin: 0 }}>
          快速审核 · {project?.name || ''}
        </Typography.Title>
        {sample ? (
          <Tag color={REVIEW_STATUS_COLOR[sample.review_status] || undefined}>
            本图状态：{REVIEW_STATUS_LABEL[sample.review_status] || sample.review_status}
          </Tag>
        ) : null}
        <Segmented
          size="small"
          value={scope}
          onChange={(v) => switchScope(v as 'pending' | 'all')}
          options={[
            { label: `待审 ${pendingCount}`, value: 'pending' },
            { label: `全部 ${scopedSamples.length}`, value: 'all' },
          ]}
        />
        {preIndex != null && sample?.pre_annos?.[preIndex] ? (
          <Tag color="blue">
            已选预标注：{sample.pre_annos[preIndex].name || '未命名'}（⌘D 复制）
          </Tag>
        ) : null}
        {fileLabel ? (
          <Typography.Text
            strong
            style={{ maxWidth: 480 }}
            ellipsis={{ tooltip: fileLabel }}
          >
            {fileLabel}
          </Typography.Text>
        ) : null}
      </Space>
      <Space style={{ marginBottom: 8 }} wrap>
        <Button onClick={() => goSample(-1)}>上一张 (A)</Button>
        <Button onClick={() => goSample(1)}>下一张 (D)</Button>
        <Button type={creating ? 'primary' : 'default'} onClick={startCreateMode}>
          新建框 (W)
        </Button>
        <Button
          disabled={!(preIndex != null || (activeId && activeId !== 'whole'))}
          onClick={() => copySelected()}
          title="复制选中的框或预标注：类型与位置完全一致（预标注复制后成为可编辑的审核框）"
        >
          复制框 (⌘D)
        </Button>
        <Button loading={saving} onClick={() => void saveCurrent()}>
          保存 (G)
        </Button>
        <Button loading={saving} onClick={() => void saveAndNext()}>
          保存并下一张 (⌘G)
        </Button>
        <Popconfirm
          title="复原为初始状态？"
          description="将丢弃本图全部人工修改（改类、移动、删框、新增），恢复推送时的推理结果与预标注。"
          okText="复原"
          okButtonProps={{ danger: true }}
          cancelText="取消"
          onConfirm={() => void resetReview()}
        >
          <Button danger loading={saving} disabled={!sample}>
            复原
          </Button>
        </Popconfirm>
        {sample && (
          <Link
            to={withListFilters(`/projects/${projectId}/samples/${sample.id}`, filters)}
          >
            详细审核
          </Link>
        )}
      </Space>
      <Space style={{ marginBottom: 12 }} wrap>
        <Button type={showBoxes ? 'default' : 'primary'} onClick={() => setShowBoxes((v) => !v)}>
          {showBoxes ? '隐藏框 (H)' : '显示框 (H)'}
        </Button>
        <Button type={showLabels ? 'default' : 'primary'} onClick={() => setShowLabels((v) => !v)}>
          {showLabels ? '隐藏标签 (L)' : '显示标签 (L)'}
        </Button>
        <Button
          type={showPreAnnos ? 'default' : 'primary'}
          onClick={() => setShowPreAnnos((v) => !v)}
        >
          {showPreAnnos ? '隐藏预标注' : '显示预标注'}
        </Button>
        <Button
          type={prefs.showConf ? 'primary' : 'default'}
          onClick={() => patch({ showConf: !prefs.showConf })}
          title="显示/隐藏每个框的检测与分类置信度（对照阈值）"
        >
          {prefs.showConf ? '隐藏阈值' : '显示阈值'}
        </Button>
        <Button.Group size="small">
          <Button onClick={() => setZoom((z) => clampZoom(z / ZOOM_STEP))}>-</Button>
          <Button onClick={() => setZoom(1)} style={{ minWidth: 64 }}>
            {Math.round(zoom * 100)}%
          </Button>
          <Button onClick={() => setZoom((z) => clampZoom(z * ZOOM_STEP))}>+</Button>
        </Button.Group>
        <ViewPrefsButton prefs={prefs} onChange={patch} onReset={reset} />
      </Space>

      <div className="quick-layout">
        <div className="panel">
          <div className="panel-body" style={{ padding: 0 }}>
            {sample && (
              <ImageBoxes
                image={sample.image}
                objects={realObjects}
                preAnnos={sample.pre_annos || []}
                activeId={activeId}
                activePreIndex={preIndex}
                onSelect={(id) => {
                  setPreIndex(null)
                  setActiveId(id)
                }}
                onSelectPreAnno={(idx) => {
                  setPreIndex(idx)
                  setActiveId(null)
                }}
                editable
                creating={creating}
                showBoxes={showBoxes}
                showLabels={showLabels}
                showPreAnnos={showPreAnnos}
                showConf={prefs.showConf}
                zoom={zoom}
                onZoomChange={setZoom}
                boxWidth={boxPx}
                imageFilter={imgFilter}
                onCreateBox={addBoxFromRect}
                onDeleteBox={(id) => void removeObject(id)}
                onBoxChange={(id, next) => {
                  setObjects((prev) =>
                    prev.map((o) =>
                      o.id === id
                        ? {
                            ...o,
                            review_x1: next.x1,
                            review_y1: next.y1,
                            review_x2: next.x2,
                            review_y2: next.y2,
                          }
                        : o,
                    ),
                  )
                }}
              />
            )}
          </div>
        </div>
        <div className="panel">
          <div className="panel-body">
            <div className="crop-grid">
              {objects.map((o) => (
                <CropCard
                  key={o.id}
                  object={o}
                  image={sample?.image || {}}
                  labels={labels}
                  active={o.id === activeId}
                  imageFilter={imgFilter}
                  showConf={prefs.showConf}
                  onSelect={() => {
                    setPreIndex(null)
                    setActiveId(o.id)
                  }}
                  onChangeName={(name) => patchObject(o.id, { review_name: name })}
                  onConfirm={() => void confirmOne(o)}
                  onDelete={
                    o.id === 'whole' ? undefined : () => void removeObject(o.id)
                  }
                  onOpenLarge={() => {
                    setPreIndex(null)
                    setActiveId(o.id)
                    setLargeOpen(true)
                  }}
                />
              ))}
              {(sample?.deleted_objects || []).map((d) => {
                const o = deletedToObject(d, deletedNames[d.id])
                return (
                  <CropCard
                    key={d.id}
                    object={o}
                    image={sample?.image || {}}
                    labels={labels}
                    active={false}
                    deleted
                    statusTag={{ text: '删除', color: 'red' }}
                    imageFilter={imgFilter}
                    showConf={prefs.showConf}
                    onChangeName={(name) =>
                      setDeletedNames((m) => ({ ...m, [d.id]: name }))
                    }
                    onRestore={() => void restoreDeleted(d)}
                    onOpenLarge={() => {
                      setPreIndex(null)
                      setLargeSingle(o)
                      setLargeOpen(true)
                    }}
                  />
                )
              })}
            </div>
          </div>
        </div>
      </div>

      <LargeImageModal
        open={largeOpen}
        onClose={() => {
          setLargeOpen(false)
          setLargeSingle(null)
        }}
        image={sample?.image || {}}
        object={largeSingle ?? active}
        objects={largeSingle ? [largeSingle] : objects}
        preAnnos={sample?.pre_annos || []}
        showPreAnnos={showPreAnnos}
        showConf={prefs.showConf}
        boxWidth={boxPx}
        imageFilter={imgFilter}
        onPrev={() => {
          setLargeSingle(null)
          if (!objects.length) return
          const i = (objIndex - 1 + objects.length) % objects.length
          setActiveId(objects[i].id)
        }}
        onNext={() => {
          setLargeSingle(null)
          if (!objects.length) return
          const i = (objIndex + 1) % objects.length
          setActiveId(objects[i].id)
        }}
      />
    </div>
  )
}
