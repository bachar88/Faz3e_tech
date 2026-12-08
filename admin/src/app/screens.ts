import { useMeta } from '../api/requests'

export const SCREENS = [
  { to: '/', label: 'Map', end: true, devTools: false },
  { to: '/cockpit', label: 'Cockpit', end: false, devTools: false },
  { to: '/inspector', label: 'Inspector', end: false, devTools: false },
  { to: '/privacy', label: 'Privacy', end: false, devTools: true },
  { to: '/sim', label: 'Simulator', end: false, devTools: true },
] as const

export function useScreens() {
  const devTools = useMeta().data?.dev_tools ?? false
  return SCREENS.filter((screen) => devTools || !screen.devTools)
}

export const MAP_SHEETS = ['/r/:id', '/post', '/helper', '/list', '/org', '/review', '/assistant'] as const
