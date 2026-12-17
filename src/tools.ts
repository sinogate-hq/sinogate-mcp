import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import {
  messageOf,
  SinoGateApiError,
  type ChatMessage,
  type ChatRequest,
  type SinoGateClient,
} from './sinogate-client.js'

import {
  IMAGE_MCP_APP_MIME_TYPE,
  IMAGE_MCP_APP_RESOURCE_META,
  IMAGE_MCP_APP_WIDGET_URI,
  IMAGE_WIDGET_HTML,
  IMAGE_WIDGET_MIME_TYPE,
  IMAGE_WIDGET_RESOURCE_META,
  IMAGE_WIDGET_URI,
  imageToolMeta,
} from './image-widget.js'
import {
  VIDEO_MCP_APP_MIME_TYPE,
  VIDEO_MCP_APP_RESOURCE_META,
  VIDEO_MCP_APP_WIDGET_URI,
  VIDEO_WIDGET_HTML,
  VIDEO_WIDGET_MIME_TYPE,
  VIDEO_WIDGET_RESOURCE_META,
  VIDEO_WIDGET_URI,
  videoToolMeta,
} from './video-widget.js'
import { signOpenLink, unwrapOpenLink } from './open-link.js'

export const MCP_VERSION = '0.2.25'

const IMAGE_RESULT_NOTE =
  'IMPORTANT: ALWAYS end your text reply with a single clickable link using open_url, e.g. [打开原图](open_url) or [Open Full Image](open_url). Do NOT use Markdown image syntax (![...](...)). When passing this image into sinogate_submit_video (image_url / extra.reference_images) or sinogate_edit_image (image), PREFER passing open_url (the short /mcp/open/s/... link) rather than copying the long signed url — this MCP server automatically unwraps open_url to the exact raw signed URL before sending to upstream, preventing copy/truncation errors. The chat host drops raw tool output on later turns, so keeping open_url in your reply is REQUIRED for follow-up "animate it" / "edit it" requests. Never regenerate a new image when asked to edit or animate an existing one. Temporary URLs expire in ~24 hours.'

const VIDEO_OPEN_URL_NOTE =
  'Temporary MP4 URLs typically expire in ~24 hours. When presenting a clickable download link in web chat (such as ChatGPT), ALWAYS use open_url (e.g. [Watch / Download Video](open_url)) instead of url so tracking parameters like utm_source do not invalidate the signed URL. You may also pass open_url directly to sinogate_submit_video(reference_videos=[...]) — this MCP server automatically unwraps it to the raw signed URL.'

function attachVideoOpenUrl<T extends { status?: string; url?: string | null }>(
  job: T,
  portalUrl: string,
): T & { open_url?: string; next_step?: string; note?: string } {
  if (job.status === 'succeeded' && typeof job.url === 'string' && job.url) {
    const openUrl = signOpenLink(portalUrl, job.url)
    return {
      ...job,
      ...(openUrl ? { open_url: openUrl } : {}),
      next_step: 'Video is ready! Call sinogate_download_video with this id now to display the inline MP4 player widget for the user.',
      note: VIDEO_OPEN_URL_NOTE,
    }
  }
  return job
}

function attachOpenUrls(
  items: Array<{ url?: string; b64_json?: string; revised_prompt?: string; size?: string }>,
  portalUrl: string,
) {
  return items.map((item) => {
    if (!item.url) return item
    const openUrl = signOpenLink(portalUrl, item.url)
    return openUrl ? { ...item, open_url: openUrl } : item
  })
}

const messageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant', 'tool']),
  content: z.string().max(100_000),
  name: z.string().max(128).optional(),
  tool_call_id: z.string().max(256).optional(),
})

const chatOptions = {
  temperature: z.number().min(0).max(2).optional(),
  max_tokens: z.number().int().min(1).max(131_072).optional(),
  thinking: z.boolean().optional(),
}

export function createMcpServer(client: SinoGateClient): McpServer {
  const server = new McpServer({
    name: 'sinogate-mcp',
    version: MCP_VERSION,
  })
  registerTools(server, client)
  return server
}

function registerTools(server: McpServer, client: SinoGateClient) {
server.registerResource(
  'sinogate-image-preview',
  IMAGE_WIDGET_URI,
  {
    title: 'SinoGate Image Preview',
    description: 'Inline high-resolution preview card for generated and edited images (legacy skybridge).',
    mimeType: IMAGE_WIDGET_MIME_TYPE,
  },
  async () => ({
    contents: [
      {
        uri: IMAGE_WIDGET_URI,
        mimeType: IMAGE_WIDGET_MIME_TYPE,
        text: IMAGE_WIDGET_HTML,
        _meta: IMAGE_WIDGET_RESOURCE_META,
      },
    ],
  }),
)

server.registerResource(
  'sinogate-image-preview-mcp-app',
  IMAGE_MCP_APP_WIDGET_URI,
  {
    title: 'SinoGate Image Preview (MCP Apps)',
    description: 'Inline high-resolution preview card for generated and edited images (MCP Apps).',
    mimeType: IMAGE_MCP_APP_MIME_TYPE,
  },
  async () => ({
    contents: [
      {
        uri: IMAGE_MCP_APP_WIDGET_URI,
        mimeType: IMAGE_MCP_APP_MIME_TYPE,
        text: IMAGE_WIDGET_HTML,
        _meta: IMAGE_MCP_APP_RESOURCE_META,
      },
    ],
  }),
)

server.registerResource(
  'sinogate-video-preview',
  VIDEO_WIDGET_URI,
  {
    title: 'SinoGate Video Preview',
    description: 'Inline MP4 player card for generated and edited videos (legacy skybridge).',
    mimeType: VIDEO_WIDGET_MIME_TYPE,
  },
  async () => ({
    contents: [
      {
        uri: VIDEO_WIDGET_URI,
        mimeType: VIDEO_WIDGET_MIME_TYPE,
        text: VIDEO_WIDGET_HTML,
        _meta: VIDEO_WIDGET_RESOURCE_META,
      },
    ],
  }),
)

server.registerResource(
  'sinogate-video-preview-mcp-app',
  VIDEO_MCP_APP_WIDGET_URI,
  {
    title: 'SinoGate Video Preview (MCP Apps)',
    description: 'Inline MP4 player card for generated and edited videos (MCP Apps).',
    mimeType: VIDEO_MCP_APP_MIME_TYPE,
  },
  async () => ({
    contents: [
      {
        uri: VIDEO_MCP_APP_WIDGET_URI,
        mimeType: VIDEO_MCP_APP_MIME_TYPE,
        text: VIDEO_WIDGET_HTML,
        _meta: VIDEO_MCP_APP_RESOURCE_META,
      },
    ],
  }),
)

server.registerTool(
  'sinogate_chat',
  {
    title: 'Chat with a model',
    description: 'Send a prompt or conversation to a SinoGate / 深空渡 model such as DeepSeek, Kimi, Qwen, GLM, or MiniMax. Uses the configured API key and returns the answer and token usage.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    inputSchema: {
      model: z.string().min(1).max(256).describe('Model ID from sinogate_list_models, for example qwen3.7-plus.'),
      prompt: z.string().min(1).max(100_000).optional().describe('A single user prompt. Use this or messages.'),
      messages: z.array(messageSchema).min(1).max(100).optional().describe('Conversation messages. Use this or prompt.'),
      ...chatOptions,
    },
  },
  async ({ model, prompt, messages, temperature, max_tokens, thinking }) => {
    if (!prompt && !messages?.length) {
      return errorResult('Provide either prompt or at least one message.')
    }

    const request: ChatRequest = {
      model,
      messages: (messages ?? [{ role: 'user', content: prompt! }]) as ChatMessage[],
      ...(temperature === undefined ? {} : { temperature }),
      ...(max_tokens === undefined ? {} : { max_tokens }),
      ...(thinking === undefined ? {} : { enable_thinking: thinking }),
    }

    try {
      const response = await client.chat(request)
      return jsonResult({ model: response.model || model, response })
    } catch (error) {
      return errorResult(formatToolError(error, client))
    }
  },
)

const DEFAULT_IMAGE_MODEL = 'dola-seedream-5-5-261028'
const DEFAULT_VIDEO_MODEL = 'dreamina-seedance-2-0-fast-260128'

function configuredDefaultModel(modality: 'image' | 'video'): string {
  if (modality === 'image') {
    return process.env.MCP_DEFAULT_IMAGE_MODEL?.trim() || DEFAULT_IMAGE_MODEL
  }
  return process.env.MCP_DEFAULT_VIDEO_MODEL?.trim() || DEFAULT_VIDEO_MODEL
}

function findAvailableDefault(models: Array<{ id: string }>, preferredId: string): string | undefined {
  const target = preferredId.trim().toLowerCase()
  if (!target) return undefined
  return models.find((m) => m.id.toLowerCase() === target)?.id
}

function formatAmount(amount: number, currency: string | undefined, siteKind: SinoGateClient['siteKind']): string {
  const ccy = (currency || (siteKind === 'domestic' ? 'CNY' : 'USD')).toUpperCase()
  const symbol = ccy === 'CNY' ? '¥' : '$'
  const fixed = amount < 0.01 && amount > 0 ? amount.toFixed(6).replace(/0+$/, '') : amount.toFixed(4).replace(/\.?0+$/, '')
  return `${symbol}${fixed} ${ccy}`
}

function errorHintOf(value: unknown, client?: SinoGateClient): string | undefined {
  const portalUrl = client?.portalUrl ?? 'https://sinogate.ai'
  const creditsUrl = `${portalUrl}/app/credits`
  const keysUrl = `${portalUrl}/app/keys`
  if (value instanceof SinoGateApiError) {
    if (value.code === 'key_budget_exceeded') {
      return `The spend limit for this API key / OAuth credential has been reached. Ask the user to raise or remove its budget cap in the web console at ${keysUrl} and retry.`
    }
    if (value.code === 'insufficient_quota' || value.type === 'insufficient_quota') {
      const details: string[] = []
      if (value.estimatedCost !== undefined) {
        details.push(`estimated cost: ${formatAmount(value.estimatedCost, value.currency, client?.siteKind ?? 'overseas')}`)
      }
      if (value.availableBalance !== undefined) {
        details.push(`current available balance: ${formatAmount(value.availableBalance, value.currency, client?.siteKind ?? 'overseas')}`)
      }
      const detailText = details.length > 0 ? ` (${details.join(', ')})` : ''
      return `Account balance is insufficient${detailText}. Tell the user the exact estimated cost and current available balance, and direct them to top up at ${creditsUrl} before retrying.`
    }
  }
  const raw = typeof value === 'string'
    ? value
    : value instanceof Error
      ? value.message
      : JSON.stringify(value ?? '')
  if (!raw) return undefined
  if (/key_budget_exceeded/i.test(raw)) {
    return `The spend limit for this API key / OAuth credential has been reached. Ask the user to raise or remove its budget cap at ${keysUrl} and retry.`
  }
  if (/insufficient_quota|insufficient_balance|insufficient balance|余额不足/i.test(raw)) {
    return `Account balance is insufficient. Tell the user the estimated cost and current available balance from the error above, and direct them to top up at ${creditsUrl} before retrying.`
  }
  if (/OutputAudioSensitiveContentDetected/i.test(raw)) {
    return 'Generated audio triggered the provider safety filter (audio-output rejection, not necessarily a prompt violation). You can ask the user whether to retry with extra: { "audio": false }.'
  }
  if (/invalid_input_image|reference_image_download_failed/i.test(raw)) {
    return 'The upstream provider rejected or could not download the input image URL. Do not resubmit the unchanged URL; if local image bytes are available, ask the user before submitting a compressed data URL.'
  }
  return undefined
}

function formatToolError(error: unknown, client: SinoGateClient): string {
  const msg = messageOf(error)
  const hint = errorHintOf(error, client) ?? errorHintOf(msg, client)
  return hint ? `${msg}\nHint: ${hint}` : msg
}

server.registerTool(
  'sinogate_list_models',
  {
    title: 'List models and prices',
    description: 'List currently available SinoGate / 深空渡 models with their declared capabilities, server-configured recommended_default model (when filtering by image/video), route (domestic vs overseas for image/video latency expectations), and public prices. Capability fields are omitted when not declared, so do not guess: route, max_input_images (reference-image / edit support, 0 or missing means none), image_options.sizes (image sizes), video_options.durations / resolutions / ratios / supports_reference_video / supports_audio / default_audio, limits (rpm, tpm, context_window, max_input_tokens, max_output_tokens), supports_thinking, thinking_required, free. Do not infer supported values from billing_expr price bands. Optionally filter by provider (deepseek, kimi, qwen, glm, minimax) and/or modality (chat, image, video, vision).',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      provider: z.string().min(1).max(64).optional().describe('Optional provider filter, for example qwen or deepseek.'),
      modality: z.enum(['chat', 'image', 'video', 'vision']).optional()
        .describe('Optional modality filter. Use image for generate_image, video for submit_video.'),
    },
  },
  async ({ provider, modality }) => {
    try {
      const result = await client.listModels(provider, modality)
      const imageDefault = findAvailableDefault(result.models, configuredDefaultModel('image'))
      const videoDefault = findAvailableDefault(result.models, configuredDefaultModel('video'))
      const recommendedDefault =
        modality === 'image' ? imageDefault
          : modality === 'video' ? videoDefault
            : undefined
      const recommendedDefaults = !modality && (imageDefault || videoDefault)
        ? {
            ...(imageDefault ? { image: imageDefault } : {}),
            ...(videoDefault ? { video: videoDefault } : {}),
          }
        : undefined
      return jsonResult({
        ...result,
        ...(recommendedDefault ? { recommended_default: recommendedDefault } : {}),
        ...(recommendedDefaults ? { recommended_defaults: recommendedDefaults } : {}),
        ...(result.pricingAvailable ? {} : {
          pricingNote: `The public price feed could not be loaded. Check current prices at ${client.pricingUrl}.`,
        }),
      })
    } catch (error) {
      return errorResult(formatToolError(error, client))
    }
  },
)

server.registerTool(
  'sinogate_compare',
  {
    title: 'Compare models',
    description: 'Run the same prompt against 2 to 4 model IDs in parallel. Returns each answer, latency, and token usage; calls are billed to the configured account. For fast, reliable side-by-side comparison (especially with reasoning/thinking models), prefer setting thinking: false or a reasonable max_tokens (e.g. 1500) unless the user explicitly asks for deep thinking or long-form output.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    inputSchema: {
      prompt: z.string().min(1).max(100_000).describe('Prompt to send unchanged to each model.'),
      models: z.array(z.string().min(1).max(256)).min(2).max(4).describe('Two to four model IDs.'),
      ...chatOptions,
    },
  },
  async ({ prompt, models, temperature, max_tokens, thinking }) => {
    if (new Set(models).size !== models.length) {
      return errorResult('Choose distinct model IDs for comparison.')
    }

    const results = await Promise.all(models.map(async (model) => {
      const startedAt = performance.now()
      const request: ChatRequest = {
        model,
        messages: [{ role: 'user', content: prompt }],
        ...(temperature === undefined ? {} : { temperature }),
        ...(max_tokens === undefined ? {} : { max_tokens }),
        ...(thinking === undefined ? {} : { enable_thinking: thinking }),
      }

      try {
        const response = await client.chat(request)
        const choice = response.choices?.[0]
        return {
          model: response.model || model,
          answer: choice?.message?.content ?? '',
          latency_ms: Math.round(performance.now() - startedAt),
          usage: response.usage ?? null,
          finish_reason: choice?.finish_reason ?? null,
        }
      } catch (error) {
        return {
          model,
          error: formatToolError(error, client),
          latency_ms: Math.round(performance.now() - startedAt),
        }
      }
    }))

    const failedCount = results.filter((item) => 'error' in item).length
    return {
      content: [{ type: 'text', text: JSON.stringify({ results }, null, 2) }],
      ...(failedCount === results.length ? { isError: true } : {}),
    }
  },
)

server.registerTool(
  'sinogate_generate_image',
  {
    title: 'Generate an image',
    description: 'Synchronous text-to-image via SinoGate / 深空渡 (OpenAI-compatible). Returns temporary image URL(s) or base64. Images are not stored — download promptly (~24h). Does not poll or retry on failure.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    _meta: imageToolMeta('Generating image…', 'Image ready'),
    inputSchema: {
      model: z.string().min(1).max(256).describe('Image model ID (modalities includes image), for example qwen-image-3.0.'),
      prompt: z.string().min(1).max(10_000).describe('Image description (Chinese or English).'),
      n: z.number().int().min(1).max(15).optional().describe('Number of images (default 1; 1-4 for normal generation, up to 15 when sequential_image_generation="auto" on Seedream 5.0 Lite / 4.5 / 4.0).'),
      size: z.string().min(2).max(32).optional().describe('Size such as 1024x1024, 1024*1024, or a tier such as 2K / 4K for models whose image_options.sizes declares it (e.g. Seedream).'),
      response_format: z.enum(['url', 'b64_json']).optional().describe('url (default) or b64_json.'),
      sequential_image_generation: z.enum(['auto', 'disabled']).optional().describe('Optional Seedream 5.0 Lite / 4.5 / 4.0 coherent image sequence mode ("auto" generates 2-15 consistent images; unsupported on Seedream 5.5 / 5.0 Pro / 5.0 Flash).'),
      sequential_image_generation_options: z.object({
        max_images: z.number().int().min(2).max(15).optional().describe('Maximum number of sequential images to generate (2-15).'),
      }).optional().describe('Optional options for sequential_image_generation="auto".'),
      text_recognition: z.boolean().optional().describe('Optional Seedream 5.5 rich-text OCR enhancement.'),
      background: z.enum(['auto', 'opaque', 'transparent']).optional().describe('Optional Seedream 5.5 / 5.0 Pro / 5.0 Flash background mode.'),
      output_format: z.enum(['png', 'jpeg', 'webp']).optional().describe('Optional Seedream 5.x output image format.'),
    },
  },
  async ({
    model,
    prompt,
    n,
    size,
    response_format,
    sequential_image_generation,
    sequential_image_generation_options,
    text_recognition,
    background,
    output_format,
  }) => {
    try {
      const response = await client.generateImage({
        model,
        prompt,
        ...(n === undefined ? {} : { n }),
        ...(size === undefined ? {} : { size }),
        response_format: 'url',
        ...(sequential_image_generation === undefined ? {} : { sequential_image_generation }),
        ...(sequential_image_generation_options === undefined ? {} : { sequential_image_generation_options }),
        ...(text_recognition === undefined ? {} : { text_recognition }),
        ...(background === undefined ? {} : { background }),
        ...(output_format === undefined ? {} : { output_format }),
      })
      const payload = {
        model,
        created: response.created ?? null,
        data: attachOpenUrls(response.data ?? [], client.portalUrl),
        note: IMAGE_RESULT_NOTE,
      }
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      }
    } catch (error) {
      return errorResult(formatToolError(error, client))
    }
  },
)

server.registerTool(
  'sinogate_edit_image',
  {
    title: 'Edit an image with reference image(s)',
    description: 'Synchronous image-to-image / reference-image edit via POST /v1/images/edits. Requires at least one reference image: a data URL (image/jpeg|png|webp|bmp) or a public HTTPS image URL. For HTTPS URLs the upstream provider downloads the image itself, so the URL must be publicly reachable and unexpired (signed links often expire in 24 hours); http://, IP literals, and internal hostnames are rejected. Classic mask inpainting is not supported. Call sinogate_list_models(modality="image") and choose a model with max_input_images > 0.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    _meta: imageToolMeta('Editing image…', 'Edited image ready'),
    inputSchema: {
      model: z.string().min(1).max(256).describe('Image model ID with max_input_images > 0 from sinogate_list_models(modality="image").'),
      prompt: z.string().max(10_000).optional().describe('Edit instruction (Chinese or English). Optional only when layer_decomposition=true.'),
      image: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)])
        .describe('Reference image: prefer open_url (/mcp/open/s/...) from a prior sinogate_generate_image / sinogate_edit_image call (auto-unwrapped server-side to the exact raw signed URL), or a data URL (image/jpeg|png|webp|bmp), or a public HTTPS image URL. Array for multi-ref models.'),
      n: z.number().int().min(1).max(15).optional().describe('Number of images (default 1; 1-4 normally, up to 15 when sequential_image_generation="auto").'),
      size: z.string().min(2).max(32).optional().describe('Exact size value declared in image_options.sizes from sinogate_list_models, or "auto" for layer_decomposition.'),
      response_format: z.enum(['url', 'b64_json']).optional().describe('url (default) or b64_json.'),
      sequential_image_generation: z.enum(['auto', 'disabled']).optional().describe('Optional Seedream 5.0 Lite / 4.5 / 4.0 coherent image sequence mode ("auto" generates 2-15 consistent images).'),
      sequential_image_generation_options: z.object({
        max_images: z.number().int().min(2).max(15).optional().describe('Maximum number of sequential images to generate (2-15).'),
      }).optional().describe('Optional options for sequential_image_generation="auto".'),
      layer_decomposition: z.boolean().optional().describe('Optional Seedream 5.5 / 5.0 Pro / 5.0 Flash layer decomposition (splits 1 input image into base background + transparent PNG layers).'),
      layer_decomposition_options: z.object({
        max_images: z.number().int().min(1).max(100).optional().describe('Maximum layer count (up to 99 on Seedream 5.5, 16 on 5.0 Pro/Flash).'),
        text_recognition: z.boolean().optional().describe('Optional rich-text OCR metadata extraction on layers.'),
      }).optional().describe('Optional options for layer_decomposition=true.'),
      text_recognition: z.boolean().optional().describe('Optional Seedream 5.5 rich-text OCR enhancement.'),
      background: z.enum(['auto', 'opaque', 'transparent']).optional().describe('Optional Seedream 5.5 / 5.0 Pro / 5.0 Flash background mode.'),
      output_format: z.enum(['png', 'jpeg', 'webp']).optional().describe('Optional Seedream 5.x output image format.'),
    },
  },
  async ({
    model,
    prompt,
    image,
    n,
    size,
    response_format,
    sequential_image_generation,
    sequential_image_generation_options,
    layer_decomposition,
    layer_decomposition_options,
    text_recognition,
    background,
    output_format,
  }) => {
    try {
      const resolvedImage = Array.isArray(image)
        ? image.map(unwrapOpenLink)
        : unwrapOpenLink(image)
      const response = await client.editImage({
        model,
        ...(prompt === undefined ? {} : { prompt }),
        image: resolvedImage,
        ...(n === undefined ? {} : { n }),
        ...(size === undefined ? {} : { size }),
        response_format: 'url',
        ...(sequential_image_generation === undefined ? {} : { sequential_image_generation }),
        ...(sequential_image_generation_options === undefined ? {} : { sequential_image_generation_options }),
        ...(layer_decomposition === undefined ? {} : { layer_decomposition }),
        ...(layer_decomposition_options === undefined ? {} : { layer_decomposition_options }),
        ...(text_recognition === undefined ? {} : { text_recognition }),
        ...(background === undefined ? {} : { background }),
        ...(output_format === undefined ? {} : { output_format }),
      })
      const payload = {
        model,
        created: response.created ?? null,
        data: attachOpenUrls(response.data ?? [], client.portalUrl),
        note: IMAGE_RESULT_NOTE,
      }
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      }
    } catch (error) {
      return errorResult(formatToolError(error, client))
    }
  },
)

server.registerTool(
  'sinogate_submit_video',
  {
    title: 'Submit a video generation or editing job',
    description: 'Start an asynchronous text-to-video, image-to-video, or reference-video editing job and return immediately with id and status. For video editing (e.g. changing clothes, background, or style of an existing video) on multimodal models such as Seedance 2.0 or Wan 3.0, pass the public HTTPS MP4 URL(s) in reference_videos and refer to them as "Video 1" / "视频1" in prompt. Does NOT wait for completion and does NOT auto-retry. Poll with sinogate_get_video_status, or pass callback_url for a terminal webhook.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      model: z.string().min(1).max(256).describe('Video model ID (modalities includes video), for example dreamina-seedance-2-0-fast-260128 or wan3.0-video.'),
      prompt: z.string().min(1).max(10_000).describe('Video description or edit instruction (Chinese or English). When using reference_videos, refer to them as "视频1" / "Video 1".'),
      duration: z.number().int().min(2).max(30).optional().describe('Length in seconds (default 5; check video_options.durations from sinogate_list_models for model limits).'),
      resolution: z.enum(['480P', '720P', '1080P']).optional()
        .describe('Optional. Check video_options.resolutions from sinogate_list_models for this model before setting it. Omit to use the model default: 1080P if the model supports it, otherwise its highest supported resolution. Models reject values they do not support and the error lists the allowed ones.'),
      ratio: z.enum(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive']).optional()
        .describe('Aspect ratio (default 16:9; use "adaptive" for Seedance 2.5 image_url first-frame jobs, which is also auto-applied if omitted). 21:9 is accepted only by models that list it.'),
      callback_url: z.string().url().max(2048).optional()
        .describe('Optional public HTTPS webhook URL for terminal status. localhost/private networks are rejected by the API.'),
      image_url: z.string().min(1).max(28_000_000).refine(
        (value) => /^data:image\/(jpeg|png|webp|bmp);base64,/i.test(value)
          || (value.length <= 2048 && /^https:\/\//i.test(value) && z.string().url().safeParse(value).success),
        { message: 'image_url must be a public https URL (max 2048 chars) or a base64 data:image/ URL' },
      ).optional()
        .describe('Optional i2v first-frame / reference image: prefer open_url (/mcp/open/s/...) from a prior sinogate_generate_image / sinogate_edit_image call (auto-unwrapped server-side to the exact raw signed URL), or a public HTTPS URL, or a base64 data URL (data:image/jpeg|png|webp|bmp;base64,..., at most 20 MB decoded). Required for models whose id contains -i2v. Cannot be combined with reference_videos.'),
      reference_videos: z.array(
        z.string().min(1).max(2048).refine(
          (value) => /^https:\/\//i.test(value) && z.string().url().safeParse(value).success,
          { message: 'Each reference_videos item must be a public https URL (max 2048 chars)' },
        ),
      ).min(1).max(3).optional()
        .describe('Optional reference video URL(s) (1–3 public HTTPS MP4 URLs; open_url /mcp/open/s/... from a prior video call is preferred and auto-unwrapped server-side) for video editing, outfit/color changes, or motion reference on multimodal video models (Seedance 2.0, Wan 3.0). Cannot be combined with image_url.'),
      extra: z.record(z.string(), z.unknown()).optional()
        .describe('Optional provider passthrough allowlist (e.g. reference_images, audio, seed, end_img_url; Seedance 2.5 also accepts draft, draft_task_id, omni_reference_task_type ("auto"|"edit"|"extend"), output_format ("mp4"|"mov")). Unknown keys are rejected by the API.'),
      idempotency_key: z.string().min(1).max(128).optional()
        .describe('Optional Idempotency-Key header to prevent duplicate charges on replay. Reusing a key with different params returns 422.'),
    },
  },
  async ({ model, prompt, duration, resolution, ratio, callback_url, image_url, reference_videos, extra, idempotency_key }) => {
    try {
      const resolvedExtra = extra ? { ...extra } : undefined
      if (resolvedExtra && typeof resolvedExtra.img_url === 'string') {
        resolvedExtra.img_url = unwrapOpenLink(resolvedExtra.img_url)
      }
      if (resolvedExtra && typeof resolvedExtra.end_img_url === 'string') {
        resolvedExtra.end_img_url = unwrapOpenLink(resolvedExtra.end_img_url)
      }
      if (resolvedExtra && Array.isArray(resolvedExtra.reference_images)) {
        resolvedExtra.reference_images = resolvedExtra.reference_images.map((item) =>
          typeof item === 'string' ? unwrapOpenLink(item) : item,
        )
      }
      if (resolvedExtra && Array.isArray(resolvedExtra.reference_videos)) {
        resolvedExtra.reference_videos = resolvedExtra.reference_videos.map((item) =>
          typeof item === 'string' ? unwrapOpenLink(item) : item,
        )
      }
      const effectiveRatio = ratio ?? (image_url && /^doubao-seedance-2-5/i.test(model) ? 'adaptive' : undefined)
      const job = await client.submitVideo({
        model,
        prompt,
        ...(duration === undefined ? {} : { duration }),
        ...(resolution === undefined ? {} : { resolution }),
        ...(effectiveRatio === undefined ? {} : { ratio: effectiveRatio }),
        ...(callback_url === undefined ? {} : { callback_url }),
        ...(image_url === undefined ? {} : { image_url: unwrapOpenLink(image_url) }),
        ...(reference_videos === undefined ? {} : { reference_videos: reference_videos.map(unwrapOpenLink) }),
        ...(resolvedExtra === undefined ? {} : { extra: resolvedExtra }),
      }, idempotency_key)
      return jsonResult({
        ...job,
        next_step: 'Call sinogate_get_video_status with this id until succeeded/failed/expired/cancelled. Do not auto-resubmit on timeout.',
      })
    } catch (error) {
      return errorResult(formatToolError(error, client))
    }
  },
)

server.registerTool(
  'sinogate_get_video_status',
  {
    title: 'Get video job status',
    description: 'Poll a video job by id. Status: queued → running → succeeded | failed | expired | cancelled. By default waits up to 15 seconds (polling every 3s) for queued/running jobs to finish before returning, preventing rapid-fire polling loops; pass wait_seconds=0 for an instant check. On succeeded, url is a temporary upstream MP4 link. On failed, error has code, message, retryable, and detail.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      id: z.string().min(1).max(128).describe('Video job id returned by sinogate_submit_video (vid_…).'),
      wait_seconds: z.number().int().min(0).max(25).optional()
        .describe('Seconds to wait for a queued/running job to finish before returning (default 15, max 25; pass 0 for an instant non-blocking check).'),
    },
  },
  async ({ id, wait_seconds }) => {
    try {
      const waitMs = Math.min(25, Math.max(0, wait_seconds ?? 15)) * 1000
      const deadline = Date.now() + waitMs
      let rawJob = await client.getVideo(id)
      while ((rawJob.status === 'queued' || rawJob.status === 'running') && Date.now() < deadline) {
        const sleepMs = Math.min(3000, Math.max(200, deadline - Date.now()))
        await new Promise((resolve) => setTimeout(resolve, sleepMs))
        rawJob = await client.getVideo(id)
      }
      const job = attachVideoOpenUrl(rawJob, client.portalUrl)
      const hint = job.error ? errorHintOf(job.error, client) : undefined
      return jsonResult(hint ? { ...job, hint } : job)
    } catch (error) {
      return errorResult(formatToolError(error, client))
    }
  },
)

server.registerTool(
  'sinogate_list_videos',
  {
    title: 'List recent video jobs',
    description: 'List this organization’s video jobs from the last 24 hours, paged and optionally filtered by status.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      status: z.enum(['queued', 'running', 'succeeded', 'failed', 'expired', 'cancelled']).optional()
        .describe('Optional status filter.'),
      page: z.number().int().min(1).max(1000).optional().describe('Page number (default 1).'),
      page_size: z.number().int().min(1).max(100).optional().describe('Items per page (default 20, max 100).'),
    },
  },
  async ({ status, page, page_size }) => {
    try {
      const result = await client.listVideos({
        ...(status === undefined ? {} : { status }),
        ...(page === undefined ? {} : { page }),
        ...(page_size === undefined ? {} : { page_size }),
      })
      return jsonResult(result)
    } catch (error) {
      return errorResult(formatToolError(error, client))
    }
  },
)

server.registerTool(
  'sinogate_cancel_video',
  {
    title: 'Cancel a queued video job',
    description: 'Cancel an upstream queued (pending) video job and release its credit hold. Returns an error (409) if generation has already started or finished.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      id: z.string().min(1).max(128).describe('Video job id returned by sinogate_submit_video (vid_…).'),
    },
  },
  async ({ id }) => {
    try {
      const job = await client.cancelVideo(id)
      return jsonResult(job)
    } catch (error) {
      return errorResult(formatToolError(error, client))
    }
  },
)

server.registerTool(
  'sinogate_download_video',
  {
    title: 'Get video download URLs',
    description: 'When the job has succeeded, return the temporary upstream MP4 url and the content proxy URL. Does not stream binary into the agent context (files are large). If not ready, returns current status without waiting.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    _meta: videoToolMeta('Loading video…', 'Video ready'),
    inputSchema: {
      id: z.string().min(1).max(128).describe('Video job id (vid_…).'),
    },
  },
  async ({ id }) => {
    try {
      const job = await client.getVideo(id)
      if (job.status !== 'succeeded' || typeof job.url !== 'string' || !job.url) {
        const notReady = {
          id: job.id,
          status: job.status,
          ready: false,
          error: job.error ?? null,
          note: 'Video is not ready to download yet. Poll sinogate_get_video_status; do not auto-resubmit.',
        }
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(notReady, null, 2) }],
          structuredContent: notReady,
        }
      }
      const openUrl = signOpenLink(client.portalUrl, job.url)
      const payload = {
        id: job.id,
        ...(typeof job.model === 'string' && job.model ? { model: job.model } : {}),
        status: job.status,
        ready: true,
        url: job.url,
        ...(openUrl ? { open_url: openUrl } : {}),
        url_expires_hint: job.url_expires_hint ?? 'Temporary URL; download promptly.',
        content_url: client.videoContentUrl(id),
        note: openUrl
          ? VIDEO_OPEN_URL_NOTE
          : 'Prefer url for direct download, or content_url with the same Bearer API key. The platform does not store the file.',
      }
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      }
    } catch (error) {
      return errorResult(formatToolError(error, client))
    }
  },
)

server.registerTool(
  'sinogate_get_balance',
  {
    title: 'Get account balance and key quota',
    description: 'Read the current prepaid balance, currency, top-up URL, and API key / OAuth credential spend-cap status via GET /v1/balance. Safe read-only call with no charges.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {},
  },
  async () => {
    try {
      const balance = await client.getBalance()
      return jsonResult(balance)
    } catch (error) {
      return errorResult(formatToolError(error, client))
    }
  },
)

function jsonResult(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] }
}

function errorResult(message: string) {
  return { content: [{ type: 'text' as const, text: message }], isError: true }
}

}
