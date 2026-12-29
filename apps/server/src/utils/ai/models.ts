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
const toonflowCatalogModelSchema = z.object({
  id: z.string().min(1),
  label: z.string().optional(),
  type: z.enum(["text", "image", "video", "audio"]).optional(),
  modelInfo: z.object({
    mode: z.array(z.union([z.string().min(1), z.array(z.string().min(1))])).optional(),
    audio: z.union([z.literal("optional"), z.boolean()]).optional(),
    durationResolutionMap: z.array(z.object({
      duration: z.array(z.number()),
      resolution: z.array(z.string()),
      ratio: z.array(z.string()).optional(),
    })).optional(),
    imageSizes: z.array(z.string()).optional(),
    imageRatios: z.array(z.string()).optional(),
    voices: z.array(z.object({ title: z.string(), voice: z.string() })).optional(),
    rules: z.array(z.record(z.string(), z.json())).optional(),
  }).catchall(z.json()).optional(),
}).catchall(z.json());
type ToonflowCatalogModel = z.infer<typeof toonflowCatalogModelSchema>;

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

function catalogCapabilities(type: SuggestedModelType, info?: ToonflowCatalogModel["modelInfo"]) {
  if (!info) return {};
  if (type === "video") {
    return {
      ...(info.mode !== undefined ? { mode: info.mode } : {}),
      ...(info.audio !== undefined ? { audio: info.audio } : {}),
      ...(info.durationResolutionMap !== undefined ? { durationResolutionMap: info.durationResolutionMap } : {}),
    };
  }
  if (type === "image") {
    return {
      ...(info.imageSizes !== undefined ? { imageSizes: info.imageSizes } : {}),
      ...(info.imageRatios !== undefined ? { imageRatios: info.imageRatios } : {}),
    };
  }
  if (type === "audio") return info.voices !== undefined ? { voices: info.voices } : {};
  return {};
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

const fallbackMinDuration = 4;
const maxSupportedDuration = 120;

function videoDurations(text: string, modelId: string) {
  const result = new Set<number>();
  const addRange = (from: number, to = from) => {
    const min = Math.max(1, Math.min(from, to));
    const max = Math.min(maxSupportedDuration, Math.max(from, to));
    if (!Number.isInteger(min) || !Number.isInteger(max) || min > max) return;
    for (let duration = min; duration <= max; duration++) result.add(duration);
  };
  const value = text.replace(/\r?\n/g, " ");

  // ACT: 明确标明“时长 / 直出 / 单段 / 固定...输出”的区间优先于描述其他限制时出现的秒数。
  for (const match of value.matchAll(/(?:时长|生成时长|直出|单段|输出时长|固定[^。；\n]{0,16}?输出|固定输出)[^。；\n]{0,24}?(\d{1,3})\s*(?:秒|s)?\s*[-–—~～至到]\s*(\d{1,3})\s*(?:秒|s)/gi)) {
    addRange(Number(match[1]), Number(match[2]));
  }
  if (result.size) return [...result].sort((left, right) => left - right);

  // 离散时长列表，例如“支持 5/10/15 秒”。
  for (const match of value.matchAll(/(?:时长|支持|可选|仅支持)[^。；\n]{0,20}?((?:\d{1,3}\s*(?:秒|s)?\s*[、,/，]\s*)+\d{1,3}\s*(?:秒|s))/gi)) {
    for (const item of match[1]!.matchAll(/\d{1,3}/g)) addRange(Number(item[0]));
  }
  if (result.size) return [...result].sort((left, right) => left - right);

  // 只写最大时长时，从常用的最短生成时长开始补齐；名称后缀如 -30s 也作为上限。
  let maxDuration = 0;
  for (const match of value.matchAll(/(?:最长(?:可)?(?:一次性)?(?:生成|支持|输出)?|支持最长|单段|长达|时长不超过)\s*[^。；\n\d]{0,12}?(\d{1,3})\s*(?:秒|s)/gi)) {
    maxDuration = Math.max(maxDuration, Number(match[1]));
  }
  if (!maxDuration) {
    for (const match of value.matchAll(/支持\s*(\d{1,3})\s*(?:秒|s)(?!\s*[-–—~～至到])/gi)) {
      maxDuration = Math.max(maxDuration, Number(match[1]));
    }
  }
  if (!maxDuration) {
    const suffix = /(?:^|[-_])(\d{1,3})(?:s|sec)(?=$|[-_])/i.exec(modelId);
    if (suffix) maxDuration = Number(suffix[1]);
  }
  if (maxDuration >= 1) addRange(Math.min(fallbackMinDuration, maxDuration), maxDuration);
  if (result.size) return [...result].sort((left, right) => left - right);

  // “即可生成 16 秒”这类明确只给出一个时长的表达。
  const single = /(?:即可生成|可生成|生成)\s*(\d{1,3})\s*(?:秒|s)(?!\s*[-–—~～至到])/i.exec(value);
  if (single) addRange(Number(single[1]));
  return [...result].sort((left, right) => left - right);
}

function videoResolutions(text: string) {
  const result = new Set<string>();
  for (const match of text.matchAll(/(?<![a-z0-9])(\d{3,4}[pP]|[248][kK])(?![a-z0-9])/g)) {
    const before = text.slice(Math.max(0, (match.index ?? 0) - 8), match.index ?? 0);
    if (/不支持[^，。；\n]{0,6}$/.test(before)) continue;
    result.add(match[1]!.toLowerCase());
  }
  return [...result];
}

function videoRatios(text: string) {
  const result = new Set<string>();
  for (const match of text.matchAll(/(?<!\d)([1-9]\d{0,3}):([1-9]\d{0,3})(?!\d)/g)) {
    const index = match.index ?? 0;
    const close = text.slice(Math.max(0, index - 120), Math.min(text.length, index + match[0].length + 120));
    if (!/(?:比例|画幅|宽高比)/.test(close)) continue;
    result.add(`${match[1]}:${match[2]}`);
  }
  return [...result];
}

function videoCapabilities(id: string, metadata?: ModelMetadata) {
  if (!metadata) return {};
  const text = `${metadata.tags}\n${metadata.description}`;
  const durations = videoDurations(text, id);
  if (!durations.length) return {};
  const resolutions = videoResolutions(text);
  const ratios = videoRatios(text);
  return {
    durationResolutionMap: [{
      duration: durations,
      resolution: resolutions.length ? resolutions : ["720p"],
      ratio: ratios.length ? ratios : ["16:9"],
    }],
  };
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

// ACT: Token01 等中转提供 Toonflow 格式的媒体模型目录，直接携带生成模式、音频和时长能力；读取失败时退回文本元数据推断。
async function fetchToonflowCatalog(apiUrl: string, apiKey: string, customHeaders?: Record<string, string>, signal?: AbortSignal) {
  const result = new Map<string, ToonflowCatalogModel>();
  try {
    const url = new URL(`${getProviderBaseUrl(apiUrl, "openai-completions")}/media/models`);
    url.searchParams.set("format", "toonflow");
    const headers = new Headers({ Accept: "application/json" });
    if (apiKey) headers.set("Authorization", `Bearer ${apiKey}`);
    for (const [name, value] of Object.entries(customHeaders ?? {})) headers.set(name, value);
    const timeout = AbortSignal.timeout(6000);
    const response = await fetch(url, { headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: "error" });
    if (!response.ok) {
      await response.body?.cancel();
      return result;
    }
    const payload = recordOf(await response.json());
    const data = Array.isArray(payload.data) ? payload.data : [];
    for (const value of data) {
      const parsed = toonflowCatalogModelSchema.safeParse(value);
      if (!parsed.success) continue;
      const model = parsed.data;
      result.set(model.id.toLowerCase(), model);
    }
  } catch {
    // 目录是可选增强；中转不提供该接口时继续使用 /v1/models 与公开定价元数据。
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
  const catalogPromise = protocol === "cli" ? Promise.resolve(new Map<string, ToonflowCatalogModel>()) : fetchToonflowCatalog(apiUrl, apiKey, customHeaders, signal);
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
  const [metadata, catalog] = await Promise.all([metadataPromise, catalogPromise]);
  const resolved = new Map<string, Record<string, unknown>>();
  for (const model of models.values()) {
    const modelMetadata = metadata.get(model.id) ?? metadata.get(model.id.toLowerCase());
    const catalogModel = catalog.get(model.id.toLowerCase());
    const inferred = suggestModelType(model.id, modelMetadata);
    if (inferred === "skip") continue;
    const type = catalogModel?.type ?? inferred;
    const label = (model.label && model.label !== model.id ? model.label : catalogModel?.label?.trim()) || model.id;
    const merged: Record<string, unknown> = {
      ...catalogCapabilities(type, catalogModel?.modelInfo), ...model, label, type,
    };
    if (type === "video" && !merged.durationResolutionMap) {
      Object.assign(merged, videoCapabilities(model.id, modelMetadata));
    }
    resolved.set(model.id.toLowerCase(), merged);
  }
  for (const catalogModel of catalog.values()) {
    if (resolved.has(catalogModel.id.toLowerCase()) || !catalogModel.type) continue;
    const modelMetadata = metadata.get(catalogModel.id) ?? metadata.get(catalogModel.id.toLowerCase());
    if (suggestModelType(catalogModel.id, modelMetadata) === "skip") continue;
    const merged: Record<string, unknown> = {
      ...catalogCapabilities(catalogModel.type, catalogModel.modelInfo), id: catalogModel.id, label: catalogModel.label?.trim() || catalogModel.id, type: catalogModel.type,
    };
    if (catalogModel.type === "video" && !merged.durationResolutionMap) {
      Object.assign(merged, videoCapabilities(catalogModel.id, modelMetadata));
    }
    resolved.set(catalogModel.id.toLowerCase(), merged);
  }
  return [...resolved.values()];
}
