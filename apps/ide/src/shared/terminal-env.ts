/**
 * The environment for a tile's process. A tile is a real color terminal, so variables that turn
 * color off are dropped: they usually leak in when the app is started from another tool's shell.
 */
export function agentEnv(
  base: Record<string, string | undefined>,
  providerEnv: Record<string, string> | undefined,
  path: string
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(base)) if (value !== undefined) env[key] = value
  delete env.NO_COLOR
  if (env.FORCE_COLOR === '0' || env.FORCE_COLOR === 'false') delete env.FORCE_COLOR
  return { ...env, ...providerEnv, PATH: path, TERM: 'xterm-256color', COLORTERM: 'truecolor' }
}
