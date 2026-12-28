import { t } from "@/lib/i18n";
import { z } from "zod";
import { getProviderBaseUrl } from "@/utils/ai/provider";

const modelSchema = z.object({
  id: z.string().optional(), name: z.string().optional(),
  display_name: z.string().optional(), displayName: z.string().optional(),
  inputTokenLimit: z.number().int().positive().optional(),
  outputTokenLimit: z.number().int().positive().optional(),
});

export type SuggestedModelType = "text" | "image" | "video" | "audio";
type ModelSuggestion = SuggestedModelType | "skip";
type ModelMetadata = { tags: string; description: string; endpoints: string[] };

function recordOf(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function stringOf(value: unknown) {
  return typeof value === "string" ? value : "";
}

function listOf(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string")
    : typeof value === "string" ? [value] : [];
}

function skipMetadata(metadata: ModelMetadata) {
  const tags = metadata.tags.toLowerCase();
  if (/(工具|嵌入|重排|审核|审查|语音识别|语音转写|实时|\btool\b|embedding|rerank|moderation|whisper|\basr\b|realtime)/.test(tags)) return true;
  const description = metadata.description.toLowerCase();
  return /(^|[，。,\s])(embedding|rerank|moderation|whisper|speech-to-text|transcription|realtime)([，。,\s]|$)|语音识别|语音转写|文本嵌入|重排序/.test(description);
}

function typeFromTags(tags: string): SuggestedModelType | undefined {
  const value = tags.toLowerCase();
  if (/图片|图像|绘画/.test(value)) return "image";
  if (/视频/.test(value)) return "video";
  if (/音频|音乐|语音/.test(value)) return "audio";
  if (/对话|聊天|文本/.test(value)) return "text";
  return undefined;
}

function typeFromDescription(description: string): SuggestedModelType | undefined {
  const value = description.toLowerCase();
  if (/图片生成|图像生成|生成图片|image generation|generate image/.test(value)) return "image";
  if (/视频生成|生成视频|文生视频|图生视频|video generation|generate video/.test(value)) return "video";
  if (/音频生成|生成音频|音乐生成|语音合成|文本转语音|text-to-speech|speech synthesis|music generation|audio generation/.test(value)) return "audio";
  if (/对话|聊天|chat completion/.test(value)) return "text";
  return undefined;
}

function typeFromEndpoints(endpoints: string[]): SuggestedModelType | undefined {
  const values = endpoints.map(item => item.toLowerCase());
  if (values.some(item => /audio|speech|tts/.test(item))) return "audio";
  if (values.some(item => /video/.test(item))) return "video";
  if (values.some(item => /image/.test(item))) return "image";
  if (values.some(item => /openai|chat|responses|anthropic|gemini|claude|messages/.test(item))) return "text";
  return undefined;
}

function inferTypeFromId(id: string): ModelSuggestion {
  const value = id.toLowerCase().split("/").pop()?.replaceAll("_", "-") ?? "";
  if (/embedding|embed-|(-|^)embed($|-)|rerank|moderation|whisper|transcri|speech-to-text|(^|-)(asr|realtime|voice-clone)($|-)/.test(value)) return "skip";
  if (/audio-preview|audio-chat/.test(value)) return "text";
  if (/(^|-)(sora|veo|kling|hailuo|seedance|runway|pika|luma|vidu|cogvideo|mochi|pixverse)(-|$)|hunyuan-video|wan2|wanx-video|(^|-)video($|-)|(^|-)(t2v|i2v)($|-)|text-to-video/.test(value)) return "video";
  if (/dall-?e|gpt-image|(^|-)image($|-)|imagen|flux|sdxl|stable-diffusion|midjourney|seedream|seededit|kolors|recraft|ideogram|kandinsky|cogview|hunyuan-image|nano-banana|qwen-image|(^|-)t2i($|-)|(^|-)i2i($|-)|text-to-image/.test(value)) return "image";
  if (/tts|speech|voice|music|suno|udio|lyria|seed-audio|(^|-)audio($|-)|audio-gen|cosyvoice|fish-speech|minimax-speech|qwen-audio|sound/.test(value)) return "audio";
  return "text";
}

function suggestModelType(id: string, metadata?: ModelMetadata): ModelSuggestion {
  if (metadata) {
    if (skipMetadata(metadata)) return "skip";
    const matched = typeFromTags(metadata.tags) ?? typeFromDescription(metadata.description) ?? typeFromEndpoints(metadata.endpoints);
    if (matched) return matched;
  }
  return inferTypeFromId(id);
}

// ACT: New API 等中转的 /api/pricing 为公开元数据，可能缺失或较慢；超时或失败时退回模型 ID 推断，不影响 /models 正常返回。
async function fetchPricingMetadata(apiUrl: string, signal?: AbortSignal) {
  const result = new Map<string, ModelMetadata>();
  try {
    const url = new URL("/api/pricing", apiUrl);
    if (!["http:", "https:"].includes(url.protocol)) return result;
    const timeout = AbortSignal.timeout(6000);
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      return result;
    }
    const raw: unknown = await response.json();
    const data = Array.isArray(raw) ? raw : recordOf(raw).data;
    const list = Array.isArray(data) ? data : Array.isArray(recordOf(data).models) ? recordOf(data).models as unknown[] : [];
    for (const entry of list) {
      const item = recordOf(entry);
      const id = stringOf(item.model_name) || stringOf(item.id) || stringOf(item.name);
      if (!id) continue;
      const metadata: ModelMetadata = {
        tags: listOf(item.tags).join(","),
        description: stringOf(item.description),
        endpoints: listOf(item.supported_endpoint_types),
      };
      result.set(id, metadata);
      result.set(id.toLowerCase(), metadata);
    }
  } catch {
    // 元数据是可选增强；未提供 /api/pricing 或解析失败时使用模型 ID 启发式分类。
  }
  return result;
}

export async function fetchProviderModels({ apiUrl, protocol, apiKey, headers: customHeaders, signal }: { apiUrl: string; protocol: string; apiKey: string; headers?: Record<string, string>; signal?: AbortSignal }) {
  const url = new URL(getProviderBaseUrl(apiUrl, protocol));
  url.pathname = `${url.pathname.replace(/\/+$/, "")}${protocol === "anthropic-messages" ? "/v1" : ""}/models`;
  const headers = new Headers({ Accept: "application/json" });
  if (protocol === "anthropic-messages") {
    headers.set("anthropic-version", "2023-06-01");
    headers.set("x-api-key", apiKey);
    url.searchParams.set("limit", "1000");
  } else if (apiKey) headers.set("Authorization", `Bearer ${apiKey}`);
  for (const [name, value] of Object.entries(customHeaders ?? {})) headers.set(name, value);

  const metadataPromise = protocol === "cli" ? Promise.resolve(new Map<string, ModelMetadata>()) : fetchPricingMetadata(apiUrl, signal);
  const models = new Map<string, { id: string; label: string; contextWindow?: number; maxOutputTokens?: number }>();
  const cursors = new Set<string>();
  const timeoutSignal = AbortSignal.timeout(30000);
  const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  while (true) {
    const response = await fetch(url, { headers, signal: requestSignal, redirect: "error" });
    if (!response.ok) throw new Error(t`模型列表获取失败（HTTP ${response.status}），请检查 API 地址、连接协议和密钥是否正确。`);
    const result = z.object({
      data: z.array(modelSchema),
      has_more: z.boolean().optional(), last_id: z.string().nullable().optional(),
    }).parse(await response.json());
    const items = result.data;
    for (const item of items) {
      const id = item.id?.trim();
      if (!id) throw new Error("获取到的模型列表包含无效的模型 ID，无法正常加载。");
      models.set(id, { id, label: item.display_name || item.displayName || id, contextWindow: item.inputTokenLimit, maxOutputTokens: item.outputTokenLimit });
    }
    const cursor = protocol === "anthropic-messages" && result.has_more ? result.last_id : undefined;
    if (protocol === "anthropic-messages" && result.has_more && !cursor) throw new Error("模型列表缺少分页游标，无法继续获取后续模型。");
    if (!cursor) break;
    if (cursors.has(cursor)) throw new Error("模型列表返回了重复的分页游标，已停止获取后续模型。");
    cursors.add(cursor);
    url.searchParams.set("after_id", cursor);
  }
  const metadata = await metadataPromise;
  return [...models.values()].flatMap(model => {
    const type = suggestModelType(model.id, metadata.get(model.id) ?? metadata.get(model.id.toLowerCase()));
    return type === "skip" ? [] : [{ ...model, type }];
  });
}
