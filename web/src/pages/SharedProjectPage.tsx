import { useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Card,
  Col,
  Empty,
  Row,
  Select,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import ConfusionMatrix from '../components/ConfusionMatrix'
import {
  hasListFilters,
  ListFilters,
  readListFilters,
  withListFilters,
  writeListFilters,
} from '../listFilters'
import {
  ClassMetric,
  MetricReport,
  REVIEW_STATUS_COLOR,
  REVIEW_STATUS_LABEL,
  ReviewStatus,
  TASK_TYPE_LABEL,
  TaskType,
} from '../types'

type SharedSample = {
  id: string
  external_id: string | null
  image?: { url?: string; path?: string }
  review_status: ReviewStatus
  orig_object_count: number
  pre_anno_count: number
  /** 该样本当前类名集合，用于「缺陷类型」筛选与列展示 */
  labels?: string[]
}

type SharedPayload = {
  project: {
    name: string
    task_type: TaskType
    labels: string[]
    created_at: string
  }
  stats: {
    sample_count: number
    pending_count: number
    passed_count: number
    failed_count: number
    corrected_count: number
  }
  samples: SharedSample[]
}

/** 免登录只读分享页：项目确认情况 + 统计信息。 */
export default function SharedProjectPage() {
  const { token = '' } = useParams()
  const [data, setData] = useState<SharedPayload | null>(null)
  const [report, setReport] = useState<MetricReport | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      try {
        const [payload, metrics] = await Promise.all([
          api<SharedPayload>(`/share/${token}`),
          api<MetricReport>(`/share/${token}/metrics`),
        ])
        if (cancelled) return
        setData(payload)
        setReport(metrics)
      } catch (e) {
        if (!cancelled) setError((e as Error).message)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [token])

  /** 查询条件进地址栏：进单图页再返回、刷新都保留 */
  const [params, setParams] = useSearchParams()
  const [statuses, setStatuses] = useState<ReviewStatus[]>(
    () => readListFilters(params).statuses,
  )
  const [types, setTypes] = useState<string[]>(() => readListFilters(params).types)
  const filters: ListFilters = { statuses, types }

  function applyFilters(next: ListFilters) {
    setStatuses(next.statuses)
    setTypes(next.types)
    setParams(writeListFilters(params, next), { replace: true })
  }

  const allSamples = data?.samples ?? []

  const typeOptions = useMemo(() => {
    const set = new Set<string>(data?.project.labels || [])
    allSamples.forEach((row) => (row.labels || []).forEach((l) => set.add(l)))
    return Array.from(set)
      .sort((a, b) => a.localeCompare(b, 'zh'))
      .map((l) => ({ value: l, label: l }))
  }, [data, allSamples])

  const filteredSamples = useMemo(
    () =>
      allSamples.filter((row) => {
        if (statuses.length && !statuses.includes(row.review_status)) return false
        if (types.length && !(row.labels || []).some((l) => types.includes(l))) {
          return false
        }
        return true
      }),
    [allSamples, statuses, types],
  )

  if (loading) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', minHeight: '60vh' }}>
        <Spin />
      </div>
    )
  }
  if (error || !data) {
    return (
      <div style={{ maxWidth: 720, margin: '48px auto', padding: '0 16px' }}>
        <Alert
          type="error"
          showIcon
          message="分享链接不可用"
          description={error || '链接无效或已被关闭'}
        />
      </div>
    )
  }

  const { project, stats } = data
  const detection = report?.detection
  const classification = report?.classification
  const sampleLevel = report?.sample_level

  return (
    <div style={{ maxWidth: 1280, margin: '0 auto', padding: '20px 16px 48px' }}>
      <Space wrap style={{ marginBottom: 4 }}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {project.name}
        </Typography.Title>
        <Tag color="blue">只读分享</Tag>
        <Tag>{TASK_TYPE_LABEL[project.task_type]}</Tag>
        <Typography.Text type="secondary">
          创建于 {project.created_at}
        </Typography.Text>
      </Space>
      <div style={{ marginBottom: 16 }}>
        <Typography.Text type="secondary">
          无需登录即可查看标注与确认情况；本页不支持修改。
        </Typography.Text>
      </div>

      <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
        <Col xs={12} md={6} lg={4}>
          <Card size="small">
            <Statistic title="样本总数" value={stats.sample_count} />
          </Card>
        </Col>
        <Col xs={12} md={6} lg={4}>
          <Card size="small">
            <Statistic
              title="待审"
              value={stats.pending_count}
              valueStyle={{ color: '#8c8c8c' }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6} lg={4}>
          <Card size="small">
            <Statistic
              title="通过"
              value={stats.passed_count}
              valueStyle={{ color: '#1a7f37' }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6} lg={4}>
          <Card size="small">
            <Statistic
              title="已改"
              value={stats.corrected_count}
              valueStyle={{ color: '#1677ff' }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6} lg={4}>
          <Card size="small">
            <Statistic
              title={
                <Tooltip title="已审含缺陷图中，至少 1 个框检出且类名一致">
                  正确缺陷图
                </Tooltip>
              }
              value={report?.image_level?.hit_any ?? 0}
            />
          </Card>
        </Col>
        <Col xs={12} md={6} lg={4}>
          <Card size="small">
            <Statistic
              title="已审占比"
              value={
                stats.sample_count
                  ? ((stats.sample_count - stats.pending_count) /
                      stats.sample_count) *
                    100
                  : 0
              }
              precision={1}
              suffix="%"
            />
          </Card>
        </Col>
      </Row>

      {report && (
        <>
          <Typography.Title level={5} style={{ marginTop: 8 }}>
            算法指标
          </Typography.Title>
          <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
            <Col xs={12} md={6} lg={4}>
              <Card size="small">
                <Statistic
                  title="检测 F1"
                  value={(detection?.f1 ?? 0) * 100}
                  precision={1}
                  suffix="%"
                />
              </Card>
            </Col>
            <Col xs={12} md={6} lg={4}>
              <Card size="small">
                <Statistic
                  title="检测精确率"
                  value={(detection?.precision ?? 0) * 100}
                  precision={1}
                  suffix="%"
                />
              </Card>
            </Col>
            <Col xs={12} md={6} lg={4}>
              <Card size="small">
                <Statistic
                  title="检测召回率"
                  value={(detection?.recall ?? 0) * 100}
                  precision={1}
                  suffix="%"
                />
              </Card>
            </Col>
            <Col xs={12} md={6} lg={4}>
              <Card size="small">
                <Statistic
                  title="分类准确率"
                  value={(classification?.accuracy ?? 0) * 100}
                  precision={1}
                  suffix="%"
                />
              </Card>
            </Col>
            <Col xs={12} md={6} lg={4}>
              <Card size="small">
                <Statistic
                  title="样本全对"
                  value={(sampleLevel?.all_correct_rate ?? 0) * 100}
                  precision={1}
                  suffix="%"
                />
              </Card>
            </Col>
            <Col xs={12} md={6} lg={4}>
              <Card size="small">
                <Statistic title="真值框" value={report.scope.gt_count} />
              </Card>
            </Col>
          </Row>
          <div className="metric-classes" style={{ marginBottom: 16 }}>
            <Typography.Title level={5} style={{ marginTop: 0 }}>
              类别明细
            </Typography.Title>
            <Table<ClassMetric>
              rowKey="name"
              size="small"
              pagination={false}
              dataSource={report.classes}
              scroll={{ x: 'max-content' }}
              columns={[
                { title: '类别', dataIndex: 'name' },
                { title: '真值', dataIndex: 'gt', width: 80, align: 'right' },
                { title: '预测', dataIndex: 'pred', width: 80, align: 'right' },
                { title: '命中', dataIndex: 'tp', width: 80, align: 'right' },
                { title: '误检', dataIndex: 'fp', width: 80, align: 'right' },
                { title: '漏检', dataIndex: 'fn', width: 80, align: 'right' },
                {
                  title: '精确率',
                  dataIndex: 'precision',
                  width: 100,
                  align: 'right',
                  render: (v: number) => `${(v * 100).toFixed(1)}%`,
                },
                {
                  title: '召回率',
                  dataIndex: 'recall',
                  width: 100,
                  align: 'right',
                  render: (v: number) => `${(v * 100).toFixed(1)}%`,
                },
                {
                  title: 'F1',
                  dataIndex: 'f1',
                  width: 90,
                  align: 'right',
                  render: (v: number) => `${(v * 100).toFixed(1)}%`,
                },
              ]}
            />
          </div>
          <ConfusionMatrix conf={report.confusion} />
        </>
      )}

      <Typography.Title level={5} style={{ marginTop: 24 }}>
        样本与确认情况
      </Typography.Title>
      <Typography.Paragraph type="secondary" style={{ marginTop: -8 }}>
        列表不加载图片，点文件名才打开单图查看，避免批量拉图占用流量。
      </Typography.Paragraph>
      <Space wrap style={{ marginBottom: 12 }}>
        <Select
          mode="multiple"
          allowClear
          placeholder="图片状态（可多选）"
          style={{ minWidth: 180 }}
          maxTagCount="responsive"
          value={statuses}
          onChange={(v) => applyFilters({ statuses: v as ReviewStatus[], types })}
          options={(Object.keys(REVIEW_STATUS_LABEL) as ReviewStatus[]).map((k) => ({
            value: k,
            label: REVIEW_STATUS_LABEL[k],
          }))}
        />
        <Select
          mode="multiple"
          allowClear
          showSearch
          placeholder="缺陷类型（可多选，任一命中）"
          style={{ minWidth: 220 }}
          maxTagCount="responsive"
          value={types}
          onChange={(v) => applyFilters({ statuses, types: v as string[] })}
          options={typeOptions}
        />
        {hasListFilters(filters) ? (
          <Typography.Text type="secondary">
            筛选后 {filteredSamples.length} / {allSamples.length} 条
          </Typography.Text>
        ) : null}
      </Space>
      {allSamples.length ? (
        <Table<SharedSample>
          rowKey="id"
          size="small"
          dataSource={filteredSamples}
          locale={{ emptyText: '没有符合查询条件的样本' }}
          pagination={{ pageSize: 20, showSizeChanger: false, showTotal: (t) => `共 ${t} 条` }}
          scroll={{ x: 'max-content' }}
          columns={[
            {
              title: '文件名',
              dataIndex: 'external_id',
              ellipsis: true,
              render: (v: string | null, row) => (
                <Link to={withListFilters(`/s/${token}/samples/${row.id}`, filters)}>
                  {v || row.id}
                </Link>
              ),
            },
            {
              title: '状态',
              dataIndex: 'review_status',
              width: 90,
              render: (v: ReviewStatus) => (
                <Tag color={REVIEW_STATUS_COLOR[v]}>{REVIEW_STATUS_LABEL[v]}</Tag>
              ),
            },
            {
              title: '缺陷类型',
              dataIndex: 'labels',
              render: (list: string[] | undefined) =>
                list && list.length ? (
                  <Space size={4} wrap>
                    {list.map((l) => (
                      <Tag key={l} color="blue">
                        {l}
                      </Tag>
                    ))}
                  </Space>
                ) : (
                  <span style={{ color: '#bfbfbf' }}>—</span>
                ),
            },
            {
              title: '框数',
              dataIndex: 'orig_object_count',
              width: 80,
              align: 'right',
            },
            {
              title: '预标注',
              dataIndex: 'pre_anno_count',
              width: 90,
              align: 'right',
              render: (n: number) => n || '',
            },
          ]}
        />
      ) : (
        <Empty description="该项目还没有样本" />
      )}
    </div>
  )
}
