#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server'
import {
  DEFAULT_BASE_URL,
  SinoGateClient,
  type SinoGateClientOptions,
} from './sinogate-client.js'
import { createMcpServer, MCP_VERSION } from './tools.js'
import { verifyOpenLinkToken } from './open-link.js'

const PORT = Number.parseInt(process.env.PORT ?? '3100', 10)
const HOST = process.env.HOST?.trim() || '0.0.0.0'
const UPSTREAM_BASE_URL = process.env.MCP_UPSTREAM_BASE_URL?.trim() || DEFAULT_BASE_URL
const CATALOG_BASE_URL = process.env.MCP_CATALOG_BASE_URL?.trim() || ''
const PUBLIC_BASE_URL = process.env.MCP_PUBLIC_BASE_URL?.trim() || ''
const ALLOW_INTERNAL_HTTP = process.env.MCP_ALLOW_INTERNAL_HTTP === 'true'
const MAX_BODY_BYTES = Number.parseInt(process.env.MCP_MAX_BODY_BYTES ?? String(52_428_800), 10)

const clientOptions: SinoGateClientOptions = {
  allowInternalHttp: ALLOW_INTERNAL_HTTP,
  ...(CATALOG_BASE_URL ? { catalogBaseUrl: CATALOG_BASE_URL } : {}),
  ...(PUBLIC_BASE_URL ? { publicApiBaseUrl: PUBLIC_BASE_URL } : {}),
}

const OAUTH_TOKEN_PREFIX = 'sgoa_'
const OAUTH_VERIFY_CACHE_TTL_MS = 30_000
const oauthVerifyCache = new Map<string, number>()

function publicPortalOrigin(req: IncomingMessage): string {
  if (PUBLIC_BASE_URL) {
    try {
      const u = new URL(PUBLIC_BASE_URL)
      const host = u.hostname.toLowerCase()
      if (host === 'api.shenkongdu.com') return 'https://shenkongdu.com'
      if (host === 'api.sinogate.ai') return 'https://sinogate.ai'
      return u.origin
    } catch {
      // fall through
    }
  }
  const proto = typeof req.headers['x-forwarded-proto'] === 'string'
    ? req.headers['x-forwarded-proto'].split(',')[0]?.trim() || 'https'
    : 'https'
  const host = req.headers.host || 'shenkongdu.com'
  return `${proto}://${host}`
}

function wwwAuthenticateHeader(req: IncomingMessage, error?: string): string {
  const resourceMetadata = `${publicPortalOrigin(req)}/.well-known/oauth-protected-resource`
  if (error) {
    return `Bearer realm="sinogate-mcp", error="${error}", resource_metadata="${resourceMetadata}"`
  }
  return `Bearer realm="sinogate-mcp", resource_metadata="${resourceMetadata}"`
}

async function verifyOAuthAccessToken(token: string): Promise<boolean> {
  const hash = createHash('sha256').update(token).digest('hex')
  const cachedUntil = oauthVerifyCache.get(hash)
  if (cachedUntil !== undefined && cachedUntil > Date.now()) {
    return true
  }
  const base = CATALOG_BASE_URL || UPSTREAM_BASE_URL
  let verifyUrl: string
  try {
    verifyUrl = new URL('/oauth/verify', new URL(base).origin).toString()
  } catch {
    return true
  }
  try {
    const res = await fetch(verifyUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5_000),
    })
    if (res.ok) {
      if (oauthVerifyCache.size > 1000) {
        oauthVerifyCache.clear()
      }
      oauthVerifyCache.set(hash, Date.now() + OAUTH_VERIFY_CACHE_TTL_MS)
      return true
    }
    oauthVerifyCache.delete(hash)
    return false
  } catch {
    // Transient network error: do not falsely invalidate during brief portal reload
    return true
  }
}

function extractApiKey(req: IncomingMessage): string {
  const auth = req.headers.authorization
  if (typeof auth === 'string') {
    const match = auth.match(/^Bearer\s+(.+)$/i)
    if (match?.[1]?.trim()) {
      return match[1].trim()
    }
  }
  const xApiKey = req.headers['x-api-key']
  if (typeof xApiKey === 'string' && xApiKey.trim()) {
    return xApiKey.trim()
  }
  return ''
}

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  })
  res.end(payload)
}

async function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    total += buf.length
    if (total > maxBytes) {
      throw new PayloadTooLargeError()
    }
    chunks.push(buf)
  }
  return Buffer.concat(chunks)
}

class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body too large')
  }
}

async function toWebRequest(req: IncomingMessage): Promise<Request> {
  const proto = typeof req.headers['x-forwarded-proto'] === 'string'
    ? req.headers['x-forwarded-proto'].split(',')[0]?.trim() || 'http'
    : 'http'
  const host = req.headers.host || `${HOST}:${PORT}`
  const url = `${proto}://${host}${req.url || '/mcp'}`

  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item)
    } else {
      headers.set(key, value)
    }
  }

  const method = (req.method || 'GET').toUpperCase()
  if (method === 'GET' || method === 'HEAD') {
    return new Request(url, { method, headers })
  }

  const body = await readBody(req, MAX_BODY_BYTES)
  return new Request(url, {
    method,
    headers,
    body: body.length > 0 ? new Uint8Array(body) : null,
  })
}

async function writeWebResponse(webRes: Response, res: ServerResponse): Promise<void> {
  const headers: Record<string, string> = {}
  webRes.headers.forEach((value, key) => {
    headers[key] = value
  })
  res.writeHead(webRes.status, headers)

  if (!webRes.body) {
    res.end()
    return
  }

  const nodeStream = Readable.fromWeb(webRes.body as unknown as import('node:stream/web').ReadableStream)
  await new Promise<void>((resolve, reject) => {
    nodeStream.on('error', reject)
    res.on('error', reject)
    res.on('finish', resolve)
    nodeStream.pipe(res)
  })
}

async function handleMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, X-API-Key, Mcp-Session-Id, MCP-Protocol-Version',
      'Access-Control-Max-Age': '86400',
    })
    res.end()
    return
  }

  const apiKey = extractApiKey(req)
  if (!apiKey) {
    sendJson(
      res,
      401,
      {
        jsonrpc: '2.0',
        error: {
          code: -32001,
          message: 'Missing credentials. Authenticate via OAuth 2.1 or pass Authorization: Bearer <your_api_key>.',
        },
        id: null,
      },
      { 'WWW-Authenticate': wwwAuthenticateHeader(req) },
    )
    return
  }

  if (apiKey.startsWith(OAUTH_TOKEN_PREFIX)) {
    const valid = await verifyOAuthAccessToken(apiKey)
    if (!valid) {
      sendJson(
        res,
        401,
        {
          jsonrpc: '2.0',
          error: {
            code: -32001,
            message: 'OAuth access token is invalid or expired.',
          },
          id: null,
        },
        { 'WWW-Authenticate': wwwAuthenticateHeader(req, 'invalid_token') },
      )
      return
    }
  }

  let webReq: Request
  try {
    webReq = await toWebRequest(req)
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      sendJson(res, 413, {
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Request body exceeds maximum allowed size.' },
        id: null,
      })
      return
    }
    throw error
  }

  // Stateless per-request client & server: API key is never persisted, cached, or logged.
  const client = new SinoGateClient(apiKey, UPSTREAM_BASE_URL, clientOptions)
  const mcpServer = createMcpServer(client)
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })

  try {
    await mcpServer.connect(transport)
    const webRes = await transport.handleRequest(webReq)
    await writeWebResponse(webRes, res)
  } finally {
    await transport.close().catch(() => {})
    await mcpServer.close().catch(() => {})
  }
}

const server = createServer((req, res) => {
  const pathname = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname

  if (pathname === '/healthz' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, version: MCP_VERSION })
    return
  }

  if (pathname.startsWith('/mcp/open/') && (req.method === 'GET' || req.method === 'HEAD')) {
    const token = pathname.slice('/mcp/open/'.length)
    const verified = verifyOpenLinkToken(token)
    if (!verified.ok) {
      sendJson(res, verified.status, { error: verified.message })
      return
    }
    res.writeHead(302, {
      Location: verified.url,
      'Cache-Control': 'private, max-age=300',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    })
    res.end()
    return
  }

  if (pathname === '/mcp' || pathname === '/mcp/') {
    void handleMcp(req, res).catch((error: unknown) => {
      // Never log request headers / API keys.
      const msg = error instanceof Error ? error.message : String(error)
      console.error(`[sinogate-mcp] HTTP handler error: ${msg}`)
      if (!res.headersSent) {
        sendJson(res, 500, {
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null,
        })
      } else {
        res.end()
      }
    })
    return
  }

  sendJson(res, 404, { error: 'Not found' })
})

server.listen(PORT, HOST, () => {
  console.log(`[sinogate-mcp] Streamable HTTP listening on http://${HOST}:${PORT}/mcp (upstream=${UPSTREAM_BASE_URL})`)
})

function shutdown(signal: string) {
  console.log(`[sinogate-mcp] received ${signal}, shutting down`)
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(1), 5_000).unref()
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
