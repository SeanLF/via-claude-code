// biome-ignore-all lint/style/noExcessiveLinesPerFile: over the limit when it was set; #97
import { spawn } from 'node:child_process'
import {
  appendFileSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import * as v2 from '@agentclientprotocol/sdk/experimental/v2/unstable'
import type * as v1 from '@agentclientprotocol/sdk/unstable'
import * as z from 'zod/v4'
import type { AskOption, InboxLine, QuestionReply, RelayLine, RelayQuestion } from '../../hooks/harness/core/wire-relay.ts'
import { connectV1 } from './client-v1.mts'
import { connectV2 } from './client-v2.mts'

type Policy = 'allow' | 'deny' | 'ask'
type Answer = (optionId: string | null) => void
export type AskedCall = {
  readonly toolCallId?: string
  readonly title?: string | null
  readonly fallbackTitle?: string | null
  readonly kind?: string | null
  readonly rawInput?: unknown
}
export type SeenToolCall = AskedCall & { readonly toolCallId: string; readonly status?: string | null }
export type Picked = { outcome: { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' } }
export type Elicitation = v1.CreateElicitationRequest | v2.CreateElicitationRequest
export type ImageBlock = { type: 'image'; mimeType: string; data: string }
export type Inbox = { readonly steer: (text: string) => void; readonly interrupt: (text: string) => void }
export type Shell = {
  readonly input: ReadableStream<Uint8Array>
  readonly output: WritableStream<Uint8Array>
  readonly prompt: string
  readonly cwd: string
  readonly forget: string | undefined
  readonly out: (event: RelayLine | v2.UpdateSessionNotification) => void
  readonly fail: (message: string) => never
  readonly end: (message: string) => never
  readonly reason: (error: unknown) => string
  readonly stop: (code: number) => Promise<void>
  readonly attached: (text: string) => ImageBlock[]
  readonly savedUpdate: (update: v2.SessionUpdate) => v2.SessionUpdate
  readonly rememberToolCall: (call: SeenToolCall) => void
  readonly ask: (call: AskedCall, options: readonly AskOption[]) => Picked | Promise<Picked>
  readonly elicit: (request: Elicitation, signal: AbortSignal) => QuestionReply | Promise<QuestionReply>
  readonly listen: (inbox: Inbox) => void
  readonly onCancel: (cancel: () => Promise<void>) => void
  readonly onClose: (close: () => Promise<void>) => void
}
export type Driver = (shell: Shell) => Promise<{ readonly stopReason: string | null; readonly failed?: boolean }>

const tracePath = process.env.RELAY_TRACE
if (tracePath) {
  try {
    mkdirSync(dirname(tracePath), { recursive: true, mode: 0o700 })
  } catch {}
}
const trace = (kind: 'prompt' | 'out' | 'inbox', data: unknown) => {
  if (!tracePath) return
  try {
    appendFileSync(tracePath, `${JSON.stringify({ t: new Date().toISOString(), kind, data })}\n`, { mode: 0o600 })
  } catch {}
}
const out = (event: RelayLine | v2.UpdateSessionNotification) => {
  trace('out', event)
  process.stdout.write(`${JSON.stringify(event)}\n`)
}
let agentPid: number | undefined
const end = (message: string): never => {
  process.stderr.write(`acp relay: ${message}\n`)
  try {
    if (agentPid !== undefined) process.kill(-agentPid, 'SIGTERM')
  } catch {}
  process.exit(1)
}
const fail = (message: string): never => {
  out({ relay: 'error', message })
  return end(message)
}
const reason = (error: unknown) => {
  const { message, data } = (error ?? {}) as { message?: unknown; data?: unknown }
  const said = String(message ?? error)
  const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : undefined
  const words =
    typeof data === 'string'
      ? data
      : typeof record?.details === 'string'
        ? record.details
        : typeof record?.message === 'string'
          ? record.message
          : ''
  const cause = words.length > 500 ? `${words.slice(0, 500)}…` : words
  return cause && !said.includes(cause) ? `${said}: ${cause}` : said
}

const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
}
const realOrNone = (path: string) => {
  try {
    return realpathSync(path)
  } catch {
    return undefined
  }
}
const IMAGE_ROOTS = [process.cwd(), `/tmp/claude-${process.getuid?.() ?? ''}`].flatMap((root) => realOrNone(root) ?? [])
const MAGIC: Record<string, (bytes: Buffer) => boolean> = {
  'image/png': (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
  'image/jpeg': (b) => b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  'image/gif': (b) => b.subarray(0, 4).toString('latin1') === 'GIF8',
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
}
const attached = (text: string): ImageBlock[] => {
  const paths = new Set([...text.matchAll(/(?:^|[\s'"`(<])(\/[^\s'"`<>()]+\.(?:png|jpe?g|gif|webp))\b/gi)].map((m) => m[1] as string))
  const blocks: ImageBlock[] = []
  for (const path of paths) {
    if (blocks.length >= 4) break
    const mimeType = IMAGE_TYPES[path.split('.').pop()?.toLowerCase() ?? '']
    const real = realOrNone(path)
    if (!mimeType || !real || !IMAGE_ROOTS.some((root) => real.startsWith(`${root}/`))) continue
    const bytes = readThroughOneOpenNoLinkNoPipe(real, 5 * 1024 * 1024)
    if (bytes && MAGIC[mimeType]?.(bytes)) blocks.push({ type: 'image', mimeType, data: bytes.toString('base64') })
  }
  return blocks
}

const OPEN_NO_LINK_NO_PIPE = constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW
function readThroughOneOpenNoLinkNoPipe(path: string, maxBytes: number): Buffer | undefined {
  let fd: number | undefined
  try {
    fd = openSync(path, OPEN_NO_LINK_NO_PIPE)
    const stat = fstatSync(fd)
    return stat.isFile() && stat.size <= maxBytes ? readFileSync(fd) : undefined
  } catch {
    return undefined
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

const dash = process.argv.indexOf('--')
const [bin, ...args] = dash < 0 ? [] : process.argv.slice(dash + 1)
if (bin === undefined) fail('usage: relay.mjs -- <agent command...>')
const policy = (process.env.RELAY_POLICY ?? 'deny') as Policy
if (!['allow', 'deny', 'ask'].includes(policy)) fail(`RELAY_POLICY must be allow, deny or ask, not ${policy}`)
const cwd = process.cwd()

const forget = process.env.RELAY_DELETE
const prompt = await new Promise<string>((resolve) => {
  if (forget) return resolve('')
  let text = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk: string) => (text += chunk))
  process.stdin.on('end', () => resolve(text))
})
trace('prompt', prompt)

const agent = spawn(bin as string, args, { stdio: ['pipe', 'pipe', 'inherit'], detached: true })
agentPid = agent.pid
agent.on('error', (error) => fail(`could not start ${bin}: ${error.message}`))
let cancel = async () => {}
let close = async () => {}
const stop = async (code: number) => {
  const ended = async () => {
    await cancel()
    await close()
  }
  await Promise.race([ended(), new Promise((resolve) => setTimeout(resolve, 2000))])
  try {
    if (agent.pid !== undefined) process.kill(-agent.pid, 'SIGTERM')
  } catch {}
  process.exit(code)
}
process.on('SIGTERM', () => void stop(0))
process.on('SIGINT', () => void stop(0))
agent.on('exit', (code) => {
  out({ relay: 'agent_exit', code })
  process.exit(code ?? 1)
})

const RUN = `${process.pid}-${Date.now().toString(36)}`
const toolCalls = new Map<string, AskedCall>()
const rememberToolCall = (call: SeenToolCall) => {
  if (call.status === 'completed' || call.status === 'failed' || call.status === 'cancelled') return void toolCalls.delete(call.toolCallId)
  const known = toolCalls.get(call.toolCallId)
  toolCalls.set(call.toolCallId, {
    toolCallId: call.toolCallId,
    title: call.title || known?.title,
    kind: call.kind || known?.kind,
    rawInput: call.rawInput ?? known?.rawInput,
  })
}
const asked = new Map<string, Answer>()
let asks = 0
const questions = new Map<string, (answer: QuestionReply) => void>()
const CANCEL: QuestionReply = { action: 'cancel' }
const files = process.env.RELAY_FILES
const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'audio/wav': 'wav',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'application/pdf': 'pdf',
}
let savedCount = 0
function saved(block: v2.ContentBlock): v2.ContentBlock {
  const media = v2.ContentBlock.isImage(block) || v2.ContentBlock.isAudio(block) ? block : undefined
  const resource = v2.ContentBlock.isResource(block) && 'blob' in block.resource ? { ...block, resource: block.resource } : undefined
  const bytes = media?.data ?? resource?.resource.blob ?? ''
  if (!files || !bytes) return block
  const mimeType = media?.mimeType ?? resource?.resource.mimeType
  const data = Buffer.from(bytes, 'base64')
  const path = join(files, `${RUN}-${++savedCount}.${EXTENSIONS[mimeType ?? ''] ?? 'bin'}`)
  let relay: Record<string, unknown>
  try {
    mkdirSync(files, { recursive: true, mode: 0o700 })
    writeFileSync(path, data, { mode: 0o600 })
    relay = { saved: path, size: data.length }
  } catch (error) {
    relay = { notSaved: reason(error), size: data.length }
  }
  if (resource) return { ...resource, resource: { ...resource.resource, blob: '' }, _meta: { ...resource._meta, relay } }
  return media ? { ...media, data: '', _meta: { ...media._meta, relay } } : block
}
function savedUpdate(update: v2.SessionUpdate): v2.SessionUpdate {
  if (
    v2.SessionUpdate.isAgentMessageChunk(update) ||
    v2.SessionUpdate.isAgentThoughtChunk(update) ||
    v2.SessionUpdate.isUserMessageChunk(update) ||
    v2.SessionUpdate.isSessionMessageChunk(update)
  )
    return { ...update, content: saved(update.content) }
  if (v2.SessionUpdate.isToolCallUpdate(update))
    return update.content
      ? { ...update, content: update.content.map((c) => (v2.ToolCallContent.isContent(c) ? { ...c, content: saved(c.content) } : c)) }
      : update
  if (v2.SessionUpdate.isToolCallContentChunk(update))
    return v2.ToolCallContent.isContent(update.content)
      ? { ...update, content: { ...update.content, content: saved(update.content.content) } }
      : update
  if (
    v2.SessionUpdate.isSessionMessage(update) ||
    v2.SessionUpdate.isUserMessage(update) ||
    v2.SessionUpdate.isAgentMessage(update) ||
    v2.SessionUpdate.isAgentThought(update)
  )
    return update.content ? { ...update, content: update.content.map(saved) } : update
  return update
}

const closeQuestion = (id: string) => {
  const answerIt = questions.get(id)
  if (answerIt === undefined) return
  questions.delete(id)
  out({ relay: 'question_closed', id })
  answerIt(CANCEL)
}
const question = (request: Elicitation): RelayQuestion => {
  if (request.mode === 'url') {
    const { message, url, elicitationId } = request as Extract<Elicitation, { mode: 'url' }>
    return { mode: 'url', message, url, elicitationId }
  }
  return { mode: 'form', message: request.message, requestedSchema: 'requestedSchema' in request ? request.requestedSchema : undefined }
}
const web = (url: unknown) => {
  try {
    return ['https:', 'http:'].includes(new URL(String(url)).protocol)
  } catch {
    return false
  }
}
const REPLY = z
  .discriminatedUnion('action', [
    z.object({ action: z.literal('accept'), content: z.record(z.string(), z.unknown()).catch({}) }),
    z.object({ action: z.literal('decline') }),
    z.object({ action: z.literal('cancel') }),
  ])
  .catch({ action: 'cancel' })
const INBOX: z.ZodType<InboxLine> = z.union([
  z.string(),
  z.object({ question: z.string(), answer: REPLY }),
  z.object({ answer: z.string(), optionId: z.string().nullable().default(null) }),
  z.object({ interrupt: z.string() }),
])
const inboxLine = (text: string): { line: InboxLine } | { skipped: string } => {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { skipped: 'not JSON' }
  }
  const parsed = INBOX.safeParse(value)
  return parsed.success ? { line: parsed.data } : { skipped: 'not a steer, an interrupt or an answer' }
}
const choose = (options: readonly AskOption[], kind: string): Picked => {
  const option = options.find((o) => o.kind === kind)
  return { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } }
}

const listen = (handlers: Inbox) => {
  let offset = 0
  let lines = 0
  const inbox = process.env.RELAY_INBOX
  if (inbox)
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: over the limit when it was set; #97
    setInterval(() => {
      if (!existsSync(inbox)) return
      const text = readFileSync(inbox, 'utf8')
      const end = text.lastIndexOf('\n')
      if (end < offset) return
      for (const raw of text.slice(offset, end).split('\n')) {
        lines += 1
        if (!raw.trim()) continue
        const read = inboxLine(raw)
        if ('skipped' in read) {
          trace('inbox', { skipped: read.skipped, line: raw })
          process.stderr.write(`acp relay: skipped inbox line ${lines}: ${read.skipped}\n`)
          continue
        }
        const value = read.line
        trace('inbox', value)
        if (typeof value === 'string') handlers.steer(value)
        else if ('question' in value) {
          questions.get(value.question)?.(value.answer)
          questions.delete(value.question)
        } else if ('answer' in value) {
          asked.get(value.answer)?.(value.optionId)
          asked.delete(value.answer)
        } else {
          for (const [id, answerIt] of asked) {
            answerIt(null)
            asked.delete(id)
          }
          for (const id of [...questions.keys()]) closeQuestion(id)
          handlers.interrupt(value.interrupt)
        }
      }
      offset = end + 1
    }, 300).unref()
}

const ask = (call: AskedCall, options: readonly AskOption[]): Picked | Promise<Picked> => {
  if (policy === 'allow') return choose(options, 'allow_once')
  if (policy === 'deny' || !process.env.RELAY_INBOX) return choose(options, 'reject_once')
  const id = `${RUN}-${++asks}`
  const known = call.toolCallId ? toolCalls.get(call.toolCallId) : undefined
  const raw = (call.rawInput ?? known?.rawInput) as { command?: unknown } | undefined
  out({
    relay: 'ask',
    id,
    title: call.title || known?.title || call.fallbackTitle || '',
    kind: call.kind || known?.kind || 'other',
    ...(typeof raw?.command === 'string'
      ? { command: raw.command }
      : Array.isArray(raw?.command)
        ? { command: raw.command.join(' ') }
        : {}),
    options: options.map((o) => ({ optionId: o.optionId, name: o.name, kind: o.kind })),
  })
  return new Promise<Picked>((resolve) =>
    asked.set(id, (optionId) => resolve(optionId ? { outcome: { outcome: 'selected', optionId } } : { outcome: { outcome: 'cancelled' } })),
  )
}

const elicit = (request: Elicitation, signal: AbortSignal): QuestionReply | Promise<QuestionReply> => {
  if (!process.env.RELAY_INBOX) return CANCEL
  if (request.mode === 'url' && !web(request.url)) return CANCEL
  const id = `${RUN}-q${++asks}`
  out({ relay: 'question', id, ...question(request) })
  return new Promise<QuestionReply>((resolve) => {
    questions.set(id, resolve)
    if (signal.aborted) closeQuestion(id)
    else signal.addEventListener('abort', () => closeQuestion(id), { once: true })
  })
}

const result = await (process.env.RELAY_ACP === '2' ? connectV2 : connectV1)({
  input: Readable.toWeb(agent.stdout) as ReadableStream<Uint8Array>,
  output: Writable.toWeb(agent.stdin) as WritableStream<Uint8Array>,
  prompt,
  cwd,
  forget,
  out,
  fail,
  end,
  reason,
  stop,
  attached,
  savedUpdate,
  rememberToolCall,
  ask,
  elicit,
  listen,
  onCancel: (next) => {
    cancel = next
  },
  onClose: (next) => {
    close = next
  },
})

out({ relay: 'done', stopReason: result.stopReason })
cancel = async () => {}
await stop(result.failed ? 1 : 0)
