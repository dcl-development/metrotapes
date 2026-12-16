import { useSyncExternalStore } from 'react'
import { getSoundMuted, setSoundMuted, subscribeSound } from '../lib/sound'

export function useSoundMuted() {
  const muted = useSyncExternalStore(
    (onStoreChange) => subscribeSound(() => onStoreChange()),
    () => getSoundMuted(),
    () => false,
  )
  return [muted, setSoundMuted]
}