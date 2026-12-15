/**
 * Projection-cache warm self-test.
 *
 * Covers both host generations: DSH 0.3+ reads and checkpoints through the
 * session-data adapter (`cachedValues`/`warm`), while DSH 0.2.x still uses
 * `coldSnapshot`/`cachedSnapshot`.
 *
 *   node scripts/test-projection-cache.ts
 */
import type { DshEvent } from '../src/host/mapper.ts'
import type { PersistencePort, ProjectionCachePort, SessionHeaderLike } from '../src/host/importer.ts'
import { warmProjectionCache } from '../src/host/service.ts'

const header: SessionHeaderLike = { version: 4, id: 'fake-session', createdAt: 1, cwd: 'D:\\demo', isSeeded: false }
const events = [{ type: 'session/title', seq: 0, time: 1, data: { title: '测试标题' } }] as unknown as DshEvent[]
const persistence = {
  create: async () => { throw new Error('unused') },
  open: async () => { throw new Error('unused') },
  stat: async () => ({ header }),
} as unknown as PersistencePort

const problems: string[] = []
const check = (ok: boolean, label: string): void => { if (!ok) problems.push(label) }

{
  let cached = false
  let warmCalls = 0
  const port: ProjectionCachePort = {
    cachedValues: () => (cached ? { values: { title: '测试标题' } } : undefined),
    warm: async () => {
      warmCalls += 1
      cached = true
      return true
    },
  }
  const ok = await warmProjectionCache(persistence, port, 'fake-session', { header, events })
  check(ok, '0.3 host warm succeeds')
  check(warmCalls === 1, '0.3 host warm called once')
}

{
  let warmCalls = 0
  const port: ProjectionCachePort = {
    cachedValues: () => ({ values: { title: '已有标题' } }),
    warm: async () => {
      warmCalls += 1
      return true
    },
  }
  const ok = await warmProjectionCache(persistence, port, 'fake-session', { header, events })
  check(ok, '0.3 cached title short-circuits')
  check(warmCalls === 0, '0.3 cached title skips warm')
}

{
  const port: ProjectionCachePort = {
    cachedValues: () => undefined,
    warm: async () => false,
  }
  const ok = await warmProjectionCache(persistence, port, 'fake-session', { header, events })
  check(!ok, '0.3 warm failure reports false')
}

{
  let coldCalls = 0
  let ready = false
  const port: ProjectionCachePort = {
    coldSnapshot: () => {
      coldCalls += 1
      ready = true
      return undefined
    },
    cachedSnapshot: () => (ready ? { values: { title: '旧宿主标题' } } : undefined),
  }
  const ok = await warmProjectionCache(persistence, port, 'fake-session', { header, events })
  check(ok, '0.2 host legacy warm succeeds')
  check(coldCalls === 1, '0.2 host coldSnapshot called once')
}

{
  const port: ProjectionCachePort = {
    cachedValues: () => undefined,
  }
  const ok = await warmProjectionCache(persistence, port, 'fake-session', { header, events })
  check(!ok, '0.3 host without warm reports false')
}

if (problems.length > 0) {
  console.error('projection cache tests failed:')
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}
console.log('projection cache tests: passed')
