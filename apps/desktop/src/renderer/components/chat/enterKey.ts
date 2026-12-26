interface KeyPress {
  key: string
  shiftKey: boolean
  altKey: boolean
  nativeEvent: { isComposing: boolean }
}

/** Input methods for Chinese and Japanese use Enter to take the word being written. */
export function sendsMessage({ key, shiftKey, altKey, nativeEvent }: KeyPress): boolean {
  return key === 'Enter' && !shiftKey && !altKey && !nativeEvent.isComposing
}
