import type { RequestPublic } from '../api/requests'

export function isLive(request: Pick<RequestPublic, 'status'>): boolean {
  return request.status === 'open' || request.status === 'accepted'
}

export function isAuthor(request: Pick<RequestPublic, 'author'>, nickname: string | undefined): boolean {
  return nickname !== undefined && request.author.nickname.toLowerCase() === nickname.toLowerCase()
}
