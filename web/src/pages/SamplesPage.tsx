import { useEffect, useMemo, useState, type Key } from 'react'
import {
  Button,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd'
import { QuestionCircleOutlined } from '@ant-design/icons'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import {
  hasListFilters,
  ListFilters,
  readListFilters,
  withListFilters,
  writeListFilters,
} from '../listFilters'
import {
  Project,
  REVIEW_STATUS_LABEL,
  ReviewStatus,
  Sample,
  TASK_TYPE_LABEL,
} from '../types'

export default function SamplesPage() {
  const { projectId = '' } = useParams()
  const [project, setProject] = useState<Project | null>(null)
  const [items, setItems] = useState<Sample[]>([])
  const [params, setParams] = useSearchParams()
  // 查询条件进地址栏：从详情/审核页返回或刷新时仍保留
  const [statuses, setStatuses] = useState<ReviewStatus[]>(
    () => readListFilters(params).statuses,
  )
  const [types, setTypes] = useState<string[]>(
    () => readListFilters(params).types,
  )
  const filters: ListFilters = { statuses, types }

  function applyFilters(next: ListFilters) {
    setStatuses(next.statuses)
    setTypes(next.types)
    setSelectedKeys([])
    setParams(writeListFilters(params, next), { replace: true })
  }
  const [loading, setLoading] = useState(false)
  const [selectedKeys, setSelectedKeys] = useState<Key[]>([])
  const [batching, setBatching] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [shareBusy, setShareBusy] = useState(false)

  const basePath = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')
  const shareLink = project?.share_token
    ? `${window.location.origin}${basePath}/s/${project.share_token}`
    : ''

  async function enableShare() {
    setShareBusy(true)
    try {
      const r = await api<{ share_token: string }>(`/projects/${projectId}/share`, {
        method: 'POST',
      })
      setProject((prev) => (prev ? { ...prev, share_token: r.share_token } : prev))
      message.success('已开启分享，链接可直接发给他人（只读、免登录）')
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setShareBusy(false)
    }
  }

  async function disableShare() {
    setShareBusy(true)
    try {
      await api(`/projects/${projectId}/share`, { method: 'DELETE' })
      setProject((prev) => (prev ? { ...prev, share_token: '' } : prev))
      message.success('已关闭分享，旧链接立即失效')
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setShareBusy(false)
    }
  }

  async function copyShareLink() {
    if (!shareLink) return
    try {
      await navigator.clipboard.writeText(shareLink)
      message.success('链接已复制')
    } catch {
      message.warning('复制失败，请手动选中复制')
    }
  }

  async function load() {
    setLoading(true)
    try {
      const [p, s] = await Promise.all([
        api<Project>(`/projects/${projectId}`),
        api<{ items: Sample[] }>(`/projects/${projectId}/samples`),
      ])
      setProject(p)
      setItems(s.items || [])
      setSelectedKeys((prev) =>
        prev.filter((k) => (s.items || []).some((row) => row.id === k)),
      )
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [projectId])

  // 缺陷类型选项：项目类表 ∪ 列表里实际出现的类（筛完不会变少）
  const typeOptions = useMemo(() => {
    const set = new Set<string>(project?.labels_all || project?.labels || [])
    items.forEach((row) => (row.labels || []).forEach((l) => set.add(l)))
    return Array.from(set)
      .sort((a, b) => a.localeCompare(b, 'zh'))
      .map((l) => ({ value: l, label: l }))
  }, [project, items])

  // 查询条件：状态与缺陷类型均为多选、空选不过滤，两者取「与」
  const filtered = useMemo(
    () =>
      items.filter((row) => {
        if (statuses.length && !statuses.includes(row.review_status)) return false
        if (types.length && !(row.labels || []).some((l) => types.includes(l))) {
          return false
        }
        return true
      }),
    [items, statuses, types],
  )

  async function batchConfirm() {
    if (!selectedKeys.length) {
      message.warning('请先勾选样本')
      return
    }
    setBatching(true)
    try {
      const r = await api<{ ok: number; skipped: number }>(
        `/projects/${projectId}/samples/batch-confirm`,
        {
          method: 'POST',
          body: JSON.stringify({ sample_ids: selectedKeys }),
        },
      )
      message.success(`已确认 ${r.ok} 条${r.skipped ? `，跳过 ${r.skipped}` : ''}`)
      setSelectedKeys([])
      await load()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setBatching(false)
    }
  }

  function batchDelete() {
    if (!selectedKeys.length) {
      message.warning('请先勾选样本')
      return
    }
    Modal.confirm({
      title: `删除 ${selectedKeys.length} 条样本？`,
      content: '不可恢复',
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        setBatching(true)
        try {
          const r = await api<{ deleted: number; skipped: number }>(
            `/projects/${projectId}/samples/batch-delete`,
            {
              method: 'POST',
              body: JSON.stringify({ sample_ids: selectedKeys }),
            },
          )
          message.success(
            `已删除 ${r.deleted} 条${r.skipped ? `，跳过 ${r.skipped}` : ''}`,
          )
          setSelectedKeys([])
          await load()
        } catch (e) {
          message.error((e as Error).message)
        } finally {
          setBatching(false)
        }
      },
    })
  }

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 16,
          flexWrap: 'wrap',
        }}
      >
        <Space wrap>
          <Link to="/">← 项目</Link>
          <Typography.Title level={3} style={{ margin: 0 }}>
            {project?.name || '样本'}
          </Typography.Title>
          {project && <Tag>{TASK_TYPE_LABEL[project.task_type]}</Tag>}
          <Link
            to={withListFilters(`/projects/${projectId}/quick-review`, filters)}
          >
            <Button type="primary">快速审核</Button>
          </Link>
          <Link to={`/projects/${projectId}/metrics`}>
            <Button>算法指标</Button>
          </Link>
          <Button onClick={() => setShareOpen(true)}>分享</Button>
        </Space>
        <Link
          to={`/projects/${projectId}/help`}
          aria-label="帮助"
          title="帮助"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: 36,
            height: 36,
            borderRadius: 8,
            border: '1px solid var(--line, #d9d9d9)',
            color: 'inherit',
          }}
        >
          <QuestionCircleOutlined style={{ fontSize: 18 }} />
        </Link>
      </div>

      <Space style={{ marginBottom: 12 }} wrap>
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
        {hasListFilters(filters) && (
          <Typography.Text type="secondary">
            筛选后 {filtered.length} / {items.length} 条
          </Typography.Text>
        )}
        <Button onClick={load}>刷新</Button>
        <Button
          type="primary"
          disabled={!selectedKeys.length}
          loading={batching}
          onClick={() => void batchConfirm()}
        >
          确认{selectedKeys.length ? ` (${selectedKeys.length})` : ''}
        </Button>
        <Button
          danger
          disabled={!selectedKeys.length}
          loading={batching}
          onClick={batchDelete}
        >
          删除{selectedKeys.length ? ` (${selectedKeys.length})` : ''}
        </Button>
      </Space>

      <Table
        rowKey="id"
        loading={loading}
        dataSource={filtered}
        scroll={{ x: 1020 }}
        rowSelection={{
          selectedRowKeys: selectedKeys,
          onChange: (keys) => setSelectedKeys(keys),
        }}
        columns={[
          {
            title: 'ID',
            dataIndex: 'id',
            width: 96,
            render: (id: string) => (
              <Link
                to={withListFilters(
                  `/projects/${projectId}/samples/${id}`,
                  filters,
                )}
                title={id}
                style={{ whiteSpace: 'nowrap' }}
              >
                {id.slice(0, 8)}…
              </Link>
            ),
          },
          {
            title: '状态',
            dataIndex: 'review_status',
            width: 88,
            render: (s: ReviewStatus) => (
              <span className={`status-tag-${s}`}>{REVIEW_STATUS_LABEL[s] || s}</span>
            ),
          },
          {
            title: '缺陷类型',
            dataIndex: 'labels',
            width: 180,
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
            title: '原始目标数',
            dataIndex: 'orig_object_count',
            width: 110,
            align: 'right',
            render: (n: number | undefined) => n ?? 0,
          },
          {
            title: '确认目标数',
            dataIndex: 'confirmed_object_count',
            width: 110,
            align: 'right',
            render: (n: number | undefined) => n ?? 0,
          },
          {
            title: '预标注数',
            dataIndex: 'pre_anno_count',
            width: 100,
            align: 'right',
            render: (n: number | undefined) =>
              n ? <span style={{ color: '#8c8c8c' }}>{n}</span> : <span style={{ color: '#bfbfbf' }}>—</span>,
          },
          {
            title: '外部ID/文件名',
            dataIndex: 'external_id',
            width: 200,
            ellipsis: true,
            render: (v: string | null | undefined) => v || '—',
          },
          {
            title: '时间',
            dataIndex: 'created_at',
            width: 168,
            render: (t: string) => (
              <span style={{ whiteSpace: 'nowrap' }}>{t}</span>
            ),
          },
          {
            title: '操作',
            width: 148,
            fixed: 'right',
            render: (_, row) => (
              <Space size={4}>
                <Link
                  to={withListFilters(
                    `/projects/${projectId}/samples/${row.id}`,
                    filters,
                  )}
                >
                  详细
                </Link>
                <Link
                  to={withListFilters(
                    `/projects/${projectId}/quick-review?sample=${row.id}`,
                    filters,
                  )}
                >
                  快速
                </Link>
              </Space>
            ),
          },
        ]}
      />

      <Modal
        open={shareOpen}
        onCancel={() => setShareOpen(false)}
        title="分享项目（只读）"
        footer={null}
        destroyOnHidden
      >
        <Typography.Paragraph type="secondary">
          拿到链接的人无需登录，即可查看该项目的图片标注、确认状态与统计信息；不能修改任何数据。
        </Typography.Paragraph>
        {shareLink ? (
          <Space direction="vertical" style={{ width: '100%' }} size={12}>
            <Input.TextArea value={shareLink} readOnly autoSize />
            <Space wrap>
              <Button type="primary" onClick={copyShareLink}>
                复制链接
              </Button>
              <Button
                danger
                loading={shareBusy}
                onClick={disableShare}
              >
                关闭分享
              </Button>
              <Typography.Text type="secondary">
                关闭后该链接立即失效
              </Typography.Text>
            </Space>
          </Space>
        ) : (
          <Button type="primary" loading={shareBusy} onClick={enableShare}>
            开启分享
          </Button>
        )}
      </Modal>
    </div>
  )
}
