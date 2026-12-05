import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const LINK_TTL_SECONDS = 24 * 60 * 60
const MAX_URL_LENGTH = 4096
const MAX_SHORT_LINKS = 2000

type ShortEntry = {
  url: string
  expiresAtMs: number
}

const shortLinks = new Map<string, ShortEntry>()

function pruneShortLinks(nowMs: number) {
  for (const [id, entry] of shortLinks) {
    if (entry.expiresAtMs <= nowMs) {
      shortLinks.delete(id)
    }
  }
  while (shortLinks.size >= MAX_SHORT_LINKS) {
    const oldestKey = shortLinks.keys().next().value
    if (!oldestKey) break
    shortLinks.delete(oldestKey)
  }
}

let cachedKey: Buffer | undefined

function signingKey(): Buffer {
  if (cachedKey) return cachedKey
  const raw = process.env.MCP_LINK_SIGNING_SECRET?.trim() || ''
  if (raw) {
    cachedKey = createHash('sha256').update(`sinogate-mcp-open-link:${raw}`).digest()
  } else {
    cachedKey = randomBytes(32)
  }
  return cachedKey
}

function computeSig(payload: string): Buffer {
  return createHmac('sha256', signingKey()).update(payload).digest().subarray(0, 16)
}

export function signOpenLink(portalUrl: string, targetUrl: string): string | undefined {
  if (!portalUrl || !targetUrl || targetUrl.length > MAX_URL_LENGTH) return undefined
  let parsed: URL
  try {
    parsed = new URL(targetUrl)
  } catch {
    return undefined
  }
  if (parsed.protocol !== 'https:') return undefined

  const nowMs = Date.now()
  if (shortLinks.size >= MAX_SHORT_LINKS) {
    pruneShortLinks(nowMs)
  }
  const id = randomBytes(9).toString('base64url')
  shortLinks.set(id, {
    url: targetUrl,
    expiresAtMs: nowMs + LINK_TTL_SECONDS * 1000,
  })
  const origin = portalUrl.replace(/\/+$/, '')
  return `${origin}/mcp/open/s/${id}`
}

export type VerifyOpenLinkResult =
  | { ok: true; url: string }
  | { ok: false; status: number; message: string }

export function verifyOpenLinkToken(token: string): VerifyOpenLinkResult {
  if (!token || token.length > 8192) {
    return { ok: false, status: 400, message: 'Invalid link token.' }
  }
  if (token.startsWith('s/')) {
    const id = token.slice(2)
    if (!id || id.length > 32) {
      return { ok: false, status: 400, message: 'Invalid short link ID.' }
    }
    const entry = shortLinks.get(id)
    if (!entry) {
      return { ok: false, status: 404, message: 'This temporary link was not found or has expired.' }
    }
    if (entry.expiresAtMs <= Date.now()) {
      shortLinks.delete(id)
      return { ok: false, status: 410, message: 'This temporary link has expired.' }
    }
    return { ok: true, url: entry.url }
  }
  const dot = token.lastIndexOf('.')
  if (dot <= 0 || dot >= token.length - 1) {
    return { ok: false, status: 400, message: 'Malformed link token.' }
  }
  const payload = token.slice(0, dot)
  const sigPart = token.slice(dot + 1)

  let providedSig: Buffer
  try {
    providedSig = Buffer.from(sigPart, 'base64url')
  } catch {
    return { ok: false, status: 400, message: 'Invalid signature encoding.' }
  }
  const expectedSig = computeSig(payload)
  if (providedSig.length !== expectedSig.length || !timingSafeEqual(providedSig, expectedSig)) {
    return { ok: false, status: 403, message: 'Invalid link signature.' }
  }

  let parsed: { u?: unknown; e?: unknown }
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { u?: unknown; e?: unknown }
  } catch {
    return { ok: false, status: 400, message: 'Invalid link payload.' }
  }

  if (typeof parsed.u !== 'string' || typeof parsed.e !== 'number') {
    return { ok: false, status: 400, message: 'Invalid link payload fields.' }
  }
  if (parsed.e < Math.floor(Date.now() / 1000)) {
    return { ok: false, status: 410, message: 'This temporary image link has expired.' }
  }

  let target: URL
  try {
    target = new URL(parsed.u)
  } catch {
    return { ok: false, status: 400, message: 'Invalid target URL.' }
  }
  if (target.protocol !== 'https:') {
    return { ok: false, status: 400, message: 'Unsupported target protocol.' }
  }

  return { ok: true, url: target.toString() }
}

/**
 * If a client (e.g. ChatGPT Web on a follow-up turn) passes back our own
 * stateless /mcp/open/<token> link as image_url / image / reference_videos,
 * transparently unwrap it to the original signed upstream URL.
 */
export function unwrapOpenLink(input: string): string {
  const trimmed = input.trim()
  if (!trimmed.startsWith('https://')) return input
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return input
  }
  const prefix = '/mcp/open/'
  if (!parsed.pathname.startsWith(prefix)) return input
  const token = parsed.pathname.slice(prefix.length)
  const verified = verifyOpenLinkToken(token)
  return verified.ok ? verified.url : input
}
