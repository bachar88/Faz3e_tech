export const BUDGETS = {
  pinsP95: 50,
  postRequestP95: 100,
  acceptP95: 80,
  postToAlert: 1000,
  alertToPhoneP50: 3000,
  alertToPhoneP95: 8000,
} as const

export const ROUTE_BUDGETS: Readonly<Record<string, number>> = {
  'GET /pins': BUDGETS.pinsP95,
  'POST /requests': BUDGETS.postRequestP95,
  'POST /requests/{request_id}/accept': BUDGETS.acceptP95,
}

export const PAGE_BUDGETS = {
  jsKb: 150,
  lcpMs: 2500,
  inpMs: 200,
  cls: 0.1,
  fps: 55,
} as const
