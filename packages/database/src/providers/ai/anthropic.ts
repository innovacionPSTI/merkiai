/**
 * HU-135 · Adaptador Anthropic (Messages API, API directa).
 *
 * Salida estructurada: se fuerza una herramienta (`tool_choice`) cuyo
 * `input_schema` es el JSON Schema del contrato (HU-222); el objeto que devuelve
 * el modelo NO se considera válido hasta que la tubería lo valide y sanee.
 * Errores → códigos abstractos (nunca la llave ni el cuerpo crudo).
 */
import { AIProviderError, type AIProvider, type GenerateRequest, type GenerateResult } from './types'

type Fetch = typeof fetch
const API = 'https://api.anthropic.com/v1/messages'
const VERSION = '2023-06-01'

interface AnthropicContent { type: string; text?: string; name?: string; input?: unknown }
interface AnthropicResponse { content?: AnthropicContent[]; usage?: { input_tokens?: number; output_tokens?: number }; stop_reason?: string }

export class AnthropicProvider implements AIProvider {
  readonly name = 'anthropic' as const

  constructor(private readonly apiKey: string, private readonly doFetch: Fetch = fetch) {
    if (!apiKey) throw new AIProviderError('auth', 'sin API key del proveedor de IA')
  }

  async generate(req: GenerateRequest): Promise<GenerateResult> {
    const body: Record<string, unknown> = {
      model: req.model,
      system: req.system,
      max_tokens: req.maxOutputTokens,
      messages: req.messages,
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    }
    if (req.output) {
      body.tools = [{ name: req.output.name, description: req.output.description, input_schema: req.output.schema }]
      body.tool_choice = { type: 'tool', name: req.output.name }
    }

    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), req.timeoutMs ?? 30_000)
    let res: Response
    try {
      res = await this.doFetch(API, {
        method: 'POST',
        headers: { 'x-api-key': this.apiKey, 'anthropic-version': VERSION, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      })
    } catch (e) {
      throw new AIProviderError((e as Error)?.name === 'AbortError' ? 'timeout' : 'unavailable', 'no se pudo contactar al proveedor de IA')
    } finally {
      clearTimeout(timer)
    }

    if (!res.ok) {
      const code = res.status === 401 || res.status === 403 ? 'auth'
        : res.status === 429 ? 'rate_limited'
        : res.status === 400 || res.status === 404 || res.status === 413 ? 'bad_request'
        : 'unavailable'
      throw new AIProviderError(code, `proveedor de IA respondió ${res.status}`)
    }

    const json = (await res.json().catch(() => null)) as AnthropicResponse | null
    if (!json) throw new AIProviderError('invalid_output', 'respuesta ilegible del proveedor')
    const usage = { inputTokens: json.usage?.input_tokens ?? 0, outputTokens: json.usage?.output_tokens ?? 0 }
    const blocks = json.content ?? []
    if (req.output) {
      const tool = blocks.find((b) => b.type === 'tool_use' && b.name === req.output!.name)
      if (!tool) throw new AIProviderError('invalid_output', 'el modelo no devolvió la salida estructurada')
      return { data: tool.input, usage, stopReason: json.stop_reason }
    }
    const text = blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('')
    return { text, usage, stopReason: json.stop_reason }
  }
}
