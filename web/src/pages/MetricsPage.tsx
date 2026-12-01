import { useEffect, useState } from 'react'
import {
  Alert,
  Button,
  InputNumber,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd'
import { Link, useParams } from 'react-router-dom'
import { api } from '../api/client'
import ConfusionMatrix from '../components/ConfusionMatrix'
import { ClassMetric, MetricReport, Project, TASK_TYPE_LABEL } from '../types'

function pct(v: number | undefined) {
  return `${((v ?? 0) * 100).toFixed(1)}%`
}

function judgeTone(v: number | undefined) {
  const n = v ?? 0
  if (n >= 0.9) return '#1f7a4d'
  if (n >= 0.7) return '#8a6d3b'
  return '#a33b3b'
}

function MetricCard({
  label,
  hint,
  value,
  tone,
}: {
  label: string
  hint: string
  value: string
  tone?: string
}) {
  return (
    <div className="metric-card">
      <div className="metric-card-label">{label}</div>
      <div className="metric-card-value" style={tone ? { color: tone } : undefined}>
        {value}
      </div>
      <div className="metric-card-hint">{hint}</div>
    </div>
  )
}

function Counter({
  label,
  value,
  hint,
}: {
  label: string
  value: number
  hint?: string
}) {
  return (
    <div className="metric-counter">
      <span className="metric-counter-value">{value}</span>
      <span className="metric-counter-label">{label}</span>
      {hint && <span className="metric-counter-hint">{hint}</span>}
    </div>
  )
}

export default function MetricsPage() {
  const { projectId = '' } = useParams()
  const [project, setProject] = useState<Project | null>(null)
  const [report, setReport] = useState<MetricReport | null>(null)
  const [minDetConf, setMinDetConf] = useState(0)
  const [iouThr, setIouThr] = useState(0.5)
  const [topK, setTopK] = useState(5)
  const [loading, setLoading] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const query = new URLSearchParams({
        min_det_conf: String(minDetConf ?? 0),
        iou_thr: String(iouThr ?? 0.5),
        top_k: String(topK ?? 5),
      })
      const [p, r] = await Promise.all([
        api<Project>(`/projects/${projectId}`),
        api<MetricReport>(`/projects/${projectId}/metrics?${query.toString()}`),
      ])
      setProject(p)
      setReport(r)
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [projectId])

  const scope = report?.scope
  const detection = report?.detection
  const classification = report?.classification
  const sampleLevel = report?.sample_level
  const imageLevel = report?.image_level
  const conf = report?.confusion
  const empty = !scope || scope.reviewed_sample_count === 0

  return (
    <div>
      <Space style={{ marginBottom: 12 }} wrap>
        <Link to={`/projects/${projectId}`}>← 样本</Link>
        <Typography.Title level={3} style={{ margin: 0 }}>
          算法指标
        </Typography.Title>
        {project && (
          <>
            <Tag>{TASK_TYPE_LABEL[project.task_type]}</Tag>
            <Typography.Text type="secondary" style={{ maxWidth: 360 }} ellipsis>
              {project.name}
            </Typography.Text>
          </>
        )}
      </Space>

      <Space style={{ marginBottom: 16 }} wrap size="middle">
        <Space size={6}>
          <span>置信度下限</span>
          <InputNumber
            min={0}
            max={1}
            step={0.05}
            value={minDetConf}
            onChange={(v) => setMinDetConf(v ?? 0)}
            style={{ width: 96 }}
          />
        </Space>
        <Space size={6}>
          <span>IoU 阈值</span>
          <InputNumber
            min={0.05}
            max={1}
            step={0.05}
            value={iouThr}
            onChange={(v) => setIouThr(v ?? 0.5)}
            style={{ width: 96 }}
          />
        </Space>
        <Space size={6}>
          <span>Top-K</span>
          <InputNumber
            min={1}
            max={10}
            step={1}
            value={topK}
            onChange={(v) => setTopK(v ?? 5)}
            style={{ width: 80 }}
          />
        </Space>
        <Button type="primary" loading={loading} onClick={load}>
          重算
        </Button>
      </Space>

      {empty ? (
        <Alert
          type="info"
          showIcon
          message="暂无可统计样本"
          description="指标只统计已完成审核的样本，请先在样本列表完成详细审核或快速审核。"
        />
      ) : (
        <>
          <div className="metric-grid">
            <MetricCard
              label="Precision"
              hint="检测：报出的框里有多少对"
              value={pct(detection?.precision)}
              tone={judgeTone(detection?.precision)}
            />
            <MetricCard
              label="Recall"
              hint="检测：真值框里有多少被报出"
              value={pct(detection?.recall)}
              tone={judgeTone(detection?.recall)}
            />
            <MetricCard
              label="F1"
              hint="检测：Precision 与 Recall 的调和均值"
              value={pct(detection?.f1)}
              tone={judgeTone(detection?.f1)}
            />
            <MetricCard
              label="分类准确率"
              hint="命中框上类名与人工审核一致的比例"
              value={pct(classification?.accuracy)}
              tone={judgeTone(classification?.accuracy)}
            />
            <MetricCard
              label={`Top-${classification?.top_k ?? topK} 命中率`}
              hint="人工审核类名落在模型前 K 名的比例"
              value={pct(classification?.topk_hit_rate)}
              tone={judgeTone(classification?.topk_hit_rate)}
            />
            <MetricCard
              label="样本全对率"
              hint="一图内无漏检、无误检、无类错"
              value={pct(sampleLevel?.all_correct_rate)}
              tone={judgeTone(sampleLevel?.all_correct_rate)}
            />
          </div>

          <div className="metric-image-level">
            <Typography.Title level={5} style={{ marginTop: 0, marginBottom: 8 }}>
              图片级统计
            </Typography.Title>
            <div className="metric-counters">
              <Counter
                label="总图片数"
                value={imageLevel?.total ?? 0}
                hint={`已审图片；其中含缺陷 ${imageLevel?.with_gt ?? 0} 张`}
              />
              <Counter
                label="有缺陷报对图片数"
                value={imageLevel?.hit_any ?? 0}
                hint="至少 1 个缺陷检出且类名一致"
              />
              <Counter
                label="缺陷全部报对图片数"
                value={imageLevel?.hit_all ?? 0}
                hint="缺陷全部报对，且无多报、无删框"
              />
            </div>
          </div>

          <div className="metric-counters">
            <Counter
              label={`已审样本 / 总样本（待审 ${scope?.pending_sample_count ?? 0}）`}
              value={scope?.reviewed_sample_count ?? 0}
            />
            <Counter label="真值框" value={scope?.gt_count ?? 0} />
            <Counter label="预测框" value={scope?.pred_count ?? 0} />
            <Counter label="命中" value={detection?.tp ?? 0} />
            <Counter label="误检" value={detection?.fp ?? 0} />
            <Counter label="漏检" value={detection?.fn ?? 0} />
            <Counter label="审核删除的预测框" value={scope?.deleted_pred_count ?? 0} />
            <Counter label="被置信度下限压掉" value={scope?.suppressed_pred_count ?? 0} />
            <Counter label="未分类误检（删框）" value={report?.unclassified_fp ?? 0} />
            <Counter
              label="位置修正框"
              value={scope?.bbox_adjusted_count ?? 0}
            />
            <Counter label="样本全对" value={sampleLevel?.all_correct ?? 0} />
            <Counter
              label="人工补框（预标注）"
              value={scope?.source_count?.pre_anno ?? 0}
            />
            <Counter
              label="人工补框（复制框）"
              value={scope?.source_count?.box_copy ?? 0}
            />
            <Counter label="人工补框（手绘）" value={scope?.source_count?.manual ?? 0} />
          </div>

          <ConfusionMatrix conf={conf} />
        </>
      )}
    </div>
  )
}
