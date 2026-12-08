import { createBrowserRouter } from 'react-router'

import { MapScreen } from '../screens/MapScreen'
import { NotFound } from '../screens/NotFound'
import { Shell } from './Shell'
import { loadComposer, loadHelperPanel, loadRequestSheet } from './sheets'

export const router = createBrowserRouter([
  {
    path: '/',
    Component: Shell,
    HydrateFallback: () => null,
    children: [
      {
        Component: MapScreen,
        children: [
          { index: true },
          { path: 'r/:id', lazy: { Component: async () => (await loadRequestSheet()).default } },
          { path: 'post', lazy: { Component: async () => (await loadComposer()).default } },
          { path: 'helper', lazy: { Component: async () => (await loadHelperPanel()).default } },
          { path: 'list', lazy: { Component: async () => (await import('../screens/PinsSheet')).default } },
          { path: 'org', lazy: { Component: async () => (await import('../screens/OrgSheet')).default } },
          { path: 'review', lazy: { Component: async () => (await import('../screens/ReviewSheet')).default } },
          { path: 'assistant', lazy: { Component: async () => (await import('../screens/AssistantSheet')).default } },
        ],
      },
      { path: 'cockpit', lazy: { Component: async () => (await import('../screens/Cockpit')).default } },
      {
        path: 'inspector/:id?',
        lazy: { Component: async () => (await import('../screens/Inspector')).default },
      },
      { path: 'privacy', lazy: { Component: async () => (await import('../screens/Privacy')).default } },
      { path: 'sim', lazy: { Component: async () => (await import('../screens/Simulator')).default } },
      { path: 'signin', lazy: { Component: async () => (await import('../screens/SignIn')).default } },
      { path: '*', Component: NotFound },
    ],
  },
], { basename: import.meta.env.BASE_URL.replace(/\/$/, '') || '/' })
