import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { loadState, saveState } from '../src/main/store'

const { getPath } = vi.hoisted(() => ({ getPath: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath } }))

it('reopening during a failed save still reads the last good workspace', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'squadstorm-store-'))
  getPath.mockReturnValue(profile)
  const state = {
    workspaces: [{ id: 'w', path: '/app', name: 'app', agents: [], brief: 'Keep this project' }],
    activeWorkspaceId: 'w'
  }
  await writeFile(join(profile, 'state.json'), JSON.stringify(state))
  // Fail the temporary write without disturbing state.json.
  await mkdir(join(profile, 'state.json.tmp'))
  const save = saveState({ ...state, workspaces: [] })
  const load = loadState()
  await expect(save).rejects.toThrow()
  await expect(load).resolves.toEqual(state)
})
