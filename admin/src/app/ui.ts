import { create } from 'zustand'

const HUD_KEY = 'faz3a.hud'

export const PALETTE_ID = 'command-palette'

function hudWasOn(): boolean {
  try {
    return localStorage.getItem(HUD_KEY) === '1'
  } catch {
    return false
  }
}

type Ui = {
  hud: boolean
  palette: boolean
  toggleHud: () => void
  setPalette: (open: boolean) => void
}

export const useUi = create<Ui>((set, get) => ({
  hud: hudWasOn(),
  palette: false,
  toggleHud: () => {
    const hud = !get().hud
    try {
      localStorage.setItem(HUD_KEY, hud ? '1' : '0')
    } catch {
    }
    set({ hud })
  },
  setPalette: (palette) => set({ palette }),
}))
