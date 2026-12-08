import createClient, { type Middleware } from 'openapi-fetch'

import { countInFlight } from './inflight'
import type { components, paths } from './schema'

export const API_BASE = import.meta.env.VITE_API_BASE ?? '/api'

export type Schemas = components['schemas']
export type ApiErrorBody = Schemas['ErrorResponse']

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

const csrfHeader: Middleware = {
  onRequest({ request }) {
    if (!SAFE_METHODS.has(request.method)) request.headers.set('X-Faz3a', '1')
    return request
  },
}

export const api = createClient<paths>({ baseUrl: API_BASE, credentials: 'include' })
api.use(csrfHeader, countInFlight)

export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

function isErrorBody(value: unknown): value is ApiErrorBody {
  return typeof value === 'object' && value !== null && 'error' in value
}

export function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (result.data !== undefined) return result.data
  const { error, response } = result
  if (isErrorBody(error)) throw new ApiError(response.status, error.error.code, error.error.message)
  if (response.ok) return undefined as T
  throw new ApiError(response.status, 'http_error', `The API answered ${response.status}.`)
}
