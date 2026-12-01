import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Button,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Space,
  Tag,
  Typography,
  message,
} from 'antd'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import ImageBoxes, { ZOOM_STEP, clampZoom } from '../components/ImageBoxes'
import ViewPrefsButton from '../components/ViewPrefsButton'
import { useZoomShortcuts } from '../hooks/useZoomShortcuts'
import { BOX_WEIGHT_PX, imageFilter, useViewPrefs } from '../hooks/useViewPrefs'
import { matchListFilters, readListFilters, withListFilters } from '../listFilters'
import { sampleFileLabel } from '../sampleDisplay'
import { verdictForFinal } from '../reviewVerdict'
import {
  Project,
  REVIEW_STATUS_COLOR,
  REVIEW_STATUS_LABEL,
  ReviewStatus,
  SOURCE_LABEL,
  Sample,
  SampleObject,
  VERDICT_LABEL,
  Verdict,
} from '../types'

function newId() {
  return crypto.randomUUID()
}

function isTypingTarget(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false
  const tag = el.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (el.isContentEditable) return true
  return Boolean(el.closest('.ant-select-dropdown, .ant-input, .ant-select'))
}

export default function DetailReviewPage() {
  const { projectId = '', sampleId = '' } = useParams()
  const navigate = useNavigate()
  /** 列表查询条件随链接带入：上一张/下一张只在本列表范围内走 */
  const [params] = useSearchParams()
  const filters = readListFilters(params)
  const [project, setProject] = useState<Project | null>(null)
  const [sample, setSample] = useState<Sample | null>(null)
  const [samples, setSamples] = useState<Sample[]>([])
  const [objects, setObjects] = useState<SampleObject[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [status, setStatus] = useState<ReviewStatus>('corrected')
  const [saving, setSaving] = useState(false)
  const [showBoxes, setShowBoxes] = useState(true)
  const [showLabels, setShowLabels] = useState(true)
  const [showPreAnnos, setShowPreAnnos] = useState(true)
  const [zoom, setZoom] = useState(1)
  const { prefs, patch, reset } = useViewPrefs()

  async function load() {
    try {
      const [p, s, list] = await Promise.all([
        api<Project>(`/projects/${projectId}`),
        api<Sample>(`/samples/${sampleId}`),
        api<{ items: Sample[] }>(`/projects/${projectId}/samples`),
      ])
      setProject(p)
      setSample(s)
      setSamples(list.items || [])
      setObjects(s.objects || [])
      setStatus((s.review_status as ReviewStatus) || 'pending')
      setActiveId(s.objects?.[0]?.id || null)
    } catch (e) {
      message.error((e as Error).message)
    }
  }

  useEffect(() => {
    load()
  }, [projectId, sampleId])

  const active = useMemo(
    () => objects.find((o) => o.id === activeId) || null,
    [objects, activeId],
  )

  function updateActive(patch: Partial<SampleObject>) {
    if (!activeId) return
    setObjects((prev) =>
      prev.map((o) => (o.id === activeId ? { ...o, ...patch } : o)),
    )
  }

  function addBox() {
    const id = newId()
    const obj: SampleObject = {
      id,
      x1: 20,
      y1: 20,
      x2: 120,
      y2: 120,
      review_x1: 20,
      review_y1: 20,
      review_x2: 120,
      review_y2: 120,
      pred_name: '',
      review_name: labels[0] || 'new',
      cls_topk_raw: [],
      source: 'manual',
      verdict: 'corrected',
    }
    setObjects((prev) => [...prev, obj])
    setActiveId(id)
  }

  function removeObject(id: string) {
    setObjects((prev) => {
      const next = prev.filter((o) => o.id !== id)
      setActiveId((cur) => {
        if (cur !== id) return cur
        return next[0]?.id || null
      })
      return next
    })
  }

  function removeActive() {
    if (!activeId) return
    removeObject(activeId)
  }

  // 复制选中框为新框：类名与坐标与来源完全一致，标记为人工新增
  function duplicateActive() {
    if (!active) {
      message.info('请先选中一个框再复制')
      return
    }
    const x1 = Number(active.review_x1 ?? active.x1 ?? 0)
    const y1 = Number(active.review_y1 ?? active.y1 ?? 0)
    const x2 = Number(active.review_x2 ?? active.x2 ?? 0)
    const y2 = Number(active.review_y2 ?? active.y2 ?? 0)
    const id = newId()
    const obj: SampleObject = {
      id,
      x1,
      y1,
      x2,
      y2,
      review_x1: x1,
      review_y1: y1,
      review_x2: x2,
      review_y2: y2,
      pred_name: '',
      review_name:
        active.review_name || active.pred_name || labels[0] || '',
      cls_topk_raw: [],
      source: 'box_copy',
      verdict: 'corrected',
    }
    setObjects((prev) => [...prev, obj])
    setActiveId(id)
    message.success('已复制为新框（类名与位置完全一致），保存后生效')
  }

  async function save() {
    setSaving(true)
    try {
      const saved = await api<Sample>(`/samples/${sampleId}/review`, {
        method: 'PUT',
        body: JSON.stringify({
          review_status: status,
          objects: objects.map((o) => ({
            id: o.id,
            pred_name: o.pred_name,
            review_name: o.review_name,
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
            verdict:
              status === 'pending'
                ? o.verdict || 'pending'
                : verdictForFinal(o),
          })),
        }),
      })
      setSample(saved)
      setObjects(saved.objects || [])
      message.success('已保存')
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  // 复原：丢弃人工审核痕迹，回到推送时的推理结果与预标注
  async function resetReview() {
    if (!sample) return
    setSaving(true)
    try {
      const saved = await api<
        Sample & { reset_from_snapshot?: boolean; snapshot_missing?: number }
      >(`/samples/${sample.id}/reset`, { method: 'POST' })
      setSample(saved)
      setObjects(saved.objects || [])
      setActiveId(null)
      const missing = saved.snapshot_missing || 0
      if (missing > 0) {
        message.warning(
          `已复原，但历史快照缺少 ${missing} 个框，无法还原被删的框；建议重新推送该图`,
        )
      } else if (saved.reset_from_snapshot === false) {
        message.success('已重置：历史样本无快照，已按当前推理结果回退')
      } else {
        message.success('已重置为推送初始状态')
      }
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  /** 下拉类目：项目 labels 自动并集数据中出现的类，避免缺类 */
  const labels = project?.labels_all?.length
    ? project.labels_all
    : project?.labels || []
  const labelOptions = labels.map((l) => ({ value: l, label: l }))
  const fileLabel = sampleFileLabel(sample)

  /** 上一张/下一张：按列表查询条件过滤后的顺序循环（不自动保存） */
  const goSample = useCallback(
    (delta: number) => {
      const list = samples.filter((s) => matchListFilters(s, filters))
      const n = list.length
      if (!n) return
      let start = list.findIndex((s) => s.id === sampleId)
      if (start < 0) start = 0
      for (let k = 1; k <= n; k += 1) {
        const cand = list[(((start + delta * k) % n) + n) % n]
        if (cand.id !== sampleId) {
          navigate(
            withListFilters(`/projects/${projectId}/samples/${cand.id}`, filters),
          )
          return
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [samples, sampleId, navigate, projectId, params],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'd' || e.key === 'D')) {
        e.preventDefault()
        duplicateActive()
        return
      }
      if (isTypingTarget(e.target)) return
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
      if (k === 'a' || e.key === 'ArrowLeft') {
        e.preventDefault()
        goSample(-1)
        return
      }
      if (k === 'd' || e.key === 'ArrowRight') {
        e.preventDefault()
        goSample(1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, project, goSample])

  // 缩放快捷键：+ / = 放大，- 缩小，0 复位
  useZoomShortcuts(zoom, setZoom)

  return (
    <div className="page-fill">
      <Space style={{ marginBottom: 12 }} wrap>
        <Link to={withListFilters(`/projects/${projectId}`, filters)}>
          ← 样本
        </Link>
        <Typography.Text>
          详细审核
          {fileLabel ? (
            <>
              {' · '}
              <Typography.Text
                strong
                style={{ maxWidth: 420 }}
                ellipsis={{ tooltip: fileLabel }}
              >
                {fileLabel}
              </Typography.Text>
            </>
          ) : null}
        </Typography.Text>
        <Tag color={REVIEW_STATUS_COLOR[status]}>
          本图状态：{REVIEW_STATUS_LABEL[status] || status}
        </Tag>
        <Link
          to={withListFilters(
            `/projects/${projectId}/quick-review?sample=${sampleId}`,
            filters,
          )}
        >
          快速审核
        </Link>
        <Button onClick={() => goSample(-1)}>上一张 (A)</Button>
        <Button onClick={() => goSample(1)}>下一张 (D)</Button>
        <Select
          style={{ width: 120 }}
          value={status}
          onChange={setStatus}
          options={(Object.keys(REVIEW_STATUS_LABEL) as ReviewStatus[]).map((k) => ({
            value: k,
            label: REVIEW_STATUS_LABEL[k],
          }))}
        />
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
        <Button type="primary" loading={saving} onClick={save}>
          保存
        </Button>
        <Popconfirm
          title="重置为初始状态？"
          description="将丢弃本样本全部人工修改（改类、移动、删框、新增），恢复推送时的推理结果与预标注。"
          okText="重置"
          okButtonProps={{ danger: true }}
          cancelText="取消"
          onConfirm={() => void resetReview()}
        >
          <Button danger loading={saving}>
            重置复原
          </Button>
        </Popconfirm>
      </Space>

      <div className="review-layout">
        <div className="panel">
          <div className="panel-body" style={{ padding: 0 }}>
            {sample && (
              <ImageBoxes
                image={sample.image}
                objects={objects}
                preAnnos={sample.pre_annos || []}
                activeId={activeId}
                onSelect={setActiveId}
                editable
                showBoxes={showBoxes}
                showLabels={showLabels}
                showPreAnnos={showPreAnnos}
                showConf={prefs.showConf}
                zoom={zoom}
                onZoomChange={setZoom}
                boxWidth={BOX_WEIGHT_PX[prefs.boxWeight]}
                imageFilter={imageFilter(prefs)}
                onDeleteBox={removeObject}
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
            <Space style={{ marginBottom: 12 }}>
              <Button onClick={addBox}>新增框</Button>
              <Button disabled={!activeId} onClick={duplicateActive}>
                复制框 (⌘D)
              </Button>
              <Button danger disabled={!activeId} onClick={removeActive}>
                删除框
              </Button>
            </Space>
            {!active ? (
              <Typography.Text type="secondary">选择一个框</Typography.Text>
            ) : (
              <>
                <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
                  预测类：{active.pred_name || '—'}
                  {prefs.showConf && active.det_conf != null
                    ? ` · det ${active.det_conf}`
                    : ''}
                  {prefs.showConf && active.cls_conf != null
                    ? ` · cls ${active.cls_conf}`
                    : ''}
                  {` · 来源：${SOURCE_LABEL[active.source || 'unknown'] || '未记录'}`}
                </Typography.Paragraph>
                <Typography.Text>审核类名</Typography.Text>
                <Select
                  style={{ width: '100%', margin: '6px 0 12px' }}
                  showSearch
                  value={active.review_name || undefined}
                  onChange={(v) => updateActive({ review_name: v, verdict: 'corrected' })}
                  options={
                    labelOptions.length
                      ? labelOptions
                      : active.review_name
                        ? [{ value: active.review_name, label: active.review_name }]
                        : []
                  }
                  dropdownRender={(menu) => (
                    <>
                      {menu}
                      <div style={{ padding: 8 }}>
                        <Input
                          placeholder="自定义类名回车"
                          onPressEnter={(e) => {
                            const v = (e.target as HTMLInputElement).value.trim()
                            if (v) updateActive({ review_name: v, verdict: 'corrected' })
                          }}
                        />
                      </div>
                    </>
                  )}
                />
                <Typography.Text>判定</Typography.Text>
                <Select
                  style={{ width: '100%', margin: '6px 0 12px' }}
                  value={(active.verdict as Verdict) || 'pending'}
                  onChange={(v) => updateActive({ verdict: v })}
                  options={(Object.keys(VERDICT_LABEL) as Verdict[]).map((k) => ({
                    value: k,
                    label: VERDICT_LABEL[k],
                  }))}
                />
                <Typography.Text>框坐标</Typography.Text>
                <Space wrap style={{ marginTop: 6, marginBottom: 12 }}>
                  {(['review_x1', 'review_y1', 'review_x2', 'review_y2'] as const).map(
                    (key) => (
                      <InputNumber
                        key={key}
                        value={Number(active[key] ?? active[key.replace('review_', '') as 'x1'])}
                        onChange={(v) => updateActive({ [key]: v ?? 0 })}
                      />
                    ),
                  )}
                </Space>
                <Typography.Title level={5}>原始 top-k</Typography.Title>
                <ul style={{ paddingLeft: 18, margin: 0 }}>
                  {(active.cls_topk_raw || []).map((t, i) => (
                    <li key={`${t.name}-${i}`}>
                      {t.name} · {Number(t.conf).toFixed(4)}
                    </li>
                  ))}
                  {!active.cls_topk_raw?.length && (
                    <li>
                      <Typography.Text type="secondary">无</Typography.Text>
                    </li>
                  )}
                </ul>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
