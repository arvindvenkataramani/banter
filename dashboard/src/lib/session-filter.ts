// Matches a session name against filter patterns; `*` stands for any run of
// characters and every other character is literal. A pattern covers the whole name.
function patternRegex(pattern: string): RegExp {
  const body = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')
  return new RegExp(`^${body}$`)
}

export function isHiddenSession(name: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => patternRegex(pattern).test(name))
}
