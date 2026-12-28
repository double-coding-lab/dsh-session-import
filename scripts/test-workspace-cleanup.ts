/**
 * Workspace cleanup self-check: detaching the last session must unregister the
 * workspace record (the directory and session logs stay), while a workspace
 * that still has another session must be left alone.
 *
 *   node scripts/test-workspace-cleanup.ts
 */
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ImportStateStore } from '../src/host/state.ts'
import { retractImport } from '../src/host/service.ts'
import { attachSessionToWorkspace, detachSessionFromWorkspaces } from '../src/host/workspaces.ts'

const home = await mkdtemp(join(tmpdir(), 'dsh-workspace-test-'))

try {
  await mkdir(join(home, 'storages'), { recursive: true })
  const file = join(home, 'storages', 'workspace.json')
  const records = {
    a: { path: 'E:\\projects\\only-import', title: 'only-import', sessionIds: ['import-a'], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
    b: { path: 'E:\\projects\\shared', title: 'shared', sessionIds: ['import-b', 'native-c'], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
  }
  await writeFile(file, `${JSON.stringify({
    unit: { name: 'workspace', version: 1 },
    global: { initialized: true, workspaceIds: ['a', 'b'] },
    tables: { workspaces: records },
  }, null, 2)}\n`, 'utf8')

  const changed = await detachSessionFromWorkspaces(home, 'import-a')
  if (!changed) throw new Error('detach 没有报告变更')

  let store = JSON.parse(await readFile(file, 'utf8')) as {
    global: { workspaceIds: string[] }
    tables: { workspaces: Record<string, { sessionIds: string[] }> }
  }
  if (store.tables.workspaces['a'] !== undefined) throw new Error('最后一个会话撤回后工作区 a 仍存在')
  if (store.global.workspaceIds.includes('a')) throw new Error('global.workspaceIds 仍包含 a')
  if (store.tables.workspaces['b'] === undefined) throw new Error('仍有会话的工作区 b 被误删')

  await detachSessionFromWorkspaces(home, 'import-b')
  store = JSON.parse(await readFile(file, 'utf8')) as typeof store
  if (store.tables.workspaces['b'] === undefined) throw new Error('b 还有 native-c，不应删除')
  if (store.tables.workspaces['b']?.sessionIds.includes('import-b')) throw new Error('import-b 未从 b 移除')

  // The live workspace registry computes membership from the session header.
  // Retraction must detach before deleting that header, or the registry can no
  // longer see the session and leaves an empty workspace behind.
  process.env.DSH_HOME = home
  const sessionId = 'import-claude-code-retract-order'
  const sessionDir = join(home, 'sessions', '--proj--', sessionId)
  await mkdir(sessionDir, { recursive: true })
  const state = new ImportStateStore(join(home, 'session-import', 'state.json'))
  await state.upsert({
    providerId: 'claude-code',
    sourceSessionId: 'source-retract-order',
    sourcePath: 'E:\source\retract-order.jsonl',
    fingerprint: { bytes: 1, mtimeMs: 1, headHash: 'order' },
    dshSessionId: sessionId,
    importedTurns: 1,
    importedEventCount: 1,
    prefixHash: 'order',
    importedAt: 1,
    lastImportAt: 1,
    status: 'ok',
  })
  let detachedBeforeDelete = false
  await retractImport('claude-code', 'source-retract-order', {
    attach: async () => ({ attached: false }),
    detach: async id => {
      if (!existsSync(join(home, 'sessions', '--proj--', id))) {
        throw new Error('会话日志已被删除，在线工作区已无法识别该会话')
      }
      detachedBeforeDelete = true
      return true
    },
  })
  if (!detachedBeforeDelete) throw new Error('撤回未调用工作区 detach')
  if (existsSync(sessionDir)) throw new Error('撤回后会话日志仍存在')
  if ((await state.load())['claude-code:source-retract-order'] !== undefined) throw new Error('撤回后账本记录仍存在')

  // DSH 0.4+ stores workspace directories in `tables.environments` (domain v3).
  await writeFile(file, `${JSON.stringify({
    unit: { name: 'workspace', version: 3 },
    global: { initialized: true, workspaceIds: ['v3-existing'], archivedSessionIds: [], pinnedSessionIds: [] },
    tables: {
      workspaces: {
        'v3-existing': {
          title: 'v3-proj',
          defaultEnvironmentId: 'env-1',
          sessionIds: ['native-1'],
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      },
      environments: {
        'env-1': {
          resources: [{ kind: 'dir', path: 'E:\\projects\\v3-proj' }],
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      },
    },
  }, null, 2)}\n`, 'utf8')

  const matchedV3 = await attachSessionToWorkspace(home, 'import-v3-a', 'e:/projects/v3-proj/')
  if (!matchedV3.attached || matchedV3.created === true || matchedV3.workspacePath !== 'E:\\projects\\v3-proj') {
    throw new Error(`v3 既有工作区匹配失败：${JSON.stringify(matchedV3)}`)
  }
  const createdV3 = await attachSessionToWorkspace(home, 'import-v3-b', 'E:\\projects\\v3-new')
  if (!createdV3.attached || createdV3.created !== true) {
    throw new Error(`v3 新建工作区失败：${JSON.stringify(createdV3)}`)
  }
  const v3Store = JSON.parse(await readFile(file, 'utf8')) as {
    global: { workspaceIds: string[] }
    tables: {
      workspaces: Record<string, { defaultEnvironmentId?: string; path?: string; sessionIds: string[] }>
      environments: Record<string, { resources: Array<{ kind: string; path: string }> }>
    }
  }
  const newWsEntry = Object.entries(v3Store.tables.workspaces).find(([id]) => id !== 'v3-existing')
  if (newWsEntry === undefined || newWsEntry[1].path !== undefined || newWsEntry[1].defaultEnvironmentId === undefined) {
    throw new Error('v3 新建工作区未写入 defaultEnvironmentId')
  }
  const newEnvId = newWsEntry[1].defaultEnvironmentId
  if (v3Store.tables.environments[newEnvId]?.resources[0]?.path !== 'E:\\projects\\v3-new') {
    throw new Error('v3 新建工作区未写入对应 environment 记录')
  }
  await detachSessionFromWorkspaces(home, 'import-v3-b')
  const v3AfterDetach = JSON.parse(await readFile(file, 'utf8')) as typeof v3Store
  if (v3AfterDetach.tables.workspaces[newWsEntry[0]] !== undefined) {
    throw new Error('v3 空工作区未清理')
  }
  if (v3AfterDetach.tables.environments[newEnvId] !== undefined) {
    throw new Error('v3 空工作区对应的 environment 未同步清理')
  }

  console.log('✅ 工作区清理自检通过（v1/v2 与 v3 环境模型均已验证）')
} finally {
  await rm(home, { recursive: true, force: true })
}
