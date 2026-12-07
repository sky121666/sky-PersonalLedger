export interface SessionPort {
  readonly accessToken: string | null
  readonly sessionGeneration: number
  readonly userId?: number | null
  refresh(silent?: boolean, onExpired?: () => void): Promise<boolean>
  clearSession(): void
  onExpired(): void
}

let sessionPort: SessionPort | undefined

export function bindSessionPort(port: SessionPort) {
  sessionPort = port
}

export function getSessionPort(): SessionPort {
  if (!sessionPort) throw new Error('会话尚未连接')
  return sessionPort
}

export function hasSessionPort() {
  return sessionPort !== undefined
}
