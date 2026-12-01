import { useEffect, useState } from 'react'
import { Button, Form, Input, Modal, Select, Space, Table, Tag, Tooltip, Typography, message } from 'antd'
import { Link } from 'react-router-dom'
import { api } from '../api/client'
import { Project, TASK_TYPE_LABEL, TaskType } from '../types'

export default function ProjectsPage() {
  const [items, setItems] = useState<Project[]>([])
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)
  const [form] = Form.useForm()

  async function load() {
    setLoading(true)
    try {
      const data = await api<{ items: Project[] }>('/projects')
      setItems(data.items || [])
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  async function create() {
    const values = await form.validateFields()
    const labels = String(values.labels || '')
      .split(/[,，\n]/)
      .map((s: string) => s.trim())
      .filter(Boolean)
    try {
      const created = await api<Project>('/projects', {
        method: 'POST',
        body: JSON.stringify({
          name: values.name,
          task_type: values.task_type,
          labels,
        }),
      })
      if (created.api_key) {
        Modal.success({
          title: '项目已创建 · 请保存 api_key',
          content: created.api_key,
          width: 560,
        })
      } else {
        message.success('已创建')
      }
      setOpen(false)
      form.resetFields()
      load()
    } catch (e) {
      message.error((e as Error).message)
    }
  }

  return (
    <div>
      <Space style={{ marginBottom: 16, width: '100%', justifyContent: 'space-between' }}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          评估项目
        </Typography.Title>
        <Button type="primary" onClick={() => setOpen(true)}>
          新建
        </Button>
      </Space>
      <Table
        rowKey="id"
        loading={loading}
        dataSource={items}
        pagination={false}
        scroll={{ x: 1200 }}
        columns={[
          {
            title: '名称',
            dataIndex: 'name',
            render: (name, row) => <Link to={`/projects/${row.id}`}>{name}</Link>,
          },
          {
            title: '类型',
            dataIndex: 'task_type',
            width: 120,
            render: (t: TaskType) => TASK_TYPE_LABEL[t] || t,
          },
          {
            title: '状态',
            dataIndex: 'status',
            width: 100,
            render: (s: string) => <Tag>{s === 'active' ? '进行中' : s}</Tag>,
          },
          {
            title: '样本数',
            dataIndex: 'sample_count',
            width: 88,
            align: 'right',
            render: (n?: number) => n ?? 0,
          },
          {
            title: '待审',
            dataIndex: 'pending_count',
            width: 72,
            align: 'right',
            render: (n?: number) => n ?? 0,
          },
          {
            title: '通过',
            dataIndex: 'passed_count',
            width: 72,
            align: 'right',
            render: (n?: number) => n ?? 0,
          },
          {
            title: '不通过',
            dataIndex: 'failed_count',
            width: 80,
            align: 'right',
            render: (n?: number) => n ?? 0,
          },
          {
            title: '已改',
            dataIndex: 'corrected_count',
            width: 72,
            align: 'right',
            render: (n?: number) => n ?? 0,
          },
          {
            title: '预标注',
            dataIndex: 'pre_anno_sample_count',
            width: 96,
            align: 'right',
            render: (n: number | undefined, row: Project) => (
              <Tooltip title={`预标注框共 ${row.pre_anno_count ?? 0} 个`}>
                <span style={{ color: n ? '#8c8c8c' : '#bfbfbf' }}>
                  {n ?? 0}
                  <span style={{ fontSize: 12, marginLeft: 4 }}>/{row.pre_anno_count ?? 0}</span>
                </span>
              </Tooltip>
            ),
          },
          { title: '创建时间', dataIndex: 'created_at', width: 180 },
          {
            title: '操作',
            width: 260,
            render: (_, row) => (
              <Space>
                <Link to={`/projects/${row.id}`}>样本</Link>
                <Link to={`/projects/${row.id}/quick-review`}>快速审核</Link>
                <Link to={`/projects/${row.id}/metrics`}>算法指标</Link>
              </Space>
            ),
          },
        ]}
      />
      <Modal
        title="新建项目"
        open={open}
        onCancel={() => setOpen(false)}
        onOk={create}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" initialValues={{ task_type: 'detect_cls' }}>
          <Form.Item name="name" label="名称" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="task_type" label="任务类型" rules={[{ required: true }]}>
            <Select
              options={(Object.keys(TASK_TYPE_LABEL) as TaskType[]).map((k) => ({
                value: k,
                label: TASK_TYPE_LABEL[k],
              }))}
            />
          </Form.Item>
          <Form.Item name="labels" label="类表">
            <Input.TextArea placeholder="逗号或换行分隔" rows={3} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
