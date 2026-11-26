import { useEffect, useMemo, useState } from 'react'
import {
  Button,
  Input,
  InputNumber,
  Select,
  Space,
  Typography,
  message,
} from 'antd'
import { Link, useParams } from 'react-router-dom'
import { api } from '../api/client'
import ImageBoxes from '../components/ImageBoxes'
import {
  Project,
  REVIEW_STATUS_LABEL,
  ReviewStatus,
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
  const [project, setProject] = useState<Project | null>(null)
  const [sample, setSample] = useState<Sample | null>(null)
  const [objects, setObjects] = useState<SampleObject[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [status, setStatus] = useState<ReviewStatus>('corrected')
  const [saving, setSaving] = useState(false)
  const [showBoxes, setShowBoxes] = useState(true)
  const [showLabels, setShowLabels] = useState(true)

  async function load() {
    try {
      const [p, s] = await Promise.all([
        api<Project>(`/projects/${projectId}`),
        api<Sample>(`/samples/${sampleId}`),
      ])
      setProject(p)
      setSample(s)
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
      review_name: project?.labels?.[0] || 'new',
      cls_topk_raw: [],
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
            verdict:
              o.review_name && o.pred_name && o.review_name !== o.pred_name
                ? 'corrected'
                : o.verdict || 'pass',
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

  const labelOptions = (project?.labels || []).map((l) => ({ value: l, label: l }))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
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
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div>
      <Space style={{ marginBottom: 12 }} wrap>
        <Link to={`/projects/${projectId}`}>← 样本</Link>
        <Typography.Text>
          详细审核 · {sampleId.slice(0, 8)}…
        </Typography.Text>
        <Link to={`/projects/${projectId}/quick-review?sample=${sampleId}`}>
          快速审核
        </Link>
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
        <Button type="primary" loading={saving} onClick={save}>
          保存
        </Button>
      </Space>

      <div className="review-layout">
        <div className="panel">
          <div className="panel-body" style={{ padding: 0 }}>
            {sample && (
              <ImageBoxes
                image={sample.image}
                objects={objects}
                activeId={activeId}
                onSelect={setActiveId}
                editable
                showBoxes={showBoxes}
                showLabels={showLabels}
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
                  {active.det_conf != null ? ` · det ${active.det_conf}` : ''}
                  {active.cls_conf != null ? ` · cls ${active.cls_conf}` : ''}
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
