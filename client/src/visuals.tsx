import { cardImage, paths, type CardWidth } from '../public/arena.ts'
export const fallback = '/back-sky-reference.png'
export const img = (id?: string, width?: CardWidth) => (id && cardImage(id, width)) || fallback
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
