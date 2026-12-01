#!/usr/bin/env node

import { serveStdio } from '@modelcontextprotocol/server/stdio'
import {
  DEFAULT_BASE_URL,
  DOMESTIC_DEFAULT_BASE_URL,
  messageOf,
  SinoGateClient,
} from './sinogate-client.js'
import { createMcpServer } from './tools.js'

const apiKey =
  process.env.SINOGATE_API_KEY?.trim()
  || process.env.SHENKONGDU_API_KEY?.trim()
  || ''
const explicitBaseUrl =
  process.env.SINOGATE_BASE_URL?.trim()
  || process.env.SHENKONGDU_BASE_URL?.trim()
  || ''
// Prefer domestic API when only a 深空渡 key is provided.
const baseUrl = explicitBaseUrl
  || (process.env.SHENKONGDU_API_KEY?.trim() && !process.env.SINOGATE_API_KEY?.trim()
    ? DOMESTIC_DEFAULT_BASE_URL
    : DEFAULT_BASE_URL)

if (!apiKey) {
  console.error(
    'MCP requires SINOGATE_API_KEY or SHENKONGDU_API_KEY. Set it in your MCP client configuration.',
  )
  process.exit(1)
}

let client: SinoGateClient
try {
  client = new SinoGateClient(apiKey, baseUrl)
} catch (error) {
  console.error(messageOf(error))
  process.exit(1)
}

void serveStdio(() => createMcpServer(client))
