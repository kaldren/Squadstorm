import { describe, expect, it } from 'vitest'
import { agentEnv } from '../src/shared/terminal-env'

describe('agentEnv', () => {
  it('drops NO_COLOR', () => {
    expect(agentEnv({ NO_COLOR: '1', HOME: '/h' }, undefined, '/bin')).not.toHaveProperty('NO_COLOR')
    expect(agentEnv({ NO_COLOR: '' }, undefined, '/bin')).not.toHaveProperty('NO_COLOR')
  })

  it('drops a FORCE_COLOR that disables color, keeps one that enables it', () => {
    expect(agentEnv({ FORCE_COLOR: '0' }, undefined, '/bin')).not.toHaveProperty('FORCE_COLOR')
    expect(agentEnv({ FORCE_COLOR: 'false' }, undefined, '/bin')).not.toHaveProperty('FORCE_COLOR')
    expect(agentEnv({ FORCE_COLOR: '1' }, undefined, '/bin').FORCE_COLOR).toBe('1')
  })

  it('keeps the rest of the environment and sets the terminal variables', () => {
    const env = agentEnv(
      { HOME: '/h', API_KEY: 'k', PATH: '/old', TERM: 'dumb', COLORTERM: '', UNSET: undefined },
      { CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN: '1' },
      '/new/bin'
    )
    expect(env).toEqual({
      HOME: '/h',
      API_KEY: 'k',
      CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN: '1',
      PATH: '/new/bin',
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor'
    })
  })
})
