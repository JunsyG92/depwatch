import type { DepWatchApi } from '../../preload/api'

declare global {
  interface Window {
    depwatch: DepWatchApi
  }
}

export {}
