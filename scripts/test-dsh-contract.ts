/**
 * Validate the mapped fixture with the installed DSH session contract:
 * 0.4.0-rc.1 builds the v4 header and accepts the event log with no repairs.
 */
import { fileURLToPath } from 'node:url'

import {
  buildSessionHeader,
  checkSessionLog,
  SESSION_FORMAT_VERSION,
  SessionId,
  SessionLogOffset,
  type SessionEvent,
} from '@deepseek-ai/dsh-session'

import { mapToDshEvents } from '../src/host/mapper.ts'
import { parseClaudeJsonl } from '../src/host/parsers/claude-jsonl.ts'
import { DEFAULT_IMPORT_OPTIONS } from '../src/shared/types.ts'

const fixture = fileURLToPath(new URL('../fixtures/sample.jsonl', import.meta.url))
const parsed = await parseClaudeJsonl(fixture, { providerId: 'qoder' })
const mapped = mapToDshEvents(parsed.events, DEFAULT_IMPORT_OPTIONS)
const id = SessionId('import-qoder-contract-check')
const header = buildSessionHeader(id, {
  createdAt: parsed.startedAt ?? Date.now(),
  ...(parsed.cwd === undefined ? {} : { cwd: parsed.cwd }),
  isSeeded: false,
  delegationDepth: 0,
})
const checked = checkSessionLog(
  id,
  header,
  mapped.events as unknown as SessionEvent[],
  SessionLogOffset(0),
  'snapshot',
)

if (header.version !== SESSION_FORMAT_VERSION) {
  throw new Error(`DSH 会话格式版本应为 ${SESSION_FORMAT_VERSION}，实际 ${header.version}`)
}
if (checked.events.length !== mapped.events.length) {
  throw new Error(`DSH 契约校验丢事件：映射 ${mapped.events.length} 条，接受 ${checked.events.length} 条`)
}

console.log(`✅ DSH 会话契约自检通过（v${header.version}，${checked.events.length} 条事件）`)
