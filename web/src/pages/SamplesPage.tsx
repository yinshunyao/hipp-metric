import { useEffect, useState, type Key } from 'react'
import {
  Button,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd'
import { QuestionCircleOutlined } from '@ant-design/icons'
import { Link, useParams } from 'react-router-dom'
import { api } from '../api/client'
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
  const [status, setStatus] = useState<string>('')
  const [loading, setLoading] = useState(false)
  const [selectedKeys, setSelectedKeys] = useState<Key[]>([])
  const [batching, setBatching] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const [p, s] = await Promise.all([
        api<Project>(`/projects/${projectId}`),
        api<{ items: Sample[] }>(
          `/projects/${projectId}/samples${status ? `?review_status=${status}` : ''}`,
        ),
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
  }, [projectId, status])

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
          <Link to={`/projects/${projectId}/quick-review`}>
            <Button type="primary">快速审核</Button>
          </Link>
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
          allowClear
          placeholder="审核状态"
          style={{ width: 140 }}
          value={status || undefined}
          onChange={(v) => setStatus(v || '')}
          options={(Object.keys(REVIEW_STATUS_LABEL) as ReviewStatus[]).map((k) => ({
            value: k,
            label: REVIEW_STATUS_LABEL[k],
          }))}
        />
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
        dataSource={items}
        scroll={{ x: 760 }}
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
                to={`/projects/${projectId}/samples/${id}`}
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
            title: 'external_id',
            dataIndex: 'external_id',
            width: 160,
            ellipsis: true,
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
                <Link to={`/projects/${projectId}/samples/${row.id}`}>详细</Link>
                <Link to={`/projects/${projectId}/quick-review?sample=${row.id}`}>
                  快速
                </Link>
              </Space>
            ),
          },
        ]}
      />
    </div>
  )
}
