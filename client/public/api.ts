import { apiFor } from './config.ts'
export const apiOrigin = apiFor(location.origin)

export function api(path: string, method = 'GET', data?: unknown, signal?: AbortSignal) {
  const options: RequestInit = { method, signal, credentials: 'include', cache: 'no-store' }
  if (data) {
    options.headers = { 'Content-Type': 'application/json' }
    options.body = JSON.stringify(data)
  }
  return fetch(apiOrigin + path, options)
}
