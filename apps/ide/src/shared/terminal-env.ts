/** The environment for a tile's process. */
export function agentEnv(
  base: Record<string, string | undefined>,
  providerEnv: Record<string, string> | undefined,
  path: string
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(base)) if (value !== undefined) env[key] = value
  return { ...env, ...providerEnv, PATH: path, TERM: 'xterm-256color', COLORTERM: 'truecolor' }
}
