import { useEffect, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Button, Form, Input, Layout, Space, Table, Tag, Typography, message } from 'antd'
import { api, clearToken, getToken, setToken } from './api'

const basenames = (() => {
  const raw = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')
  return raw || undefined
})()

function Login({ onOk }: { onOk: () => void }) {
  async function submit(v: { username: string; password: string }) {
    try {
      const data = await api<{ token: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(v),
      })
      setToken(data.token)
      onOk()
    } catch (e) {
      message.error((e as Error).message)
    }
  }
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#eef2f1' }}>
      <Form
        layout="vertical"
        onFinish={submit}
        style={{ width: 360, background: '#fff', padding: 24, borderRadius: 8 }}
      >
        <Typography.Title level={4}>hipp-metric 管理</Typography.Title>
        <Form.Item name="username" label="用户名" rules={[{ required: true }]}>
          <Input />
        </Form.Item>
        <Form.Item name="password" label="密码" rules={[{ required: true }]}>
          <Input.Password />
        </Form.Item>
        <Button type="primary" htmlType="submit" block>
          登录
        </Button>
      </Form>
    </div>
  )
}

function Projects() {
  const [items, setItems] = useState<any[]>([])
  const [loading, setLoading] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const data = await api<{ items: any[] }>('/projects')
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

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Header
        style={{
          background: '#102a2a',
          color: '#fff',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <span>hipp-metric / manager</span>
        <Button
          onClick={() => {
            clearToken()
            location.reload()
          }}
        >
          退出
        </Button>
      </Layout.Header>
      <Layout.Content style={{ padding: 24 }}>
        <Space style={{ marginBottom: 16 }}>
          <Typography.Title level={3} style={{ margin: 0 }}>
            评估项目
          </Typography.Title>
          <Button onClick={load}>刷新</Button>
        </Space>
        <Table
          rowKey="id"
          loading={loading}
          dataSource={items}
          columns={[
            { title: '名称', dataIndex: 'name' },
            { title: '类型', dataIndex: 'task_type', width: 120 },
            { title: '所有者', dataIndex: 'owner_phone', width: 140 },
            {
              title: '样本数',
              dataIndex: 'sample_count',
              width: 88,
              align: 'right' as const,
              render: (n?: number) => n ?? 0,
            },
            {
              title: '待审',
              dataIndex: 'pending_count',
              width: 72,
              align: 'right' as const,
              render: (n?: number) => n ?? 0,
            },
            {
              title: '通过',
              dataIndex: 'passed_count',
              width: 72,
              align: 'right' as const,
              render: (n?: number) => n ?? 0,
            },
            {
              title: '不通过',
              dataIndex: 'failed_count',
              width: 80,
              align: 'right' as const,
              render: (n?: number) => n ?? 0,
            },
            {
              title: '已改',
              dataIndex: 'corrected_count',
              width: 72,
              align: 'right' as const,
              render: (n?: number) => n ?? 0,
            },
            {
              title: '状态',
              dataIndex: 'status',
              width: 100,
              render: (s: string) => <Tag>{s === 'active' ? '进行中' : s}</Tag>,
            },
            { title: '创建时间', dataIndex: 'created_at', width: 180 },
            {
              title: '操作',
              width: 120,
              render: (_: unknown, r: any) => (
                <Button
                  size="small"
                  onClick={async () => {
                    try {
                      await api(`/projects/${r.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({
                          status: r.status === 'active' ? 'archived' : 'active',
                        }),
                      })
                      message.success('已更新')
                      load()
                    } catch (e) {
                      message.error((e as Error).message)
                    }
                  }}
                >
                  {r.status === 'active' ? '归档' : '恢复'}
                </Button>
              ),
            },
          ]}
        />
      </Layout.Content>
    </Layout>
  )
}

export default function App() {
  const [authed, setAuthed] = useState(!!getToken())
  return (
    <BrowserRouter basename={basenames}>
      <Routes>
        <Route
          path="/login"
          element={authed ? <Navigate to="/" replace /> : <Login onOk={() => setAuthed(true)} />}
        />
        <Route path="/" element={authed ? <Projects /> : <Navigate to="/login" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
