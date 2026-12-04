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

function overseasModelPrefixes(): string[] {
  const raw = process.env.MCP_OVERSEAS_MODEL_PREFIXES?.trim()
  if (raw) {
    return raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  }
  return ['dola-', 'dreamina-']
}

function inferModelRoute(modelId: string, modalities: string[]): 'domestic' | 'overseas' | undefined {
  const isMedia = modalities.some((m) => {
    const lower = m.toLowerCase()
    return lower === 'image' || lower === 'video'
  })
  if (!isMedia) return undefined
  const lowerId = modelId.toLowerCase()
  return overseasModelPrefixes().some((prefix) => lowerId.startsWith(prefix)) ? 'overseas' : 'domestic'
}

function inferVideoCapabilities(modelId: string): {
  supports_reference_video?: boolean
  supports_audio?: boolean
  default_audio?: boolean
} {
  const lower = modelId.toLowerCase()
  if (lower.startsWith('wan3.') || lower.includes('seedance-2-')) {
    return {
      supports_reference_video: true,
      supports_audio: true,
      default_audio: true,
    }
  }
  if (lower.startsWith('wan2.6-')) {
    return {
      supports_reference_video: false,
      supports_audio: true,
      default_audio: false,
    }
  }
  return {}
}

/**
 * 把平台声明的模型能力透传给调用方。空数组 / 空值视为未声明，不伪造默认值。
 * 覆盖：参考图上限、图片尺寸、视频时长/分辨率/比例/参考视频/音频、上下文与速率上限。
 */
function capabilitiesOf(catalog: PublicCatalogModel | undefined, modelId: string, modalities: string[]): Partial<ListedModel> {
  const out: Partial<ListedModel> = {}
  const route = inferModelRoute(modelId, modalities)
  if (route) out.route = route
  if (!catalog) return out
  const maxImages = catalog.max_input_images
  if (typeof maxImages === 'number' && maxImages > 0) {
    out.max_input_images = maxImages
  }
  const params = catalog.generation_params
  const sizes = nonEmpty(params?.image_sizes)
  if (sizes) out.image_options = { sizes }
  const durations = nonEmpty(params?.video_durations)
  const resolutions = nonEmpty(params?.video_resolutions)
  const ratios = nonEmpty(params?.video_ratios)
  const isVideo = modalities.some((m) => m.toLowerCase() === 'video')
  const videoFlags = isVideo ? inferVideoCapabilities(modelId) : {}
  if (durations || resolutions || ratios || Object.keys(videoFlags).length > 0) {
    out.video_options = {
      ...(durations ? { durations } : {}),
      ...(resolutions ? { resolutions } : {}),
      ...(ratios ? { ratios } : {}),
      ...videoFlags,
    }
  }
  const limits = catalog.limits ?? {}
  const limitOut: NonNullable<ListedModel['limits']> = {}
  for (const key of ['rpm', 'tpm', 'context_window', 'max_input_tokens', 'max_output_tokens'] as const) {
    const value = limits[key]
    if (typeof value === 'number' && value > 0) limitOut[key] = value
  }
  if (Object.keys(limitOut).length > 0) out.limits = limitOut
  return out
}

function nonEmpty<T>(values: T[] | undefined): T[] | undefined {
  return values && values.length > 0 ? values : undefined
}

export function brandLabelForHostname(hostname: string): string {
  const kind = siteKindFromHostname(hostname)
  if (kind === 'domestic') return '深空渡'
  if (kind === 'overseas') return 'SinoGate'
  return 'API'
}

const REQUEST_TIMEOUT_MS = 45_000
const CHAT_TIMEOUT_MS = 120_000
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
    input_per_1m_tokens?: number | null
    output_per_1m_tokens?: number | null
    cache_input_per_1m_tokens?: number | null
    per_image?: number | null
    billing_expr?: string | null
    cny_input_per_1m_tokens?: number | null
    cny_output_per_1m_tokens?: number | null
    cny_cache_input_per_1m_tokens?: number | null
    cny_per_image?: number | null
    cny_billing_expr?: string | null
  }
  limits?: {
    rpm?: number | null
    tpm?: number | null
    context_window?: number | null
    max_input_tokens?: number | null
    max_output_tokens?: number | null
  }
  max_input_images?: number
  generation_params?: {
    image_sizes?: string[]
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
  /** 平台声明的能力；字段缺失表示未声明，以接口报错为准，不要猜。 */
  free: boolean
  /** 媒体模型所在节点线路：domestic（国内节点，生成与下载较快）或 overseas（海外节点，中国大陆下载可能较慢）。 */
  route?: 'domestic' | 'overseas'
  /** 参考图/编辑能力：可接受的最大参考图张数；0 或缺失表示不支持参考图。 */
  max_input_images?: number
  /** 已声明的图片尺寸（如 1024x1024）。 */
  image_options?: {
    sizes?: string[]
  }
  /** 已声明的视频参数（时长 / 分辨率 / 比例 / 参考视频 / 音频）。 */
  video_options?: {
    durations?: number[]
    resolutions?: string[]
    ratios?: string[]
    supports_reference_video?: boolean
    supports_audio?: boolean
    default_audio?: boolean
  }
  /** 已声明的上下文与速率上限，只包含平台给出的非空值。 */
  limits?: {
    rpm?: number
    tpm?: number
    context_window?: number
    max_input_tokens?: number
    max_output_tokens?: number
  }
  pricing_url: string
}

export type ImageExtensionFields = {
  sequential_image_generation?: 'auto' | 'disabled'
  sequential_image_generation_options?: { max_images?: number | undefined }
  text_recognition?: boolean
  background?: 'auto' | 'opaque' | 'transparent'
  output_format?: 'png' | 'jpeg' | 'webp'
}

export type ImageGenerationRequest = ImageExtensionFields & {
  model: string
  prompt: string
  n?: number
  size?: string
  response_format?: 'url' | 'b64_json'
}

export type ImageEditRequest = ImageExtensionFields & {
  model: string
  prompt?: string
  image: string | string[]
  n?: number
  size?: string
  response_format?: 'url' | 'b64_json'
  layer_decomposition?: boolean
  layer_decomposition_options?: { max_images?: number | undefined; text_recognition?: boolean | undefined }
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
  reference_videos?: string[]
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

export type SinoGateClientOptions = {
  /** Allow plain HTTP for internal container-to-container upstreams (e.g. http://app-api:8080). */
  allowInternalHttp?: boolean
  /** Override the origin used to fetch POST /admin/models (e.g. http://app-portal:8080). */
  catalogBaseUrl?: string
  /** Public API base URL shown to callers (e.g. https://api.shenkongdu.com/v1) when requests go over an internal network. */
  publicApiBaseUrl?: string
}

function resolveCatalogPricing(
  price: PublicCatalogModel['pricing'] | undefined,
  siteKind: SiteKind,
): ListedModel['pricing'] {
  if (!price) return null
  const hasCny =
    price.cny_input_per_1m_tokens != null
    || price.cny_output_per_1m_tokens != null
    || price.cny_cache_input_per_1m_tokens != null
    || price.cny_per_image != null
    || Boolean(price.cny_billing_expr)
  if (siteKind === 'domestic' && hasCny) {
    const cnyBillingExpr = price.cny_billing_expr
      ? price.cny_billing_expr
          .replace(/"usdPerSec"\s*:/g, '"cnyPerSec":')
          .replace(/"usd"\s*:/g, '"cny":')
      : undefined
    return {
      currency: 'CNY',
      ...(price.cny_input_per_1m_tokens == null ? {} : { input_per_1m_tokens: price.cny_input_per_1m_tokens }),
      ...(price.cny_output_per_1m_tokens == null ? {} : { output_per_1m_tokens: price.cny_output_per_1m_tokens }),
      ...(price.cny_cache_input_per_1m_tokens == null ? {} : { cache_input_per_1m_tokens: price.cny_cache_input_per_1m_tokens }),
      ...(price.cny_per_image == null ? {} : { per_image: price.cny_per_image }),
      ...(cnyBillingExpr ? { billing_expr: cnyBillingExpr } : {}),
    }
  }
  return {
    currency: (price.currency || 'USD').toUpperCase(),
    ...(price.input_per_1m_tokens == null ? {} : { input_per_1m_tokens: price.input_per_1m_tokens }),
    ...(price.output_per_1m_tokens == null ? {} : { output_per_1m_tokens: price.output_per_1m_tokens }),
    ...(price.cache_input_per_1m_tokens == null ? {} : { cache_input_per_1m_tokens: price.cache_input_per_1m_tokens }),
    ...(price.per_image == null ? {} : { per_image: price.per_image }),
    ...(price.billing_expr ? { billing_expr: price.billing_expr } : {}),
  }
}

export class SinoGateClient {
  readonly baseUrl: string
  readonly siteKind: SiteKind
  readonly pricingUrl: string
  readonly portalUrl: string
  readonly brandLabel: string
  private readonly apiRoot: URL
  private readonly publicApiRoot: URL
  private readonly catalogRoot: URL
  private readonly apiKey: string

  constructor(apiKey: string, configuredBaseUrl = DEFAULT_BASE_URL, options?: SinoGateClientOptions) {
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
    const allowHttp = isLocalHttp || (options?.allowInternalHttp === true && parsed.protocol === 'http:')
    if (parsed.protocol !== 'https:' && !allowHttp) {
      throw new Error('Base URL must use HTTPS (HTTP is allowed for localhost development).')
    }

    const path = parsed.pathname.replace(/\/+$/, '')
    if (path !== '' && path !== '/v1') {
      throw new Error(
        'Base URL must be an API origin or end in /v1, for example https://api.sinogate.ai/v1 or https://api.shenkongdu.com/v1.',
      )
    }

    this.apiRoot = new URL(parsed.origin)
    const publicParsed = options?.publicApiBaseUrl?.trim()
      ? new URL(options.publicApiBaseUrl.trim())
      : parsed
    this.publicApiRoot = new URL(publicParsed.origin)

    if (options?.catalogBaseUrl?.trim()) {
      this.catalogRoot = new URL(new URL(options.catalogBaseUrl.trim()).origin)
    } else {
      this.catalogRoot = new URL(parsed.origin)
      // Production API subdomains expose only /v1; the priced catalog is on the main site.
      const apiHost = this.catalogRoot.hostname.toLowerCase()
      const siteHost = API_TO_SITE_HOST[apiHost]
      if (siteHost) {
        this.catalogRoot.hostname = siteHost
      }
    }

    const publicHost = this.publicApiRoot.hostname.toLowerCase()
    this.baseUrl = `${this.publicApiRoot.origin}/v1`
    this.siteKind = siteKindFromHostname(publicHost)
    this.pricingUrl = pricingUrlForHostname(publicHost)
    this.portalUrl = portalUrlForHostname(publicHost)
    this.brandLabel = brandLabelForHostname(publicHost)
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    return this.requestJson<ChatResponse>(new URL('/v1/chat/completions', this.apiRoot), {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify(request),
    }, CHAT_TIMEOUT_MS)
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

  async getBalance(): Promise<Record<string, unknown>> {
    return this.requestJson<Record<string, unknown>>(new URL('/v1/balance', this.apiRoot), {
      method: 'GET',
      headers: { Authorization: `Bearer ${this.apiKey}` },
    })
  }

  /** Absolute URL for GET /v1/videos/{id}/content (agent downloads; this server does not stream MP4). */
  videoContentUrl(id: string): string {
    const pathId = encodeURIComponent(id.trim())
    return new URL(`/v1/videos/${pathId}/content`, this.publicApiRoot).toString()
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
      const modalities = catalog?.modalities || model.modalities || []
      return {
        id: model.id,
        display_name: catalog?.display_name || model.display_name || model.id,
        provider: catalog?.brand || null,
        description: catalog?.description_en || catalog?.description || model.description || '',
        modalities,
        supports_thinking: catalog?.supports_thinking ?? model.supports_thinking ?? false,
        thinking_required: catalog?.thinking_required ?? model.thinking_required ?? false,
        pricing: resolveCatalogPricing(price, this.siteKind),
        free: catalog?.free ?? false,
        ...capabilitiesOf(catalog, model.id, modalities),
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
      const fields = getApiErrorFields(body)
      throw new SinoGateApiError(
        `${label} API returned HTTP ${response.status}${apiMessage ? `: ${apiMessage}` : '.'}`,
        { status: response.status, ...fields },
      )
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

export class SinoGateApiError extends Error {
  readonly status: number
  readonly code: string | undefined
  readonly type: string | undefined
  readonly retryable: boolean | undefined
  readonly estimatedCost: number | undefined
  readonly availableBalance: number | undefined
  readonly currency: string | undefined

  constructor(
    message: string,
    fields: {
      status: number
      code?: string
      type?: string
      retryable?: boolean
      estimatedCost?: number
      availableBalance?: number
      currency?: string
    },
  ) {
    super(message)
    this.name = 'SinoGateApiError'
    this.status = fields.status
    this.code = fields.code
    this.type = fields.type
    this.retryable = fields.retryable
    this.estimatedCost = fields.estimatedCost
    this.availableBalance = fields.availableBalance
    this.currency = fields.currency
  }
}

function getApiErrorFields(body: unknown): {
  code?: string
  type?: string
  retryable?: boolean
  estimatedCost?: number
  availableBalance?: number
  currency?: string
} {
  if (!body || typeof body !== 'object') return {}
  const error = (body as Record<string, unknown>).error
  if (!error || typeof error !== 'object') return {}
  const record = error as Record<string, unknown>
  const out: {
    code?: string
    type?: string
    retryable?: boolean
    estimatedCost?: number
    availableBalance?: number
    currency?: string
  } = {}
  if (typeof record.code === 'string' && record.code) out.code = record.code.slice(0, 100)
  if (typeof record.type === 'string' && record.type) out.type = record.type.slice(0, 100)
  if (typeof record.retryable === 'boolean') out.retryable = record.retryable
  if (typeof record.estimated_cost === 'number' && Number.isFinite(record.estimated_cost)) {
    out.estimatedCost = record.estimated_cost
  }
  if (typeof record.available_balance === 'number' && Number.isFinite(record.available_balance)) {
    out.availableBalance = record.available_balance
  }
  if (typeof record.currency === 'string' && record.currency) {
    out.currency = record.currency.trim().toUpperCase().slice(0, 16)
  }
  return out
}

/** Error text for MCP clients: includes the API error code, type, and retryable flag when present. */
export function messageOf(error: unknown): string {
  if (error instanceof SinoGateApiError) {
    const parts = [
      error.code ? `code=${error.code}` : '',
      error.type ? `type=${error.type}` : '',
      error.retryable === undefined ? '' : `retryable=${error.retryable}`,
    ].filter(Boolean)
    return parts.length > 0 ? `${error.message} [${parts.join(', ')}]` : error.message
  }
  return error instanceof Error ? error.message : String(error)
}
