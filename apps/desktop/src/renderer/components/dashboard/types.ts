export type LogEntry = string | {
  timestamp?: string
  level?: string
  message?: string
  fullEntry?: string
}
