import { useEffect, useState } from 'react'
import {
  Button,
  Card,
  Form,
  Input,
  Space,
  Typography,
  Upload,
  message,
} from 'antd'
import { Link, useParams } from 'react-router-dom'
import { API_BASE, api, getToken } from '../api/client'
import { Project, TASK_TYPE_LABEL } from '../types'

const DEFAULT_OBJECTS_JSON = `[
  {
    "name": "demo",
    "bbox": [10, 10, 120, 120],
    "det_conf": 0.9,
    "cls_conf": 0.8,
    "cls_topk_raw": [
      {"name": "demo", "conf": 0.8},
      {"name": "other", "conf": 0.1}
    ]
  }
]`

export default function ProjectHelpPage() {
  const { projectId = '' } = useParams()
  const [project, setProject] = useState<Project | null>(null)
  const [pushForm] = Form.useForm()

  async function loadProject() {
    try {
      const p = await api<Project>(`/projects/${projectId}`)
      setProject(p)
    } catch (e) {
      message.error((e as Error).message)
    }
  }

  useEffect(() => {
    loadProject()
  }, [projectId])

  async function pushJson() {
    const values = await pushForm.validateFields()
    let objects: unknown[] = []
    try {
      objects = JSON.parse(values.objects_json || '[]')
    } catch {
      message.error('objects JSON 无效')
      return
    }
    try {
      await api(`/projects/${projectId}/samples`, {
        method: 'POST',
        body: JSON.stringify({
          image_url: values.image_url,
          external_id: values.external_id || undefined,
          objects,
        }),
      })
      message.success('已推送')
      pushForm.resetFields(['image_url', 'external_id'])
    } catch (e) {
      message.error((e as Error).message)
    }
  }

  return (
    <div className="page-content-narrow">
      <Space style={{ marginBottom: 16 }} wrap>
        <Link to={`/projects/${projectId}`}>← 样本</Link>
        <Typography.Title level={3} style={{ margin: 0 }}>
          帮助
        </Typography.Title>
        {project && (
          <Typography.Text type="secondary">
            {project.name} · {TASK_TYPE_LABEL[project.task_type]}
          </Typography.Text>
        )}
      </Space>

      {project && (
        <Card
          size="small"
          style={{ marginBottom: 16 }}
          title="推送 Key"
          extra={
            <Button
              size="small"
              onClick={async () => {
                try {
                  const p = await api<Project>(
                    `/projects/${projectId}/api-key/rotate`,
                    { method: 'POST', body: '{}' },
                  )
                  setProject(p)
                  if (p.api_key) {
                    message.success('已轮换')
                  }
                } catch (e) {
                  message.error((e as Error).message)
                }
              }}
            >
              轮换
            </Button>
          }
        >
          {project.api_key ? (
            <Typography.Paragraph copyable style={{ marginBottom: 0 }}>
              {project.api_key}
            </Typography.Paragraph>
          ) : (
            <Typography.Text type="secondary">
              {project.api_key_masked || '已配置'}
            </Typography.Text>
          )}
        </Card>
      )}

      <Card size="small" title="推送样本">
        <Form
          form={pushForm}
          layout="vertical"
          initialValues={{ objects_json: DEFAULT_OBJECTS_JSON }}
        >
          <Form.Item name="image_url" label="图片 URL">
            <Input placeholder="https://…" />
          </Form.Item>
          <Form.Item name="external_id" label="external_id">
            <Input />
          </Form.Item>
          <Form.Item name="objects_json" label="objects">
            <Input.TextArea rows={10} />
          </Form.Item>
          <Space wrap>
            <Button type="primary" onClick={() => void pushJson()}>
              URL 推送
            </Button>
            <Upload
              accept="image/*"
              showUploadList={false}
              customRequest={async ({ file, onError, onSuccess }) => {
                try {
                  const values = pushForm.getFieldsValue()
                  let objects: unknown[] = []
                  try {
                    objects = JSON.parse(values.objects_json || '[]')
                  } catch {
                    throw new Error('objects JSON 无效')
                  }
                  const fd = new FormData()
                  fd.append('file', file as File)
                  fd.append(
                    'payload',
                    JSON.stringify({
                      external_id: values.external_id || undefined,
                      objects,
                    }),
                  )
                  const res = await fetch(
                    `${API_BASE}/projects/${projectId}/samples`,
                    {
                      method: 'POST',
                      headers: {
                        Authorization: `Bearer ${getToken()}`,
                      },
                      body: fd,
                    },
                  )
                  const data = await res.json()
                  if (!res.ok) throw new Error(data.message || '上传失败')
                  onSuccess?.(data)
                  message.success('已上传推送')
                } catch (e) {
                  onError?.(e as Error)
                  message.error((e as Error).message)
                }
              }}
            >
              <Button>上传推送</Button>
            </Upload>
          </Space>
        </Form>
      </Card>
    </div>
  )
}
