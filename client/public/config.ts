// Public URLs only. The static site and local HTTP server use the same configuration.
export const webPort = 5173
export function apiFor(origin: string) {
  if (origin.startsWith('https://')) return origin
  if (origin === 'http://localhost:5390') return 'http://localhost:5391'
  if (origin === 'http://localhost:5290') return 'http://localhost:5291'
  return 'http://localhost:5180'
}
