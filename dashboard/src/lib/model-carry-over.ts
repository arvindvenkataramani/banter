const MINUTE_MS = 60_000

export interface CarryOverInput {
  // The previous chat's selected model (qualified) and the gateway's record of its last user interaction.
  previous: { model?: string | null; lastInteractionAt?: number | null } | null
  agentDefault: string | null
  windowMinutes: number
  now: number
}

// The model a new chat should be created with, or undefined to follow the agent's default.
export function carryOverModel({ previous, agentDefault, windowMinutes, now }: CarryOverInput): string | undefined {
  if (!previous?.model || previous.lastInteractionAt == null) return undefined
  if (previous.model === agentDefault) return undefined
  if (now - previous.lastInteractionAt > windowMinutes * MINUTE_MS) return undefined
  return previous.model
}
