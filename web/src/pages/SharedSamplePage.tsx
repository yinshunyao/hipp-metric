import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Button,
  Card,
  Col,
  List,
  Row,
  Slider,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import ImageBoxes, { ZOOM_STEP, clampZoom } from '../components/ImageBoxes'
import {
  hasListFilters,
  matchListFilters,
  readListFilters,
  withListFilters,
} from '../listFilters'
import {
  BOX_WEIGHT_PX,
  BRIGHTNESS_RANGE,
  CONTRAST_RANGE,
  imageFilter,
  useViewPrefs,
} from '../hooks/useViewPrefs'
import {
  REVIEW_STATUS_COLOR,
  REVIEW_STATUS_LABEL,
  SOURCE_LABEL,
  Sample,
  VERDICT_LABEL,
  Verdict,
} from '../types'

/** 免登录只读单图：查看标注框、类名、来源与确认状态，不可编辑。 */
export default function SharedSamplePage() {
  const { token = '', sampleId = '' } = useParams()
  const navigate = useNavigate()
  const [sample, setSample] = useState<Sample | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  /** 分享列表全量（含状态与类名）：翻页顺序按列表查询条件过滤后计算 */
  const [allSamples, setAllSamples] = useState<
    Pick<Sample, 'id' | 'review_status' | 'labels'>[]
  >([])
  const [params] = useSearchParams()
  const filters = readListFilters(params)
  const [zoom, setZoom] = useState(1)
  const [showBoxes, setShowBoxes] = useState(true)
  const [showLabels, setShowLabels] = useState(true)
  const [showPreAnnos, setShowPreAnnos] = useState(true)
  const { prefs, patch } = useViewPrefs()

  // 翻页顺序：列表顺序（时间倒序）经查询条件过滤，与列表所见一致
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const data = await api<{
          samples?: Pick<Sample, 'id' | 'review_status' | 'labels'>[]
        }>(`/share/${token}`)
        if (!cancelled) setAllSamples(data.samples || [])
      } catch {
        // 列表拿不到只影响翻页，不影响单图查看
      }
    })()
    return () => {
      cancelled = true
    }
  }, [token])

  const order = useMemo(
    () =>
      allSamples
        .filter((s) => matchListFilters(s, filters))
        .map((s) => s.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allSamples, params],
  )

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      try {
        const data = await api<Sample>(`/share/${token}/samples/${sampleId}`)
        if (cancelled) return
        setSample(data)
        setActiveId(data.objects?.[0]?.id || null)
        setZoom(1)
      } catch (e) {
        if (!cancelled) setError((e as Error).message)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [token, sampleId])

  const index = useMemo(() => order.indexOf(sampleId), [order, sampleId])

  const go = useCallback(
    (delta: number) => {
      if (index < 0 || order.length < 2) return
      const next = order[(index + delta + order.length) % order.length]
      navigate(withListFilters(`/s/${token}/samples/${next}`, filters))
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [index, order, navigate, token, params],
  )

  // A/D 上下翻页、H/L 显隐、+/- 缩放（输入框内不触发）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || e.metaKey || e.ctrlKey) return
      const k = e.key.toLowerCase()
      if (k === 'a' || e.key === 'ArrowLeft') {
        e.preventDefault()
        go(-1)
      } else if (k === 'd' || e.key === 'ArrowRight') {
        e.preventDefault()
        go(1)
      } else if (k === 'h') {
        setShowBoxes((v) => !v)
      } else if (k === 'l') {
        setShowLabels((v) => !v)
      } else if (k === '+' || k === '=') {
        setZoom((z) => clampZoom(z + ZOOM_STEP))
      } else if (k === '-') {
        setZoom((z) => clampZoom(z - ZOOM_STEP))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go])

  if (loading) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', minHeight: '60vh' }}>
        <Spin />
      </div>
    )
  }
  if (error || !sample) {
    return (
      <div style={{ maxWidth: 720, margin: '48px auto', padding: '0 16px' }}>
        <Alert
          type="error"
          showIcon
          message="打不开该样本"
          description={error || '链接无效或样本不存在'}
        />
        <Link
          to={withListFilters(`/s/${token}`, filters)}
          style={{ display: 'inline-block', marginTop: 16 }}
        >
          <Button>← 返回项目</Button>
        </Link>
      </div>
    )
  }

  const objects = sample.objects || []
  const preAnnos = sample.pre_annos || []

  return (
    <div style={{ maxWidth: 1440, margin: '0 auto', padding: '16px 16px 40px' }}>
      <Space wrap style={{ marginBottom: 12 }}>
        <Link to={withListFilters(`/s/${token}`, filters)}>
          <Button>← 返回项目</Button>
        </Link>
        <Button disabled={index < 0 || order.length < 2} onClick={() => go(-1)}>
          上一张 (A)
        </Button>
        <Button disabled={index < 0 || order.length < 2} onClick={() => go(1)}>
          下一张 (D)
        </Button>
        <Typography.Title level={4} style={{ margin: 0 }}>
          {sample.external_id || sample.id}
        </Typography.Title>
        <Tag color="blue">只读分享</Tag>
        {hasListFilters(filters) ? <Tag>已按列表条件筛选</Tag> : null}
        <Tag color={REVIEW_STATUS_COLOR[sample.review_status]}>
          {REVIEW_STATUS_LABEL[sample.review_status]}
        </Tag>
        {index >= 0 ? (
          <Typography.Text type="secondary">
            第 {index + 1} / {order.length} 张
          </Typography.Text>
        ) : null}
      </Space>

      <Space wrap style={{ marginBottom: 10 }} size={6}>
        <Button size="small" onClick={() => setShowBoxes((v) => !v)}>
          {showBoxes ? '隐藏框 (H)' : '显示框 (H)'}
        </Button>
        <Button size="small" onClick={() => setShowLabels((v) => !v)}>
          {showLabels ? '隐藏标签 (L)' : '显示标签 (L)'}
        </Button>
        <Button size="small" onClick={() => setShowPreAnnos((v) => !v)}>
          {showPreAnnos ? '隐藏预标注' : '显示预标注'}
        </Button>
        <Button size="small" onClick={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}>
          −
        </Button>
        <Typography.Text style={{ width: 46, textAlign: 'center' }}>
          {Math.round(zoom * 100)}%
        </Typography.Text>
        <Button size="small" onClick={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}>
          +
        </Button>
        <Button size="small" onClick={() => setZoom(1)}>
          复位
        </Button>
        <Typography.Text type="secondary" style={{ marginLeft: 12 }}>
          明暗
        </Typography.Text>
        <Slider
          style={{ width: 110 }}
          min={BRIGHTNESS_RANGE.min}
          max={BRIGHTNESS_RANGE.max}
          step={5}
          value={prefs.brightness}
          onChange={(v) => patch({ brightness: v })}
          tooltip={{ formatter: (v) => `${v}%` }}
        />
        <Typography.Text type="secondary">对比度</Typography.Text>
        <Slider
          style={{ width: 110 }}
          min={CONTRAST_RANGE.min}
          max={CONTRAST_RANGE.max}
          step={5}
          value={prefs.contrast}
          onChange={(v) => patch({ contrast: v })}
          tooltip={{ formatter: (v) => `${v}%` }}
        />
        <Button
          size="small"
          onClick={() => patch({ brightness: 100, contrast: 100 })}
        >
          画面复位
        </Button>
      </Space>

      <Row gutter={16}>
        <Col xs={24} lg={17}>
          {/* .canvas-wrap 高度取自父级，必须给定高度，否则图片容器塌成 0 */}
          <Card
            size="small"
            styles={{
              body: {
                padding: 0,
                height: 'calc(100vh - 210px)',
                minHeight: 360,
              },
            }}
          >
            <ImageBoxes
              image={sample.image}
              objects={objects}
              preAnnos={preAnnos}
              activeId={activeId}
              editable={false}
              onSelect={(id) => setActiveId(id)}
              showBoxes={showBoxes}
              showLabels={showLabels}
              showPreAnnos={showPreAnnos}
              zoom={zoom}
              onZoomChange={setZoom}
              boxWidth={BOX_WEIGHT_PX[prefs.boxWeight]}
              imageFilter={imageFilter(prefs)}
            />
          </Card>
        </Col>
        <Col xs={24} lg={7}>
          <Card size="small" title="审核结果" style={{ marginBottom: 12 }}>
            <List
              size="small"
              dataSource={objects}
              locale={{ emptyText: '模型未报出目标' }}
              renderItem={(o) => (
                <List.Item
                  onClick={() => setActiveId(o.id)}
                  style={{
                    cursor: 'pointer',
                    background: activeId === o.id ? '#e6f4ff' : undefined,
                  }}
                >
                  <List.Item.Meta
                    title={
                      <Space size={6} wrap>
                        <Typography.Text strong>
                          {o.review_name || o.pred_name || '未命名'}
                        </Typography.Text>
                        <Tag
                          color={
                            o.verdict === 'fail'
                              ? 'red'
                              : o.verdict === 'pass'
                                ? 'green'
                                : o.verdict === 'corrected'
                                  ? 'blue'
                                  : 'default'
                          }
                        >
                          {VERDICT_LABEL[(o.verdict || 'pending') as Verdict]}
                        </Tag>
                        <Tag>{SOURCE_LABEL[o.source || 'unknown'] || '未记录'}</Tag>
                      </Space>
                    }
                    description={
                      <Typography.Text type="secondary">
                        预测：{o.pred_name || '—'}
                        {o.det_conf != null ? ` · det ${o.det_conf}` : ''}
                        {o.cls_conf != null ? ` · cls ${o.cls_conf}` : ''}
                      </Typography.Text>
                    }
                  />
                </List.Item>
              )}
            />
          </Card>
          {preAnnos.length > 0 && (
            <Card size="small" title={`预标注（${preAnnos.length}）`}>
              <List
                size="small"
                dataSource={preAnnos}
                renderItem={(p) => (
                  <List.Item>
                    <Typography.Text>
                      {p.name || '未命名'}
                      <Typography.Text type="secondary">
                        {' '}
                        · [{p.bbox?.map((v: number) => Math.round(v)).join(', ')}]
                      </Typography.Text>
                    </Typography.Text>
                  </List.Item>
                )}
              />
            </Card>
          )}
          <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
            本页为只读视图，标注与确认结果由项目负责人维护；A/D 或左右方向键翻页。
          </Typography.Paragraph>
        </Col>
      </Row>
    </div>
  )
}
