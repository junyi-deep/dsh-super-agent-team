// A local, host-only extension point. A connector supplies stable IDs after it
// has authenticated the sender. No credentials, webhook or browser RPC.
export type TeamOrigin = {
  connector: string
  tenant: string
  account: string
  kind: 'dm' | 'group'
  conversation: string
  thread?: string
  sender: string
}
export type TeamBinding = { botId: string; target: string }
export type TeamTicket = { source: TeamOrigin; binding: TeamBinding; ticket: string }
export type TeamStatus = {
  ticket: string
  code: string
  status: 'pending' | 'active' | 'attention' | 'accepted' | 'cancelled'
  done: number
  total: number
}
export type TeamChange =
  | { kind: 'submit'; binding: TeamBinding; source: TeamOrigin; messageId: string; text: string }
  | (TeamTicket & { kind: 'append'; messageId: string; text: string })
  | (TeamTicket & { kind: 'requestCancel'; messageId: string })

export interface TeamExtensionV1 {
  readonly version: 1
  listBots(): Promise<Array<TeamBinding & { handle: string; accepting: boolean }>>
  change(input: TeamChange): Promise<TeamStatus & { duplicate: boolean }>
  getStatus(input: TeamTicket): Promise<TeamStatus>
  // An invalidation hint only. Recheck access and query the ticket after a restart.
  onChanged(callback: () => void): () => void
}
