import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const base = process.env.VITE_BASE || env.VITE_BASE || '/'
  return {
    base,
    plugins: [react()],
    server: {
      port: 5180,
      proxy: {
        '/api': 'http://127.0.0.1:9300',
      },
    },
  }
})
