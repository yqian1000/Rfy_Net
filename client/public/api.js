import { apiFor } from './config.js'
export const apiOrigin = apiFor(location.origin)

export function api(path, method = 'GET', data, signal) {
  const options = { method, signal, credentials: 'include', cache: 'no-store' }
  if (data) {
    options.headers = { 'Content-Type':'application/json' }
    options.body = JSON.stringify(data)
  }
  return fetch(apiOrigin + path, options)
}
