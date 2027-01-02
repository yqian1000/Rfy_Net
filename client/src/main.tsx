import { createRoot } from 'react-dom/client'
import { Auth } from './Auth.tsx'

const phone = /iPhone|iPod|Android.*Mobile|Windows Phone/i.test(navigator.userAgent)
if (phone) {
  const orientation = matchMedia('(orientation: landscape)')
  function updateOrientation() {
    // A software keyboard can shorten the viewport while the phone stays upright.
    const sideways = screen.orientation?.type?.startsWith('landscape') ?? orientation.matches
    document.documentElement.classList.toggle('phoneLandscape', sideways)
  }
  screen.orientation?.addEventListener('change', updateOrientation)
  orientation.addEventListener('change', updateOrientation)
  updateOrientation()
}
createRoot(document.body).render(<Auth />)
