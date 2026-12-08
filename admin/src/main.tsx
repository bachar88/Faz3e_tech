import '@fontsource-variable/ibm-plex-sans/wght.css'
import '@fontsource/ibm-plex-sans-arabic/arabic-400.css'
import '@fontsource/ibm-plex-sans-arabic/arabic-600.css'
import './index.css'

import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { registerSW } from 'virtual:pwa-register'

import { queryClient } from './api/queries'
import { router } from './app/router'

performance.setResourceTimingBufferSize(2000)

const startVitals = () => void import('./hud/vitals').then((vitals) => vitals.startVitals())
if (document.readyState === 'complete') startVitals()
else window.addEventListener('load', startVitals, { once: true })

const root = document.getElementById('root')
if (!root) throw new Error('index.html is missing #root')

registerSW()

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
)
