import { useState } from 'react'
import { Button, Card, Form, Input, Space, Tabs, Typography, message } from 'antd'
import { api, setSession } from '../api/client'

export default function LoginPage({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [sending, setSending] = useState(false)
  const [loading, setLoading] = useState(false)
  const [smsForm] = Form.useForm()
  const [pwdForm] = Form.useForm()

  async function sendCode() {
    const phone = smsForm.getFieldValue('phone')
    if (!phone) {
      message.warning('请填写手机号')
      return
    }
    setSending(true)
    try {
      await api('/auth/sms/send', { method: 'POST', body: JSON.stringify({ phone }) })
      message.success('验证码已发送（开发态可用 000000）')
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setSending(false)
    }
  }

  async function onSms(values: { phone: string; code: string }) {
    setLoading(true)
    try {
      const data = await api<{ token: string; manager_token?: string }>('/auth/sms/login', {
        method: 'POST',
        body: JSON.stringify(values),
      })
      setSession(data.token, data.manager_token)
      onLoggedIn()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  async function onPwd(values: { account: string; password: string }) {
    setLoading(true)
    try {
      const data = await api<{ token: string; manager_token?: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          account: values.account,
          password: values.password,
        }),
      })
      setSession(data.token, data.manager_token)
      onLoggedIn()
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{ minHeight: '100%', display: 'grid', placeItems: 'center', padding: 24 }}>
      <Card className="page-narrow" title="hipp-metric" style={{ width: '100%' }}>
        <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
          模型结果评估与人工审核
        </Typography.Paragraph>
        <Tabs
          items={[
            {
              key: 'sms',
              label: '验证码',
              children: (
                <Form form={smsForm} layout="vertical" onFinish={onSms}>
                  <Form.Item name="phone" label="手机号" rules={[{ required: true }]}>
                    <Input placeholder="手机号" />
                  </Form.Item>
                  <Form.Item label="验证码" required>
                    <Space.Compact style={{ width: '100%' }}>
                      <Form.Item name="code" noStyle rules={[{ required: true, message: '请填写验证码' }]}>
                        <Input placeholder="验证码" />
                      </Form.Item>
                      <Button loading={sending} onClick={sendCode}>
                        获取
                      </Button>
                    </Space.Compact>
                  </Form.Item>
                  <Button type="primary" htmlType="submit" block loading={loading}>
                    登录
                  </Button>
                </Form>
              ),
            },
            {
              key: 'pwd',
              label: '密码',
              children: (
                <Form form={pwdForm} layout="vertical" onFinish={onPwd}>
                  <Form.Item
                    name="account"
                    label="账号"
                    rules={[{ required: true, message: '请填写账号' }]}
                  >
                    <Input placeholder="手机号或管理账号" autoComplete="username" />
                  </Form.Item>
                  <Form.Item name="password" label="密码" rules={[{ required: true }]}>
                    <Input.Password autoComplete="current-password" />
                  </Form.Item>
                  <Button type="primary" htmlType="submit" block loading={loading}>
                    登录
                  </Button>
                </Form>
              ),
            },
          ]}
        />
      </Card>
    </div>
  )
}
