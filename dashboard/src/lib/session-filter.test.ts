import { describe, expect, test } from 'vitest'
import { isHiddenSession } from './session-filter'

describe('isHiddenSession', () => {
  test.each([
    ['a leading * covers a name with one colon', '*:heartbeat', 'main:heartbeat', true],
    ['* matches across colons', '*:heartbeat', 'dashboard:x:heartbeat', true],
    ['a pattern must match the whole name, not a substring', '*:heartbeat', 'heartbeat-notes', false],
    ['a literal pattern hides exactly that name', 'probe', 'probe', true],
    ['a literal pattern does not hide a longer name', 'probe', 'probe-2', false],
    ['a literal pattern does not hide a name it is the tail of', 'probe', 'my-probe', false],
    ['a trailing * hides everything under the prefix', 'discord:slash:*', 'discord:slash:123', true],
    ['a trailing * matches the empty run', 'discord:slash:*', 'discord:slash:', true],
    ['a trailing * pattern does not hide the bare prefix without its colon', 'discord:slash:*', 'discord:slash', false],
    ['a trailing * pattern leaves a sibling prefix alone', 'discord:slash:*', 'discord:channel:1', false],
    ['an interior * spans any run', 'discord:*:webchat-ui', 'discord:channel:webchat-ui', true],
    ['a bare * hides every name', '*', 'anything:at:all', true],
  ])('%s', (_label, pattern, name, hidden) => {
    expect(isHiddenSession(name, [pattern])).toBe(hidden)
  })

  test.each([
    ['.', 'a.b', 'a.b', true],
    ['.', 'a.b', 'axb', false],
    ['+', 'a+b', 'a+b', true],
    ['+', 'a+b', 'aab', false],
    ['(', 'x(1)', 'x(1)', true],
    ['(', 'x(1)', 'x1', false],
    ['[', 'x[a]', 'xa', false],
    ['?', 'x?', 'x', false],
  ])('regex metacharacter %s is literal: pattern %s against %s', (_char, pattern, name, hidden) => {
    expect(isHiddenSession(name, [pattern])).toBe(hidden)
  })

  test('a name is hidden when any one of several patterns matches it', () => {
    const patterns = ['probe', 'discord:slash:*', '*:heartbeat']
    expect(isHiddenSession('main:heartbeat', patterns)).toBe(true)
    expect(isHiddenSession('probe', patterns)).toBe(true)
    expect(isHiddenSession('ios-3f2a', patterns)).toBe(false)
  })

  test('an empty pattern list hides nothing', () => {
    expect(isHiddenSession('main:heartbeat', [])).toBe(false)
  })
})
