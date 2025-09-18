import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import 'antd/dist/reset.css'
import App from './App.tsx'
import { SegmentsProvider } from './segmentsContext.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SegmentsProvider>
      <App />
    </SegmentsProvider>
  </StrictMode>,
)
