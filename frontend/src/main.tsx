import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from './lib/query-client'
import './index.css'
import App from './App'

const root = document.getElementById('root')!
const currentPath = window.location.pathname.replace(/\/+$/, '') || '/'
const app = (
  <StrictMode>
    <BrowserRouter>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </BrowserRouter>
  </StrictMode>
)

if (root.dataset.prerendered === currentPath && !window.location.search) {
  hydrateRoot(root, app)
} else {
  createRoot(root).render(app)
}
