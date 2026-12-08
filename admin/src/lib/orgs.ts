import type { Schemas } from '../api/client'

export type OrgKind = Schemas['OrgCreate']['kind']

export const ORG_KIND_LABEL: Record<OrgKind, string> = {
  hospital: 'Hospital',
  blood_center: 'Blood center',
  association: 'Association',
  civil_protection: 'Civil protection',
  other: 'Other',
}
