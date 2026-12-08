export type Persona = {
  id: 'person' | 'helper' | 'organization' | 'admin'
  label: string
  nickname: string
  admin: boolean
}

export const PERSONAS: readonly Persona[] = [
  { id: 'person', label: 'Person in need', nickname: 'AmberIbis', admin: false },
  { id: 'helper', label: 'Helper', nickname: 'BlueFalcon', admin: false },
  { id: 'organization', label: 'Organization', nickname: 'CedarClinic', admin: false },
  { id: 'admin', label: 'Admin', nickname: 'NightOwl', admin: true },
]

export const PERSONAS_ENABLED = import.meta.env.DEV

export function personaFor(nickname: string | undefined): Persona | undefined {
  if (!nickname) return undefined
  return PERSONAS.find((persona) => persona.nickname.toLowerCase() === nickname.toLowerCase())
}
