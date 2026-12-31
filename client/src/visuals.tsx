import images from '../public/card-images.js'
import { paths } from '../public/arena.js'
export const fallback = '/back-sky-reference.png'
export const img = (id?: string) => (id && (images as Record<string, string>)[id]) || fallback
export function Icon({ id }: { id: keyof typeof paths }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[id]} />
    </svg>
  )
}
