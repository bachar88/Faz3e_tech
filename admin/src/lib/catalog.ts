import type { Schemas } from '../api/client'

export type Category = Schemas['PinPublic']['category']
export type Need = Schemas['PinPublic']['need']
export type Urgency = Schemas['PinPublic']['urgency']
export type Icon = Schemas['NeedInfo']['icon']

export const CATEGORIES: readonly Category[] = ['transport', 'medical', 'essentials', 'energy']
export const URGENCIES: readonly Urgency[] = [1, 2, 3]

export const CATEGORY_LABEL: Record<Category, string> = {
  transport: 'Transport',
  medical: 'Medical',
  essentials: 'Essentials',
  energy: 'Energy',
}

export const CATEGORY_SHADES: Record<Category, readonly [string, string, string]> = {
  transport: ['#A7C9F3', '#3C80D4', '#1B4D96'],
  medical: ['#F4A9A9', '#DC4F4F', '#9F1D29'],
  essentials: ['#A9DCB3', '#3C9F57', '#1C6633'],
  energy: ['#F6D58E', '#E39A1B', '#A3600B'],
}

export function shade(category: Category, urgency: Urgency): string {
  return CATEGORY_SHADES[category][urgency - 1]
}

export const NEED_ICON: Record<Need, Icon> = {
  flat_tire: 'tire',
  breakdown: 'tire',
  blood: 'drop',
  wheelchair: 'wheel',
  medicine: 'pill',
  oxygen: 'oxygen',
  water: 'bag',
  food: 'bag',
  other_essential: 'bag',
  power_outage: 'bolt',
  generator: 'bolt',
}
