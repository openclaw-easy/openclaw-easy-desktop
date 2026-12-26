import { useEffect } from 'react'
import { create } from 'zustand'

interface UnsavedState {
  /** A text on the open page has changes that are not saved. */
  unsaved: boolean
  /** What happens once the person agrees to lose them. */
  leave: (() => void) | null
  discard: () => void
  stay: () => void
}

export const useUnsavedStore = create<UnsavedState>((set, get) => ({
  unsaved: false,
  leave: null,
  discard: () => {
    const { leave } = get()
    set({ leave: null })
    leave?.()
  },
  stay: () => set({ leave: null }),
}))

/** Reports what is open right now. One thing at a time can be edited. */
export function useUnsaved(changed: boolean): void {
  useEffect(() => {
    useUnsavedStore.setState({ unsaved: changed })
    return () => useUnsavedStore.setState({ unsaved: false })
  }, [changed])
}

/** Everything that would close an open text goes through here. */
export function askBeforeLosing(go: () => void): void {
  if (useUnsavedStore.getState().unsaved) useUnsavedStore.setState({ leave: go })
  else go()
}
