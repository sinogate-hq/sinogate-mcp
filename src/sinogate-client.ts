export const DEFAULT_BASE_URL = 'https://api.sinogate.ai/v1'
export const DOMESTIC_DEFAULT_BASE_URL = 'https://api.shenkongdu.com/v1'
export const PRICING_URL = 'https://sinogate.ai/docs/models-pricing'
export const DOMESTIC_PRICING_URL = 'https://shenkongdu.com/docs/models-pricing'

/** Map API host → public site host that serves /admin/models and docs. */
const API_TO_SITE_HOST: Record<string, string> = {
  'api.sinogate.ai': 'sinogate.ai',
  'sinogate.ai': 'sinogate.ai',
  'api.shenkongdu.com': 'shenkongdu.com',
  'shenkongdu.com': 'shenkongdu.com',
}

export type SiteKind = 'overseas' | 'domestic' | 'custom'

export function siteKindFromHostname(hostname: string): SiteKind {
  const host = hostname.toLowerCase()
  if (host === 'api.sinogate.ai' || host === 'sinogate.ai') return 'overseas'
  if (host === 'api.shenkongdu.com' || host === 'shenkongdu.com') return 'domestic'
  return 'custom'
}

export function pricingUrlForHostname(hostname: string): string {
  return siteKindFromHostname(hostname) === 'domestic' ? DOMESTIC_PRICING_URL : PRICING_URL
}

export function portalUrlForHostname(hostname: string): string {
  const kind = siteKindFromHostname(hostname)
  if (kind === 'domestic') return 'https://shenkongdu.com'
  if (kind === 'overseas') return 'https://sinogate.ai'
  return `https://${hostname.replace(/^api\./, '')}`
}

/** 只透传平台已声明（非空）的视频参数，空数组视为未声明，不伪造默认值。 */
function videoOptionsOf(params: PublicCatalogModel['generation_params']): { video_options?: NonNullable<ListedModel['video_options']> } {
  if (!params) return {}
  const durations = params.video_durations?.length ? params.video_durations : undefined
  const resolutions = params.video_resolutions?.length ? params.video_resolutions : undefined
  const ratios = params.video_ratios?.length ? params.video_ratios : undefined
  if (!durations && !resolutions && !ratios) return {}
  return {
    video_options: {
      ...(durations ? { durations } : {}),
      ...(resolutions ? { resolutions } : {}),
      ...(ratios ? { ratios } : {}),
    },
  }
}

export function brandLabelForHostname(hostname: string): string {
  const kind = siteKindFromHostname(hostname)
  if (kind === 'domestic') return '深空渡'
  if (kind === 'overseas') return 'SinoGate'
  return 'API'
}

const REQUEST_TIMEOUT_MS = 45_000
const IMAGE_TIMEOUT_MS = 120_000
const MAX_RESPONSE_BYTES = 5_000_000

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  name?: string
  tool_call_id?: string
}

export type ChatRequest = {
  model: string
  messages: ChatMessage[]
  temperature?: number
  max_tokens?: number
  enable_thinking?: boolean
}

export type ChatResponse = {
  id?: string
  model?: string
  choices?: Array<{
    index?: number
    finish_reason?: string | null
    message?: {
      role?: string
      content?: string | null
      reasoning_content?: string | null
    }
  }>
  usage?: Record<string, unknown>
  [key: string]: unknown
}

export type ModelInfo = {
  id: string
  display_name?: string
  owned_by?: string
  description?: string
  modalities?: string[]
  supports_thinking?: boolean
  thinking_required?: boolean
}

type PublicCatalogModel = {
  id: string
  display_name?: string
  description?: string
  description_en?: string
  brand?: string
  modalities?: string[]
  free?: boolean
  supports_thinking?: boolean
  thinking_required?: boolean
  pricing?: {
    currency?: string
    input_per_1m_tokens?: number
    output_per_1m_tokens?: number
    cache_input_per_1m_tokens?: number
    per_image?: number
    billing_expr?: string
  }
  limits?: Record<string, unknown>
  generation_params?: {
    video_durations?: number[]
    video_resolutions?: string[]
    video_ratios?: string[]
  }
}

type OpenAiModelsResponse = { data?: ModelInfo[] }
type PublicCatalogResponse = {
  code?: number
  msg?: string
  data?: { data?: PublicCatalogModel[] } | PublicCatalogModel[]
}

export type ListedModel = {
  id: string
  display_name: string
  provider: string | null
  description: string
  modalities: string[]
  supports_thinking: boolean
  thinking_required: boolean
  pricing: {
    currency: string
    input_per_1m_tokens?: number
    output_per_1m_tokens?: number
    cache_input_per_1m_tokens?: number
    per_image?: number
    billing_expr?: string
  } | null
  /** 已声明的视频参数；只列出平台声明的维度，缺失表示未声明（以接口报错为准）。 */
  video_options?: {
    durations?: number[]
    resolutions?: string[]
    ratios?: string[]
  }
  pricing_url: string
}

export type ImageGenerationRequest = {
  model: string
  prompt: string
  n?: number
  size?: string
  response_format?: 'url' | 'b64_json'
}

export type ImageEditRequest = {
  model: string
  prompt: string
  image: string | string[]
  n?: number
  size?: string
  response_format?: 'url' | 'b64_json'
}

export type ImageGenerationResponse = {
  created?: number
  data?: Array<{ url?: string; b64_json?: string }>
  [key: string]: unknown
}

export type VideoSubmitRequest = {
  model: string
  prompt: string
  duration?: number
  resolution?: string
  ratio?: string
  callback_url?: string
  image_url?: string
  extra?: Record<string, unknown>
}

export type VideoJob = {
  id: string
  status: string
  model?: string
  url?: string
  url_expires_hint?: string
  error?: unknown
  created_at?: string
  updated_at?: string
  [key: string]: unknown
}

export type VideoListResponse = {
  data: VideoJob[]
  page: number
  page_size: number
  total: number
}

export class SinoGateClient {
  readonly baseUrl: string
  readonly siteKind: SiteKind
  readonly pricingUrl: string
  readonly portalUrl: string
  readonly brandLabel: string
  private readonly apiRoot: URL
  private readonly catalogRoot: URL
  private readonly apiKey: string

  constructor(apiKey: string, configuredBaseUrl = DEFAULT_BASE_URL) {
    this.apiKey = apiKey.trim()
    if (!this.apiKey) {
      throw new Error(
        'API key is required (SINOGATE_API_KEY or SHENKONGDU_API_KEY). Create one at https://sinogate.ai or https://shenkongdu.com.',
      )
    }

    const parsed = new URL(configuredBaseUrl.trim() || DEFAULT_BASE_URL)
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error('Base URL must not contain credentials, a query string, or a fragment.')
    }
    const isLocalHttp = parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
    if (parsed.protocol !== 'https:' && !isLocalHttp) {
      throw new Error('Base URL must use HTTPS (HTTP is allowed for localhost development).')
    }

    const path = parsed.pathname.replace(/\/+$/, '')
    if (path !== '' && path !== '/v1') {
      throw new Error(
        'Base URL must be an API origin or end in /v1, for example https://api.sinogate.ai/v1 or https://api.shenkongdu.com/v1.',
      )
    }

    this.apiRoot = new URL(parsed.origin)
    this.catalogRoot = new URL(parsed.origin)
    // Production API subdomains expose only /v1; the priced catalog is on the main site.
    const apiHost = this.catalogRoot.hostname.toLowerCase()
    const siteHost = API_TO_SITE_HOST[apiHost]
    if (siteHost) {
      this.catalogRoot.hostname = siteHost
    }
    this.baseUrl = `${parsed.origin}/v1`
    this.siteKind = siteKindFromHostname(apiHost)
    this.pricingUrl = pricingUrlForHostname(apiHost)
    this.portalUrl = portalUrlForHostname(apiHost)
    this.brandLabel = brandLabelForHostname(apiHost)
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    return this.requestJson<ChatResponse>(new URL('/v1/chat/completions', this.apiRoot), {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify(request),
    })
  }

  async generateImage(request: ImageGenerationRequest): Promise<ImageGenerationResponse> {
    return this.requestJson<ImageGenerationResponse>(new URL('/v1/images/generations', this.apiRoot), {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify(request),
    }, IMAGE_TIMEOUT_MS)
  }

  async editImage(request: ImageEditRequest): Promise<ImageGenerationResponse> {
    return this.requestJson<ImageGenerationResponse>(new URL('/v1/images/edits', this.apiRoot), {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify(request),
    }, IMAGE_TIMEOUT_MS)
  }

  async submitVideo(request: VideoSubmitRequest, idempotencyKey?: string): Promise<VideoJob> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.apiKey}` }
    if (idempotencyKey?.trim()) {
      headers['Idempotency-Key'] = idempotencyKey.trim()
    }
    return this.requestJson<VideoJob>(new URL('/v1/videos', this.apiRoot), {
      method: 'POST',
      headers,
      body: JSON.stringify(request),
    })
  }

  async getVideo(id: string): Promise<VideoJob> {
    const pathId = encodeURIComponent(id.trim())
    return this.requestJson<VideoJob>(new URL(`/v1/videos/${pathId}`, this.apiRoot), {
      method: 'GET',
      headers: { Authorization: `Bearer ${this.apiKey}` },
    })
  }

  async listVideos(params?: { status?: string; page?: number; page_size?: number }): Promise<VideoListResponse> {
    const url = new URL('/v1/videos', this.apiRoot)
    if (params?.status?.trim()) url.searchParams.set('status', params.status.trim())
    if (params?.page !== undefined) url.searchParams.set('page', String(params.page))
    if (params?.page_size !== undefined) url.searchParams.set('page_size', String(params.page_size))
    return this.requestJson<VideoListResponse>(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${this.apiKey}` },
    })
  }

  async cancelVideo(id: string): Promise<VideoJob> {
    const pathId = encodeURIComponent(id.trim())
    return this.requestJson<VideoJob>(new URL(`/v1/videos/${pathId}`, this.apiRoot), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${this.apiKey}` },
    })
  }

  /** Absolute URL for GET /v1/videos/{id}/content (agent downloads; this server does not stream MP4). */
  videoContentUrl(id: string): string {
    const pathId = encodeURIComponent(id.trim())
    return new URL(`/v1/videos/${pathId}/content`, this.apiRoot).toString()
  }

  async listModels(provider?: string, modality?: string): Promise<{ models: ListedModel[]; pricingAvailable: boolean }> {
    const [modelsResponse, catalogResult] = await Promise.all([
      this.requestJson<OpenAiModelsResponse>(new URL('/v1/models', this.apiRoot), { method: 'GET' }),
      this.requestJson<PublicCatalogResponse>(new URL('/admin/models', this.catalogRoot), {
        method: 'POST',
        body: '{}',
      }).then((value) => ({ value, error: null as string | null }))
        .catch((error: unknown) => ({ value: null, error: messageOf(error) })),
    ])

    const envelopeData = catalogResult.value?.data
    const catalogModels = Array.isArray(envelopeData) ? envelopeData : envelopeData?.data ?? []
    const catalogById = new Map(catalogModels.map((model) => [model.id, model] as const))
    const listed = (modelsResponse.data ?? []).map((model): ListedModel => {
      const catalog = catalogById.get(model.id)
      const price = catalog?.pricing
      return {
        id: model.id,
        display_name: catalog?.display_name || model.display_name || model.id,
        provider: catalog?.brand || null,
        description: catalog?.description_en || catalog?.description || model.description || '',
        modalities: catalog?.modalities || model.modalities || [],
        supports_thinking: catalog?.supports_thinking ?? model.supports_thinking ?? false,
        thinking_required: catalog?.thinking_required ?? model.thinking_required ?? false,
        pricing: price ? {
          currency: price.currency || 'USD',
          ...(price.input_per_1m_tokens == null ? {} : { input_per_1m_tokens: price.input_per_1m_tokens }),
          ...(price.output_per_1m_tokens == null ? {} : { output_per_1m_tokens: price.output_per_1m_tokens }),
          ...(price.cache_input_per_1m_tokens == null ? {} : { cache_input_per_1m_tokens: price.cache_input_per_1m_tokens }),
          ...(price.per_image == null ? {} : { per_image: price.per_image }),
          ...(price.billing_expr ? { billing_expr: price.billing_expr } : {}),
        } : null,
        ...videoOptionsOf(catalog?.generation_params),
        pricing_url: this.pricingUrl,
      }
    })

    let filtered = listed
    if (provider?.trim()) {
      filtered = filtered.filter((model) => matchesProvider(model, provider.trim()))
    }
    if (modality?.trim()) {
      const needle = modality.trim().toLowerCase()
      filtered = filtered.filter((model) =>
        model.modalities.some((item) => item.toLowerCase() === needle))
    }

    return {
      models: filtered,
      pricingAvailable: catalogResult.value !== null && (catalogResult.value.code === undefined || catalogResult.value.code === 200),
    }
  }

  private async requestJson<T>(url: URL, init: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
    const label = this.brandLabel
    let response: Response
    try {
      response = await fetch(url, {
        ...init,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...init.headers,
        },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      })
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new Error(`${label} API request timed out after ${timeoutMs / 1000} seconds.`)
      }
      throw new Error(`Could not reach the ${label} API: ${messageOf(error)}`)
    }

    const contentLength = Number(response.headers.get('content-length') || 0)
    if (contentLength > MAX_RESPONSE_BYTES) {
      throw new Error(`${label} API response exceeded the 5 MB safety limit.`)
    }

    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
      throw new Error(`${label} API response exceeded the 5 MB safety limit.`)
    }

    let body: unknown
    try {
      body = text ? JSON.parse(text) : {}
    } catch {
      body = { message: text.slice(0, 500) }
    }

    if (!response.ok) {
      const apiMessage = getApiErrorMessage(body).replaceAll(this.apiKey, '[redacted]')
      throw new Error(`${label} API returned HTTP ${response.status}${apiMessage ? `: ${apiMessage}` : '.'}`)
    }
    return body as T
  }
}

function matchesProvider(model: ListedModel, requested: string): boolean {
  const needle = requested.toLowerCase()
  const provider = model.provider?.toLowerCase() ?? ''
  const id = model.id.toLowerCase()
  const aliases: Record<string, string[]> = {
    kimi: ['moonshot'],
    moonshot: ['kimi'],
    glm: ['zhipu', 'chatglm'],
    zhipu: ['glm', 'chatglm'],
  }
  const terms = [needle, ...(aliases[needle] ?? [])]
  return terms.some((term) => provider.includes(term) || id.includes(term))
}

function getApiErrorMessage(body: unknown): string {
  if (!body || typeof body !== 'object') return ''
  const record = body as Record<string, unknown>
  const error = record.error
  if (typeof error === 'string') return error.slice(0, 500)
  if (error && typeof error === 'object') {
    const message = (error as Record<string, unknown>).message
    if (typeof message === 'string') return message.slice(0, 500)
  }
  return typeof record.message === 'string' ? record.message.slice(0, 500) : ''
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
