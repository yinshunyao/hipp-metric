import { Button, Layout, Space, Typography } from 'antd'
import { Link, Outlet, useNavigate } from 'react-router-dom'
import { api, clearSession } from '../api/client'

const { Header, Content } = Layout

export default function AppLayout({ onLogout }: { onLogout: () => void }) {
  const navigate = useNavigate()

  async function logout() {
    try {
      await api('/auth/logout', { method: 'POST', body: '{}' })
    } catch {
      /* ignore */
    }
    clearSession()
    onLogout()
    navigate('/login')
  }

  return (
    <div className="app-shell">
      <Header className="app-header" style={{ background: 'transparent', height: 'auto', lineHeight: 'normal', padding: 0 }}>
        <div className="app-header" style={{ width: '100%' }}>
          <Link to="/" className="app-brand" style={{ textDecoration: 'none', color: 'inherit' }}>
            hipp-metric
          </Link>
          <Space>
            <Typography.Text type="secondary">评估与审核</Typography.Text>
            <Button onClick={logout}>退出</Button>
          </Space>
        </div>
      </Header>
      <Content className="app-main">
        <Outlet />
      </Content>
    </div>
  )
}
