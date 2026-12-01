import { useEffect, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Spin } from 'antd'
import { clearSession, getToken, ssoExchange } from './api/client'
import { onRemoteLogout } from './api/sso'
import AppLayout from './layouts/AppLayout'
import LoginPage from './pages/LoginPage'
import ProjectsPage from './pages/ProjectsPage'
import SamplesPage from './pages/SamplesPage'
import ProjectHelpPage from './pages/ProjectHelpPage'
import DetailReviewPage from './pages/DetailReviewPage'
import QuickReviewPage from './pages/QuickReviewPage'
import MetricsPage from './pages/MetricsPage'
import SharedProjectPage from './pages/SharedProjectPage'
import SharedSamplePage from './pages/SharedSamplePage'

const basenames = (() => {
  const raw = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')
  return raw || undefined
})()

export default function App() {
  const [ready, setReady] = useState(false)
  const [authed, setAuthed] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      if (getToken()) {
        if (!cancelled) {
          setAuthed(true)
          setReady(true)
        }
        return
      }
      const ok = await ssoExchange()
      if (!cancelled) {
        setAuthed(ok)
        setReady(true)
      }
    })()
    return onRemoteLogout(() => {
      clearSession({ broadcast: false })
      setAuthed(false)
    })
  }, [])

  if (!ready) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', height: '100%' }}>
        <Spin />
      </div>
    )
  }

  return (
    <BrowserRouter basename={basenames}>
      <Routes>
        <Route
          path="/login"
          element={
            authed ? (
              <Navigate to="/" replace />
            ) : (
              <LoginPage onLoggedIn={() => setAuthed(true)} />
            )
          }
        />
        {/* 只读分享：免登录 */}
        <Route path="/s/:token" element={<SharedProjectPage />} />
        <Route path="/s/:token/samples/:sampleId" element={<SharedSamplePage />} />
        <Route
          element={
            authed ? (
              <AppLayout onLogout={() => setAuthed(false)} />
            ) : (
              <Navigate to="/login" replace />
            )
          }
        >
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/projects/:projectId" element={<SamplesPage />} />
          <Route
            path="/projects/:projectId/help"
            element={<ProjectHelpPage />}
          />
          <Route
            path="/projects/:projectId/samples/:sampleId"
            element={<DetailReviewPage />}
          />
          <Route
            path="/projects/:projectId/quick-review"
            element={<QuickReviewPage />}
          />
          <Route path="/projects/:projectId/metrics" element={<MetricsPage />} />
        </Route>
        <Route path="*" element={<Navigate to={authed ? '/' : '/login'} replace />} />
      </Routes>
    </BrowserRouter>
  )
}
