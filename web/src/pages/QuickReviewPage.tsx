import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Space, Typography, message } from 'antd'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import CropCard from '../components/CropCard'
import ImageBoxes from '../components/ImageBoxes'
import LargeImageModal from '../components/LargeImageModal'
import { Project, Sample, SampleObject } from '../types'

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
  const [largeOpen, setLargeOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [creating, setCreating] = useState(false)
  const [showBoxes, setShowBoxes] = useState(true)
  const [showLabels, setShowLabels] = useState(true)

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

  const loadSample = useCallback(async (id: string) => {
    const s = await api<Sample>(`/samples/${id}`)
    setSample(s)
    setCreating(false)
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

  useEffect(() => {
    ;(async () => {
      try {
        const list = await loadList()
        const id = sampleId || list[0]?.id
        if (id) {
          if (!sampleId) {
            navigate(`/projects/${projectId}/quick-review?sample=${id}`, { replace: true })
          }
          await loadSample(id)
        }
      } catch (e) {
        message.error((e as Error).message)
      }
    })()
  }, [projectId, sampleId, loadList, loadSample, navigate])

  const index = useMemo(
    () => samples.findIndex((s) => s.id === sample?.id),
    [samples, sample],
  )

  const goSample = useCallback(
    (delta: number) => {
      if (!samples.length || index < 0) return
      const next = samples[(index + delta + samples.length) % samples.length]
      navigate(`/projects/${projectId}/quick-review?sample=${next.id}`)
    },
    [samples, index, navigate, projectId],
  )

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
      project?.labels?.[0] ||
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
      verdict: 'corrected',
    }
    setObjects((prev) => [...prev.filter((o) => o.id !== 'whole'), obj])
    setActiveId(id)
    setCreating(false)
    message.success('已新建框，可改类后 ⌘G 保存')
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
        verdict:
          o.review_name && o.pred_name && o.review_name !== o.pred_name
            ? 'corrected'
            : !o.pred_name
              ? 'corrected'
              : o.verdict || 'pass',
      }))
  }

  const persistObjects = useCallback(
    async (
      nextObjects: SampleObject[],
      opts?: { allowEmpty?: boolean },
    ): Promise<boolean> => {
      if (!sample) return false
      const allowEmpty = Boolean(opts?.allowEmpty)
      const payloadObjects = toPayloadObjects(nextObjects)

      if (!payloadObjects.length) {
        if (!allowEmpty) {
          const whole = nextObjects.find((o) => o.id === 'whole')
          const name = (whole?.review_name || whole?.pred_name || '').trim()
          if (!name) {
            message.warning('无框可保存，请先 C 画框或填写类名')
            return false
          }
          payloadObjects.push({
            id: newId(),
            pred_name: '',
            review_name: name,
            verdict: 'corrected',
            cls_topk_raw: [],
          })
        }
      }

      const anyCorrected = payloadObjects.some((o) => o.verdict === 'corrected')
      const allPass =
        payloadObjects.length > 0 &&
        payloadObjects.every((o) => o.verdict === 'pass')
      const review_status = !payloadObjects.length
        ? 'corrected'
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
    return persistObjects(objects, { allowEmpty: false })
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
    const ok = await persistObjects(next, { allowEmpty: true })
    if (ok) message.success('已删除')
  }

  const saveAndNext = useCallback(async () => {
    const ok = await saveReview()
    if (!ok) return
    message.success('已保存')
    goSample(1)
  }, [saveReview, goSample])

  async function confirmOne(o: SampleObject) {
    if (!sample || o.id === 'whole') {
      message.info('请先推送含对象的样本，或 C 新建框后 ⌘G 保存')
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

  async function confirmAll() {
    if (!sample) return
    const knownIds = new Set((sample.objects || []).map((o) => o.id))
    const hasNew = realObjects.some((o) => !knownIds.has(o.id))
    if (hasNew) {
      const ok = await saveReview()
      if (ok) message.success('已保存新建框')
      return
    }
    const items = realObjects.map((o) => ({
      object_id: o.id,
      name: o.review_name || o.pred_name,
      verdict: 'pass' as const,
    }))
    if (!items.length) {
      message.warning('无对象可确认')
      return
    }
    setSaving(true)
    try {
      const saved = await api<Sample>(`/samples/${sample.id}/quick-confirm`, {
        method: 'POST',
        body: JSON.stringify({ items }),
      })
      setSample(saved)
      setObjects(saved.objects || [])
      message.success('已批量确认')
      await loadList()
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
      if (k === 'c') {
        e.preventDefault()
        startCreateMode()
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
  }, [goSample, largeOpen, creating, saving, saveAndNext])

  const active = objects.find((o) => o.id === activeId) || null
  const objIndex = objects.findIndex((o) => o.id === activeId)

  return (
    <div>
      <Space style={{ marginBottom: 12 }} wrap>
        <Link to={`/projects/${projectId}`}>← 样本</Link>
        <Typography.Title level={4} style={{ margin: 0 }}>
          快速审核 · {project?.name || ''}
        </Typography.Title>
        <Button onClick={() => goSample(-1)}>上一张 (A)</Button>
        <Button onClick={() => goSample(1)}>下一张 (D)</Button>
        <Button type={creating ? 'primary' : 'default'} onClick={startCreateMode}>
          新建框 (C)
        </Button>
        <Button type={showBoxes ? 'default' : 'primary'} onClick={() => setShowBoxes((v) => !v)}>
          {showBoxes ? '隐藏框 (H)' : '显示框 (H)'}
        </Button>
        <Button type={showLabels ? 'default' : 'primary'} onClick={() => setShowLabels((v) => !v)}>
          {showLabels ? '隐藏标签 (L)' : '显示标签 (L)'}
        </Button>
        <Button loading={saving} onClick={() => void saveAndNext()}>
          保存并下一张 (⌘G)
        </Button>
        {sample && (
          <Link to={`/projects/${projectId}/samples/${sample.id}`}>详细审核</Link>
        )}
        <Button type="primary" loading={saving} onClick={() => void confirmAll()}>
          全部确认类
        </Button>
      </Space>

      <div className="quick-layout">
        <div className="panel">
          <div className="panel-body" style={{ padding: 0 }}>
            {sample && (
              <ImageBoxes
                image={sample.image}
                objects={realObjects}
                activeId={activeId}
                onSelect={setActiveId}
                editable
                creating={creating}
                showBoxes={showBoxes}
                showLabels={showLabels}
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
                  labels={project?.labels || []}
                  active={o.id === activeId}
                  onSelect={() => setActiveId(o.id)}
                  onChangeName={(name) => patchObject(o.id, { review_name: name })}
                  onConfirm={() => void confirmOne(o)}
                  onDelete={
                    o.id === 'whole' ? undefined : () => void removeObject(o.id)
                  }
                  onOpenLarge={() => {
                    setActiveId(o.id)
                    setLargeOpen(true)
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      <LargeImageModal
        open={largeOpen}
        onClose={() => setLargeOpen(false)}
        image={sample?.image || {}}
        object={active}
        objects={objects}
        onPrev={() => {
          if (!objects.length) return
          const i = (objIndex - 1 + objects.length) % objects.length
          setActiveId(objects[i].id)
        }}
        onNext={() => {
          if (!objects.length) return
          const i = (objIndex + 1) % objects.length
          setActiveId(objects[i].id)
        }}
      />
    </div>
  )
}
