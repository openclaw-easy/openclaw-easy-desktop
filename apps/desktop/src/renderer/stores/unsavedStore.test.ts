import { beforeEach, describe, expect, it, vi } from 'vitest'
import { askBeforeLosing, useUnsavedStore } from './unsavedStore'

const store = () => useUnsavedStore.getState()

beforeEach(() => useUnsavedStore.setState({ unsaved: false, leave: null }))

describe('askBeforeLosing', () => {
  it('goes on at once when everything is saved', () => {
    const go = vi.fn()
    askBeforeLosing(go)
    expect(go).toHaveBeenCalledOnce()
    expect(store().leave).toBeNull()
  })

  it('waits for the answer when something is not saved', () => {
    useUnsavedStore.setState({ unsaved: true })
    const go = vi.fn()
    askBeforeLosing(go)
    expect(go).not.toHaveBeenCalled()
    store().discard()
    expect(go).toHaveBeenCalledOnce()
    expect(store().leave).toBeNull()
  })

  it('stays after "Cancel", and asks again the next time', () => {
    useUnsavedStore.setState({ unsaved: true })
    const first = vi.fn()
    const second = vi.fn()
    askBeforeLosing(first)
    store().stay()
    expect(store().leave).toBeNull()
    askBeforeLosing(second)
    store().discard()
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledOnce()
  })
})
