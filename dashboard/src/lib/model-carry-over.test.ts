import { describe, expect, test } from 'vitest'
import { carryOverModel } from './model-carry-over'

const MINUTE = 60_000
const now = 1_000_000_000_000
const windowMinutes = 60

const input = (over: Partial<Parameters<typeof carryOverModel>[0]> = {}) => ({
  previous: { model: 'lmstudio/big', lastInteractionAt: now - 10 * MINUTE },
  agentDefault: 'lmstudio/small',
  windowMinutes,
  now,
  ...over,
})

describe('carryOverModel', () => {
  test('a non-default model used within the window is carried over', () => {
    expect(carryOverModel(input())).toBe('lmstudio/big')
  })

  test('an interaction exactly at the window edge counts as inside', () => {
    expect(carryOverModel(input({ previous: { model: 'lmstudio/big', lastInteractionAt: now - windowMinutes * MINUTE } }))).toBe('lmstudio/big')
  })

  test('an interaction one millisecond past the window edge is outside', () => {
    expect(carryOverModel(input({ previous: { model: 'lmstudio/big', lastInteractionAt: now - windowMinutes * MINUTE - 1 } }))).toBeUndefined()
  })

  test('the window is the configured length, not a fixed hour', () => {
    const previous = { model: 'lmstudio/big', lastInteractionAt: now - 10 * MINUTE }
    expect(carryOverModel(input({ previous, windowMinutes: 5 }))).toBeUndefined()
    expect(carryOverModel(input({ previous, windowMinutes: 15 }))).toBe('lmstudio/big')
  })

  test('the agent default is never carried, so the new session keeps following it', () => {
    expect(carryOverModel(input({ previous: { model: 'lmstudio/small', lastInteractionAt: now - MINUTE } }))).toBeUndefined()
  })

  test.each([
    ['no previous session', { previous: null }],
    ['a previous session with no selected model', { previous: { model: null, lastInteractionAt: now - MINUTE } }],
    ['a previous session with no recorded interaction', { previous: { model: 'lmstudio/big' } }],
    ['a previous session whose interaction is null', { previous: { model: 'lmstudio/big', lastInteractionAt: null } }],
  ])('nothing is carried with %s', (_label, over) => {
    expect(carryOverModel(input(over))).toBeUndefined()
  })

  test('a non-default model carries over when the agent has no default to compare against', () => {
    expect(carryOverModel(input({ agentDefault: null }))).toBe('lmstudio/big')
  })
})
