import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as v2 from '@agentclientprotocol/sdk/experimental/v2/unstable'

export type Saver = {
  readonly files: string | undefined
  readonly run: string
  readonly reason: (error: unknown) => string
  count: number
}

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

const writeSaved = (saver: Saver, files: string, wrote: { data: Buffer; mimeType: string | null | undefined }): Record<string, unknown> => {
  const path = join(files, `${saver.run}-${++saver.count}.${EXTENSIONS[wrote.mimeType ?? ''] ?? 'bin'}`)
  try {
    mkdirSync(files, { recursive: true, mode: 0o700 })
    writeFileSync(path, wrote.data, { mode: 0o600 })
    return { saved: path, size: wrote.data.length }
  } catch (error) {
    return { notSaved: saver.reason(error), size: wrote.data.length }
  }
}

const saved = (saver: Saver, block: v2.ContentBlock): v2.ContentBlock => {
  const media = v2.ContentBlock.isImage(block) || v2.ContentBlock.isAudio(block) ? block : undefined
  const resource = v2.ContentBlock.isResource(block) && 'blob' in block.resource ? { ...block, resource: block.resource } : undefined
  const bytes = media?.data ?? resource?.resource.blob ?? ''
  if (!saver.files || !bytes) return block
  const mimeType = media?.mimeType ?? resource?.resource.mimeType
  const relay = writeSaved(saver, saver.files, { data: Buffer.from(bytes, 'base64'), mimeType })
  if (resource) return { ...resource, resource: { ...resource.resource, blob: '' }, _meta: { ...resource._meta, relay } }
  return media ? { ...media, data: '', _meta: { ...media._meta, relay } } : block
}

const savedToolCall = (saver: Saver, update: Extract<v2.SessionUpdate, { sessionUpdate: 'tool_call_update' }>): v2.SessionUpdate =>
  update.content
    ? { ...update, content: update.content.map((c) => (v2.ToolCallContent.isContent(c) ? { ...c, content: saved(saver, c.content) } : c)) }
    : update

export const savedUpdate = (saver: Saver, update: v2.SessionUpdate): v2.SessionUpdate => {
  if (
    v2.SessionUpdate.isAgentMessageChunk(update) ||
    v2.SessionUpdate.isAgentThoughtChunk(update) ||
    v2.SessionUpdate.isUserMessageChunk(update) ||
    v2.SessionUpdate.isSessionMessageChunk(update)
  )
    return { ...update, content: saved(saver, update.content) }
  if (v2.SessionUpdate.isToolCallUpdate(update)) return savedToolCall(saver, update)
  if (v2.SessionUpdate.isToolCallContentChunk(update))
    return v2.ToolCallContent.isContent(update.content)
      ? { ...update, content: { ...update.content, content: saved(saver, update.content.content) } }
      : update
  if (
    v2.SessionUpdate.isSessionMessage(update) ||
    v2.SessionUpdate.isUserMessage(update) ||
    v2.SessionUpdate.isAgentMessage(update) ||
    v2.SessionUpdate.isAgentThought(update)
  )
    return update.content ? { ...update, content: update.content.map((c) => saved(saver, c)) } : update
  return update
}
