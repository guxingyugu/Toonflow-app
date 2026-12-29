import { createHash } from "node:crypto";
import { z } from "zod";
import type { Provider, ProviderTaskData, ProviderTools } from "@toonflow/providers";
import conf from "@/utils/conf";
import { getProviderBaseUrl, providerSchema } from "@/utils/ai/provider";
import { createMediaProviderRuntime } from "@/utils/media/provider";

// 用户不再维护供应商 TS 文件：连接地址、密钥和模型能力都保存在 customProviders 的结构化配置中。
const storedProviderSchema = providerSchema.and(z.object({
  id: z.string().min(1),
  label: z.string(),
  icon: z.string().optional(),
  version: z.string().optional(),
}));

export type ConfiguredMediaProvider = z.infer<typeof storedProviderSchema>;

function isMediaModel(model: { type?: string }): model is ConfiguredMediaProvider["models"][number] & { type: "image" | "video" | "audio" } {
  return model.type === "image" || model.type === "video" || model.type === "audio";
}

function storedProviders(): ConfiguredMediaProvider[] {
  const raw = conf.get("settings", {}).customProviders;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap(item => {
    const parsed = storedProviderSchema.safeParse(item);
    return parsed.success && parsed.data.id.toLowerCase() !== "toonflow" ? [parsed.data] : [];
  });
}

export function getOpenAiMediaProvider(id: string) {
  return storedProviders().find(provider => provider.id === id && provider.models.some(isMediaModel));
}

export function listOpenAiMediaProviders() {
  return storedProviders().filter(provider => provider.models.some(isMediaModel)).map(provider => ({
    id: provider.id,
    label: provider.label,
    icon: provider.icon,
    models: provider.models.filter(isMediaModel),
    supportsPrice: false,
  }));
}

type OpenAiContext = {
  tool: ProviderTools;
  signal?: AbortSignal;
  saveTaskData?: (data: ProviderTaskData) => Promise<void>;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function unwrap(value: unknown) {
  const payload = record(value);
  const data = record(payload.data);
  const task = record(payload.task);
  return { ...payload, ...(Object.keys(data).length ? data : Object.keys(task).length ? task : {}) };
}

function textField(payload: Record<string, unknown>, names: string[]) {
  for (const name of names) {
    const value = payload[name];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return "";
}

function errorDetail(payload: Record<string, unknown>) {
  const error = payload.error;
  if (typeof error === "string") return error;
  const nested = record(error).message;
  if (typeof nested === "string") return nested;
  return textField(payload, ["message", "fail_reason", "failReason", "detail", "msg"]);
}

function payloadFailure(payload: Record<string, unknown>) {
  const code = payload.code;
  const successCodes = new Set<unknown>([undefined, null, 0, 200, "", "0", "200", "success"]);
  if (!payload.error && payload.success !== false && successCodes.has(code)) return "";
  return errorDetail(payload) || "模型接口返回失败，请检查账户权限或参数";
}

async function responseError(response: Response) {
  const raw = await response.text().catch(() => "");
  let message = raw.slice(0, 2000);
  if (raw) {
    try {
      const data = record(JSON.parse(raw));
      const detail = errorDetail(data);
      if (detail) message = detail;
    } catch {
      // 非 JSON 错误正文沿用截断后的原文。
    }
  }
  return Object.assign(new Error(`模型接口请求失败（HTTP ${response.status}）${message ? `：${message}` : ""}`), { status: response.status });
}

function buildHeaders(provider: ConfiguredMediaProvider, json = false) {
  const result: Record<string, string> = { ...(provider.headers ?? {}) };
  const has = (name: string) => Object.keys(result).some(key => key.toLowerCase() === name);
  if (!has("authorization") && provider.apiKey) result.Authorization = `Bearer ${provider.apiKey}`;
  if (json && !has("content-type")) result["Content-Type"] = "application/json";
  if (!has("accept")) result.Accept = "application/json";
  return result;
}

function baseUrl(provider: ConfiguredMediaProvider) {
  return getProviderBaseUrl(provider.apiUrl, "openai-completions");
}

function modelOf(provider: ConfiguredMediaProvider, id: string) {
  return provider.models.find(model => model.id === id);
}

async function readJson(response: Response) {
  return record(await response.json());
}

function modelMime(format: string | undefined, fallback: string) {
  const value = (format ?? "").trim().toLowerCase();
  if (!value) return fallback;
  if (["jpg", "jpeg"].includes(value)) return "image/jpeg";
  if (value === "png") return "image/png";
  if (value === "webp") return "image/webp";
  return `image/${value}`;
}

function audioMime(format: string | undefined, header: string | null) {
  const fromHeader = header?.split(";")[0].trim().toLowerCase();
  if (fromHeader?.startsWith("audio/")) return fromHeader;
  const value = (format ?? "mp3").trim().toLowerCase();
  const known: Record<string, string> = {
    mp3: "audio/mpeg", wav: "audio/wav", pcm: "audio/pcm", flac: "audio/flac",
    opus: "audio/opus", ogg: "audio/ogg", aac: "audio/aac", m4a: "audio/mp4",
  };
  return known[value] ?? "audio/mpeg";
}

function referenceName(input: MediaInput, fallback: string) {
  const fromName = typeof input.name === "string" ? input.name.split(/[\\/]/).pop() : "";
  if (fromName) return fromName;
  const extension = ((input.mimeType ?? "").split("/")[1] ?? "").replace("jpeg", "jpg").replace(/[^a-z0-9]/gi, "") || "bin";
  return `${fallback}.${extension}`;
}

async function mediaBlob(input: MediaInput, fetcher: ProviderTools["fetch"]) {
  if (input.type === "base64") {
    const data = input.data.replace(/^data:[^;]+;base64,/, "");
    return new Blob([Buffer.from(data, "base64")], { type: input.mimeType || "application/octet-stream" });
  }
  if (input.type === "binary") {
    const bytes = new Uint8Array(input.data.byteLength);
    bytes.set(input.data);
    return new Blob([bytes.buffer], { type: input.mimeType || "application/octet-stream" });
  }
  const response = await fetcher(input.url);
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`读取参考素材失败（HTTP ${response.status}）`);
  }
  return new Blob([await response.arrayBuffer()], { type: input.mimeType || response.headers.get("content-type") || "application/octet-stream" });
}

async function mediaDataUrl(input: MediaInput) {
  if (input.type === "url") return input.url;
  if (input.type === "base64") return input.data.startsWith("data:") ? input.data : `data:${input.mimeType ?? "application/octet-stream"};base64,${input.data}`;
  return `data:${input.mimeType ?? "application/octet-stream"};base64,${Buffer.from(input.data).toString("base64")}`;
}

function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abortError = () => signal?.reason ?? new DOMException("已取消", "AbortError");
    if (signal?.aborted) return reject(abortError());
    const timer = setTimeout(() => { cleanup(); resolve(); }, ms);
    const abort = () => { cleanup(); reject(abortError()); };
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    };
    signal?.addEventListener("abort", abort, { once: true });
  });
}

async function imageAsset(context: OpenAiContext, provider: ConfiguredMediaProvider, base: string, item: Record<string, unknown>, format: string | undefined): Promise<MediaAsset> {
  const mimeType = modelMime(format, "image/png");
  if (typeof item.b64_json === "string" && item.b64_json) return { type: "base64", data: item.b64_json, mimeType, mediaType: "image" };
  if (typeof item.url === "string" && item.url) {
    let target: URL;
    try { target = new URL(item.url, `${base}/`); }
    catch { throw new Error("图片接口返回了无效的地址"); }
    if (!["http:", "https:"].includes(target.protocol)) throw new Error("图片接口返回了无效的地址");
    const response = await context.tool.fetch(target.href, { headers: target.origin === new URL(base).origin ? buildHeaders(provider) : undefined });
    if (!response.ok) {
      await response.body?.cancel();
      return { type: "url", url: target.href, mediaType: "image" };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > 100 * 1024 * 1024) throw new Error("生成图片不能超过 100 MB");
    const type = response.headers.get("content-type")?.split(";")[0].trim();
    return { type: "binary", data: bytes, mimeType: type?.startsWith("image/") ? type : mimeType, mediaType: "image" };
  }
  throw new Error("图片接口返回了无法识别的结果");
}

function ratioOf(value: string | undefined) {
  const match = /^([1-9]\d{0,3}):([1-9]\d{0,3})$/.exec(value ?? "");
  return match ? Number(match[1]) / Number(match[2]) : 16 / 9;
}

function imageSizeOf(request: ImageRequest, model: ConfiguredMediaProvider["models"][number]) {
  const size = request.size?.trim();
  if (!size) return undefined;
  if (/^\d+x\d+$/i.test(size)) return size.toLowerCase();
  const ratio = ratioOf(request.ratio);
  const tier = /^(\d+(?:\.\d+)?)K$/i.exec(size);
  // 未填写尺寸能力时，按所选比例映射 OpenAI 图片接口的常用输出尺寸。
  if (!tier || !model.imageSizes?.length) {
    if (Math.abs(ratio - 1) < 0.2) return "1024x1024";
    return ratio > 1 ? "1536x1024" : "1024x1536";
  }
  const shortSide = Math.round(Number(tier[1]) * 1024);
  const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
  return ratio >= 1 ? `${even(shortSide * ratio)}x${shortSide}` : `${shortSide}x${even(shortSide / ratio)}`;
}

async function generateImage(context: OpenAiContext, provider: ConfiguredMediaProvider, request: ImageRequest): Promise<MediaAsset[]> {
  const base = baseUrl(provider);
  const model = modelOf(provider, request.model);
  if (!model) throw new Error("所选媒体模型不存在，请重新选择");
  const images = request.images ?? [];
  let response: Response;
  if (images.length) {
    const form = new FormData();
    form.set("model", request.model);
    form.set("prompt", request.prompt);
    const size = imageSizeOf(request, model);
    if (request.n != null) form.set("n", String(request.n));
    if (size) form.set("size", size);
    if (request.quality) form.set("quality", request.quality);
    if (request.outputFormat) form.set("output_format", request.outputFormat);
    for (const [index, image] of images.entries()) {
      const blob = await mediaBlob(image, context.tool.fetch);
      const name = referenceName(image, `reference${index + 1}`);
      // ACT: 单图沿用 image 字段兼容 dall-e 兼容服务，多图用 image[] 兼容 OpenAI 图片编辑接口。
      if (images.length === 1) form.append("image", blob, name);
      else form.append("image[]", blob, name);
    }
    response = await context.tool.fetch(`${base}/images/edits`, { method: "POST", headers: buildHeaders(provider), body: form });
  } else {
    const body: Record<string, unknown> = { model: request.model, prompt: request.prompt };
    const size = imageSizeOf(request, model);
    if (request.n != null) body.n = request.n;
    if (size) body.size = size;
    if (request.quality) body.quality = request.quality;
    if (request.outputFormat) body.output_format = request.outputFormat;
    response = await context.tool.fetch(`${base}/images/generations`, {
      method: "POST", headers: buildHeaders(provider, true), body: JSON.stringify(body),
    });
  }
  if (!response.ok) throw await responseError(response);
  const payload = await readJson(response);
  const data = Array.isArray(payload.data) ? payload.data : [];
  if (!data.length) throw new Error("图片接口未返回图片");
  const assets: MediaAsset[] = [];
  for (const item of data) assets.push(await imageAsset(context, provider, base, record(item), request.outputFormat));
  return assets;
}

function audioOutputUrls(raw: Record<string, unknown>, payload: Record<string, unknown>) {
  const urls: string[] = [];
  const seen = new Set<string>();
  const add = (value: unknown, depth = 0) => {
    if (depth > 4 || value == null) return;
    if (typeof value === "string") {
      const url = value.trim();
      if (/^(https?:\/\/|\/)/i.test(url) && !seen.has(url)) {
        seen.add(url);
        urls.push(url);
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) add(item, depth + 1);
      return;
    }
    if (typeof value !== "object") return;
    const item = value as Record<string, unknown>;
    for (const key of ["url", "audio_url", "output_url", "download_url", "result_url"]) add(item[key], depth + 1);
    for (const key of ["clips", "audios", "results", "items"]) add(item[key], depth + 1);
  };
  for (const source of [payload, raw]) {
    for (const key of ["audio_urls", "output_urls", "urls", "clips", "audios", "outputs", "results", "items"]) add(source[key]);
    for (const key of ["url", "audio_url", "output_url", "download_url", "result_url"]) add(source[key]);
    add(source.data);
  }
  return urls;
}

async function downloadRelayAudio(context: OpenAiContext, provider: ConfiguredMediaProvider, base: string, urls: string[]): Promise<MediaAsset[]> {
  if (!urls.length) throw new Error("音频接口未返回可下载的音频地址");
  const assets: MediaAsset[] = [];
  for (const url of urls) {
    let target: URL;
    try { target = new URL(url, `${base}/`); }
    catch { throw new Error("音频接口返回了无效的地址"); }
    if (!["http:", "https:"].includes(target.protocol)) throw new Error("音频接口返回了无效的地址");
    const response = await context.tool.fetch(target.href, {
      headers: target.origin === new URL(base).origin ? buildHeaders(provider) : undefined,
    });
    if (!response.ok) throw await responseError(response);
    const length = Number(response.headers.get("content-length"));
    if (Number.isFinite(length) && length > 100 * 1024 * 1024) throw new Error("生成音频不能超过 100 MB");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.byteLength) throw new Error("音频接口返回了空文件");
    if (bytes.byteLength > 100 * 1024 * 1024) throw new Error("生成音频不能超过 100 MB");
    const extension = /\.([a-z0-9]+)$/i.exec(target.pathname)?.[1];
    const type = response.headers.get("content-type")?.split(";")[0].trim();
    assets.push({ type: "binary", data: bytes, mediaType: "audio", mimeType: audioMime(extension, type ?? null) });
  }
  return assets;
}

async function uploadRelayReference(context: OpenAiContext, provider: ConfiguredMediaProvider, base: string, input: MediaInput, fallback: string) {
  if (input.type === "url") return input.url;
  const form = new FormData();
  form.append("file", await mediaBlob(input, context.tool.fetch), referenceName(input, fallback));
  const response = await context.tool.fetch(`${base}/uploads`, { method: "POST", headers: buildHeaders(provider), body: form });
  if (!response.ok) throw await responseError(response);
  const url = textField(unwrap(await response.json()), ["url", "file_url"]);
  if (!url) throw new Error("中转素材上传接口未返回文件地址");
  return url;
}

async function relayAudioBody(context: OpenAiContext, provider: ConfiguredMediaProvider, base: string, request: AudioRequest) {
  const input = (request.text ?? request.prompt ?? "").trim();
  const other = record(request.other);
  const modelName = request.model.toLowerCase();
  const mode = textField(other, ["audio_mode", "mode"]).toLowerCase();
  const voiceClone = mode === "indextts" || /(^|[^a-z])(index-?tts|voice-?clone)(?=$|[^a-z])/.test(modelName);
  const audios: string[] = [];
  for (const [index, item] of (request.audios ?? []).entries()) {
    audios.push(await uploadRelayReference(context, provider, base, item, `reference-audio-${index + 1}`));
  }
  const images: string[] = [];
  if (!voiceClone) {
    for (const [index, item] of (request.images ?? []).entries()) {
      images.push(await uploadRelayReference(context, provider, base, item, `reference-image-${index + 1}`));
    }
  }
  if (voiceClone) {
    const reference = audios[0]
      || textField(other, ["reference_audio"])
      || (typeof request.voice === "string" && /^https?:\/\//i.test(request.voice) ? request.voice : "");
    if (!reference) throw new Error("该中转的音频模型需要参考音频（音色参考）才能生成，请在音频节点接入参考音频后重试");
    const body: Record<string, unknown> = { model: request.model, text: input, reference_audio: reference };
    const emotionAudio = textField(other, ["emotion_audio"]);
    if (emotionAudio) body.emotion_audio = emotionAudio;
    return body;
  }
  const body: Record<string, unknown> = { model: request.model, prompt: input };
  for (const key of ["mode", "duration", "make_instrumental", "mv"]) {
    if (other[key] !== undefined) body[key] = other[key];
  }
  if (audios.length) body.audios = audios;
  if (images.length) body.images = images;
  return body;
}

async function waitForRelayAudio(context: OpenAiContext, provider: ConfiguredMediaProvider, jobId: string): Promise<MediaAsset[]> {
  const base = baseUrl(provider);
  let completedPolls = 0;
  for (;;) {
    context.signal?.throwIfAborted();
    const response = await context.tool.fetch(`${base}/audios/${encodeURIComponent(jobId)}`, { headers: buildHeaders(provider) });
    if (!response.ok) throw await responseError(response);
    const raw = await readJson(response);
    const payload = unwrap(raw);
    const status = textField(payload, ["status", "state"]).toLowerCase();
    if (["failed", "failure", "error", "cancelled", "canceled", "rejected", "expired"].includes(status)) {
      const detail = errorDetail(payload);
      throw new Error(`音频生成失败${detail ? `：${detail}` : ""}`);
    }
    const urls = audioOutputUrls(raw, payload);
    const completed = ["completed", "complete", "succeeded", "success", "done"].includes(status);
    if (urls.length && (completed || !status) && payload.download_ready !== false) return downloadRelayAudio(context, provider, base, urls);
    if (completed) {
      if (++completedPolls > 10) throw new Error("音频任务已完成，但接口未返回可下载的音频地址");
    } else if (!status) {
      throw new Error("音频接口未返回任务状态");
    }
    await wait(3000, context.signal);
  }
}

async function generateRelayAudio(context: OpenAiContext, provider: ConfiguredMediaProvider, request: AudioRequest): Promise<MediaAsset[]> {
  const base = baseUrl(provider);
  const body = await relayAudioBody(context, provider, base, request);
  const response = await context.tool.fetch(`${base}/audios`, {
    method: "POST", headers: buildHeaders(provider, true), body: JSON.stringify(body),
  });
  if (!response.ok) {
    if (response.status === 404 || response.status === 405) {
      throw Object.assign(new Error("音频接口不可用：该中转未提供标准 /audio/speech，也未提供 /audios 音频生成接口"), { status: response.status });
    }
    throw await responseError(response);
  }
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (contentType.startsWith("audio/")) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.byteLength) throw new Error("音频接口未返回音频");
    if (bytes.byteLength > 100 * 1024 * 1024) throw new Error("生成音频不能超过 100 MB");
    return [{ type: "binary", data: bytes, mediaType: "audio", mimeType: audioMime(undefined, contentType) }];
  }
  const raw = await readJson(response);
  const payload = unwrap(raw);
  const jobId = textField(payload, ["id", "task_id", "taskId"]);
  const urls = audioOutputUrls(raw, payload);
  const status = textField(payload, ["status", "state"]).toLowerCase();
  if (["failed", "failure", "error", "cancelled", "canceled", "rejected", "expired"].includes(status)) {
    const detail = errorDetail(payload);
    throw new Error(`音频生成失败${detail ? `：${detail}` : ""}`);
  }
  const completed = ["completed", "complete", "succeeded", "success", "done"].includes(status);
  if (urls.length && (completed || !status) && payload.download_ready !== false) return downloadRelayAudio(context, provider, base, urls);
  if (!jobId) throw new Error("音频接口未返回任务 ID");
  await context.saveTaskData?.({ jobId, mediaType: "audio" });
  return waitForRelayAudio(context, provider, jobId);
}

async function generateAudio(context: OpenAiContext, provider: ConfiguredMediaProvider, request: AudioRequest): Promise<MediaAsset[]> {
  const model = modelOf(provider, request.model);
  if (!model) throw new Error("所选媒体模型不存在，请重新选择");
  const input = (request.text ?? request.prompt ?? "").trim();
  if (!input) throw new Error("请输入音频文本");
  // ACT: 部分中继的音频模型有内置默认音色，不需要也不接受 OpenAI 的 voice 字段；未指定音色时省略。
  const voice = request.voice?.trim() || model.voices?.map(item => item.voice?.trim()).find(Boolean) || "";
  const requestedFormat = request.format?.trim() || "mp3";
  const format = requestedFormat === "ogg_opus" ? "opus" : requestedFormat;
  const body: Record<string, unknown> = { model: request.model, input, response_format: format };
  if (voice) body.voice = voice;
  if (request.speed != null) body.speed = request.speed;
  const response = await context.tool.fetch(`${baseUrl(provider)}/audio/speech`, {
    method: "POST", headers: buildHeaders(provider, true), body: JSON.stringify(body),
  });
  if (!response.ok) {
    if (response.status !== 404 && response.status !== 405) throw await responseError(response);
    await response.body?.cancel();
    // ACT: iooai 等中继把音频生成放在 /v1/audios；标准路径明确不存在时自动回退，旧供应商配置无需改动。
    return generateRelayAudio(context, provider, request);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.byteLength) throw new Error("音频接口未返回音频");
  if (bytes.byteLength > 100 * 1024 * 1024) throw new Error("生成音频不能超过 100 MB");
  return [{
    type: "binary", data: bytes, mediaType: "audio",
    mimeType: audioMime(format, response.headers.get("content-type")),
  }];
}

function videoSize(request: VideoRequest) {
  const resolution = request.resolution?.trim();
  if (resolution && /^\d+x\d+$/i.test(resolution)) return resolution.toLowerCase();
  const match = /^(\d+)[pP]$/.exec(resolution ?? "");
  if (!match) return undefined;
  const shortSide = Number(match[1]);
  const ratio = ratioOf(request.ratio);
  const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
  return ratio >= 1 ? `${even(shortSide * ratio)}x${shortSide}` : `${shortSide}x${even(shortSide / ratio)}`;
}

async function downloadVideo(context: OpenAiContext, provider: ConfiguredMediaProvider, base: string, jobId: string, payload: Record<string, unknown>): Promise<MediaAsset[]> {
  let response: Response | undefined;
  try {
    response = await context.tool.fetch(`${base}/videos/${encodeURIComponent(jobId)}/content`, { headers: buildHeaders(provider) });
  } catch (error) {
    if (context.signal?.aborted) throw error;
  }
  if (!response?.ok) {
    await response?.body?.cancel();
    const url = textField(payload, ["url", "video_url", "output_url", "download_url"]);
    if (!url) {
      if (response) throw await responseError(response);
      throw new Error("视频文件下载失败");
    }
    let target: URL;
    try { target = new URL(url, `${base}/`); }
    catch { throw new Error("视频接口返回了无效的地址"); }
    if (!["http:", "https:"].includes(target.protocol)) throw new Error("视频接口返回了无效的地址");
    response = await context.tool.fetch(target.href, { headers: target.origin === new URL(base).origin ? buildHeaders(provider) : undefined });
    if (!response.ok) throw await responseError(response);
  }
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > 100 * 1024 * 1024) throw new Error("生成视频不能超过 100 MB");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.byteLength) throw new Error("视频文件为空");
  if (bytes.byteLength > 100 * 1024 * 1024) throw new Error("生成视频不能超过 100 MB");
  const type = response.headers.get("content-type")?.split(";")[0].trim();
  return [{ type: "binary", data: bytes, mediaType: "video", mimeType: type?.startsWith("video/") ? type : "video/mp4" }];
}

async function waitForVideo(context: OpenAiContext, provider: ConfiguredMediaProvider, jobId: string): Promise<MediaAsset[]> {
  const base = baseUrl(provider);
  for (;;) {
    context.signal?.throwIfAborted();
    const response = await context.tool.fetch(`${base}/videos/${encodeURIComponent(jobId)}`, { headers: buildHeaders(provider) });
    if (!response.ok) throw await responseError(response);
    const payload = unwrap(await response.json());
    const status = textField(payload, ["status", "state"]).toLowerCase();
    if (["completed", "complete", "succeeded", "success", "done"].includes(status)) return downloadVideo(context, provider, base, jobId, payload);
    if (["failed", "failure", "error", "cancelled", "canceled", "rejected", "expired"].includes(status)) {
      const detail = errorDetail(payload);
      throw new Error(`视频生成失败${detail ? `：${detail}` : ""}`);
    }
    if (!status && textField(payload, ["url", "video_url", "output_url", "download_url"])) return downloadVideo(context, provider, base, jobId, payload);
    if (!status) throw new Error("视频接口未返回任务状态");
    await wait(3000, context.signal);
  }
}

type VideoStyle = "openai" | "newapi";

async function createVideo(context: OpenAiContext, provider: ConfiguredMediaProvider, base: string, style: VideoStyle,
  request: VideoRequest, reference: MediaInput | undefined, fields: Record<string, string>, size: string | undefined) {
  if (style === "newapi") {
    const form = new FormData();
    form.set("model", request.model);
    form.set("prompt", request.prompt);
    if (request.duration != null) form.set("duration", String(request.duration));
    if (size) {
      const [width, height] = size.split("x");
      if (width && height) {
        form.set("width", width);
        form.set("height", height);
      }
    }
    if (reference) form.set("image", await mediaDataUrl(reference));
    return context.tool.fetch(`${base}/videos`, { method: "POST", headers: buildHeaders(provider), body: form });
  }
  if (reference) {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    const blob = await mediaBlob(reference, context.tool.fetch);
    form.append("input_reference", blob, referenceName(reference, "reference"));
    return context.tool.fetch(`${base}/videos`, { method: "POST", headers: buildHeaders(provider), body: form });
  }
  return context.tool.fetch(`${base}/videos`, {
    method: "POST", headers: buildHeaders(provider, true), body: JSON.stringify(fields),
  });
}

function providerUrl(base: string, path: string) {
  if (/^https?:\/\//i.test(path)) {
    const target = new URL(path);
    if (target.origin !== new URL(base).origin) throw new Error("媒体接口返回了其他站点的地址");
    return target;
  }
  const baseUrl = new URL(base);
  if (!path.startsWith("/")) {
    return new URL(`${baseUrl.pathname.replace(/\/+$/, "")}/${path}`, baseUrl.origin);
  }
  const basePath = baseUrl.pathname.replace(/\/+$/, "");
  if (path.startsWith(`${basePath}/`)) return new URL(path, baseUrl.origin);
  if (basePath.endsWith("/v1") && path.startsWith("/v1/")) {
    return new URL(`${basePath.slice(0, -3)}${path}`, baseUrl.origin);
  }
  return new URL(path, baseUrl.origin);
}

async function videoCatalog(context: OpenAiContext, provider: ConfiguredMediaProvider) {
  try {
    const response = await context.tool.fetch(`${baseUrl(provider)}/media/models`, {
      headers: buildHeaders(provider),
      signal: context.signal ? AbortSignal.any([context.signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    const payload = record(await response.json());
    return Array.isArray(payload.data) ? payload.data : undefined;
  } catch (error) {
    if (context.signal?.aborted) throw error;
    return undefined;
  }
}

function videoCatalogMode(request: VideoRequest, spec: Record<string, unknown>, examples: Record<string, unknown>) {
  const capabilityModes = record(spec.capabilities).modes;
  const modes = Array.isArray(capabilityModes) ? capabilityModes.filter((item): item is string => typeof item === "string") : [];
  const available = (mode: string) => modes.includes(mode) && Object.hasOwn(examples, mode);
  if (request.firstFrame || request.lastFrame) {
    if (request.firstFrame && !request.lastFrame) {
      if (available("single_image")) return "single_image";
      return available("first_last_frame") ? "first_last_frame" : undefined;
    }
    return available("first_last_frame") ? "first_last_frame" : undefined;
  }
  const images = request.images ?? [];
  const videos = request.videos ?? [];
  const audios = request.audios ?? [];
  if (!images.length && !videos.length && !audios.length) return available("text") ? "text" : undefined;
  if (request.mode === "singleImage" && images.length === 1 && !videos.length && !audios.length) {
    if (available("single_image")) return "single_image";
    if (available("multi_reference")) return "multi_reference";
  }
  if (available("multi_reference")) return "multi_reference";
  if (images.length === 1 && !videos.length && !audios.length && available("single_image")) return "single_image";
  return undefined;
}

function catalogAudio(request: VideoRequest, rules: Record<string, unknown>) {
  const raw = Array.isArray(rules.audio_modes_with_video) && request.videos?.length ? rules.audio_modes_with_video : rules.audio_modes;
  const options = Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];
  if (typeof request.generateAudio !== "boolean") return { supported: true, value: undefined };
  if (!options.length) return { supported: !request.generateAudio, value: undefined };
  if (request.generateAudio) {
    if (options.includes("on")) return { supported: true, value: true };
    if (options.includes("default")) return { supported: true, value: undefined };
    return { supported: false, value: undefined };
  }
  if (options.includes("off")) return { supported: true, value: false };
  if (options.includes("default")) return { supported: true, value: undefined };
  return { supported: false, value: undefined };
}

function videoCatalogSupports(request: VideoRequest, spec: Record<string, unknown>, mode: string) {
  const capabilities = record(spec.capabilities);
  const rules = { ...capabilities, ...record(record(capabilities.constraints)[mode]) };
  const durations = Array.isArray(rules.durations_with_video) && request.videos?.length ? rules.durations_with_video : rules.durations;
  if (request.duration != null && Array.isArray(durations) && durations.length
    && !durations.includes(request.duration) && !durations.includes(-1)) return false;
  const resolutions = Array.isArray(rules.resolutions) ? rules.resolutions.filter((item): item is string => typeof item === "string").map(item => item.toLowerCase()) : [];
  if (request.resolution && resolutions.length && !resolutions.includes(request.resolution.toLowerCase())) return false;
  const ratios = Array.isArray(rules.aspect_ratios) ? rules.aspect_ratios.filter((item): item is string => typeof item === "string") : [];
  if (request.ratio && ratios.length && !ratios.includes(request.ratio)) return false;
  const frames = Number(Boolean(request.firstFrame)) + Number(Boolean(request.lastFrame));
  const images = (request.images?.length ?? 0) + frames;
  const videos = request.videos?.length ?? 0;
  const audios = request.audios?.length ?? 0;
  if (audios && rules.audio_requires_image_or_video && !images && !videos) return false;
  if (videos && images > Number(rules.max_images_with_video ?? Number.POSITIVE_INFINITY)) return false;
  for (const [kind, count] of [["images", images], ["videos", videos], ["audios", audios]] as const) {
    const min = rules[`min_${kind}`];
    const max = rules[`max_${kind}`];
    if (typeof min === "number" && count < min) return false;
    if (typeof max === "number" && count > max) return false;
  }
  const references = images + videos + audios;
  if (typeof rules.min_references === "number" && references < rules.min_references) return false;
  if (typeof rules.max_total_references === "number" && references > rules.max_total_references) return false;
  if (!catalogAudio(request, rules).supported) return false;
  return true;
}

function selectVideoCatalog(request: VideoRequest, entry: Record<string, unknown>) {
  const directSpec = record(entry.request_spec);
  const routes = Array.isArray(entry.routes) ? entry.routes.map(record)
    : Object.keys(record(directSpec.examples)).length ? [{ default: true, request_spec: directSpec }] : [];
  if (!routes.length) return undefined;
  const defaultRoute = routes.find(route => route.default === true) ?? (routes.length === 1 ? routes[0] : undefined);
  const groupRoutes = routes
    .filter(route => route !== defaultRoute && route.kind === "group" && typeof route.group === "string" && route.group)
    .map((route, index) => ({ route, index, ratio: Number(route.group_ratio) }))
    .sort((left, right) => {
      const both = Number.isFinite(left.ratio) && Number.isFinite(right.ratio);
      return (both ? left.ratio - right.ratio : 0) || left.index - right.index;
    })
    .map(item => item.route);
  for (const route of [...(defaultRoute ? [defaultRoute] : []), ...groupRoutes]) {
    const spec = record(route.request_spec);
    const syntax = textField(spec, ["placeholder_syntax"]);
    if (syntax && syntax !== "exact-placeholder-v1") continue;
    const examples = record(spec.examples);
    if (!Object.keys(examples).length) continue;
    const mode = videoCatalogMode(request, spec, examples);
    if (!mode || !videoCatalogSupports(request, spec, mode)) continue;
    const group = route !== defaultRoute && typeof route.group === "string" && route.group ? route.group : undefined;
    if (route !== defaultRoute && !group) continue;
    return { spec, examples, mode, group };
  }
  return undefined;
}

function renderCatalogBody(value: unknown, variables: Record<string, unknown>): unknown {
  if (typeof value === "string") {
    const match = /^\{\{([a-z_0-9]+)\}\}$/.exec(value);
    if (!match) return value;
    if (!Object.hasOwn(variables, match[1]!)) throw new Error(`当前线路的请求模板包含不支持的参数：${match[1]}`);
    return variables[match[1]!];
  }
  if (Array.isArray(value)) return value.map(item => renderCatalogBody(item, variables));
  if (!value || typeof value !== "object") return value;
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    const rendered = renderCatalogBody(item, variables);
    if (rendered === undefined || rendered === null || rendered === ""
      || (Array.isArray(rendered) && !rendered.length)
      || (typeof rendered === "object" && !Array.isArray(rendered) && !Object.keys(rendered).length)) continue;
    result[key] = rendered;
  }
  return result;
}

async function catalogReferenceUrl(context: OpenAiContext, provider: ConfiguredMediaProvider, base: string, input: MediaInput, kind: "images" | "videos" | "audios") {
  if (input.type === "url") {
    const target = new URL(input.url);
    if (!["http:", "https:"].includes(target.protocol)) throw new Error("参考素材地址无效");
    return target.href;
  }
  const form = new FormData();
  form.append("file", await mediaBlob(input, context.tool.fetch), referenceName(input, `${kind.slice(0, -1)}-reference`));
  const response = await context.tool.fetch(`${base}/uploads/${kind}`, { method: "POST", headers: buildHeaders(provider), body: form });
  if (!response.ok) throw await responseError(response);
  const payload = unwrap(await response.json());
  const failure = payloadFailure(payload);
  if (failure) throw new Error(`参考素材上传失败：${failure}`);
  const url = textField(payload, ["url"]);
  if (!url) throw new Error("中转素材上传接口未返回地址");
  return url;
}

function sameProviderHost(base: string, target: URL) {
  return new URL(base).hostname.replace(/^www\./i, "") === target.hostname.replace(/^www\./i, "");
}

async function downloadCatalogVideo(context: OpenAiContext, provider: ConfiguredMediaProvider, base: string, payload: Record<string, unknown>, contentPath: string | undefined, jobId: string): Promise<MediaAsset[]> {
  const candidates: URL[] = [];
  const url = textField(payload, ["result_url", "url", "video_url", "output_url", "download_url"]);
  if (url) {
    try {
      const target = new URL(url, `${base}/`);
      if (["http:", "https:"].includes(target.protocol)) candidates.push(target);
    } catch {
      // 配置模板校验失败时继续尝试目录提供的下载地址。
    }
  }
  if (contentPath) {
    const path = contentPath.replaceAll("{task_id}", encodeURIComponent(jobId)).replaceAll("{id}", encodeURIComponent(jobId));
    candidates.push(providerUrl(base, path));
  }
  if (!candidates.length) throw new Error("视频接口未返回可下载地址");
  let lastError: unknown;
  for (const target of candidates) {
    try {
      const response = await context.tool.fetch(target.href, { headers: sameProviderHost(base, target) ? buildHeaders(provider) : undefined });
      if (!response.ok) {
        lastError = await responseError(response);
        continue;
      }
      const length = Number(response.headers.get("content-length"));
      if (Number.isFinite(length) && length > 100 * 1024 * 1024) throw new Error("生成视频不能超过 100 MB");
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!bytes.byteLength) throw new Error("视频文件为空");
      if (bytes.byteLength > 100 * 1024 * 1024) throw new Error("生成视频不能超过 100 MB");
      const type = response.headers.get("content-type")?.split(";")[0].trim();
      return [{ type: "binary", data: bytes, mediaType: "video", mimeType: type?.startsWith("video/") ? type : "video/mp4" }];
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("视频文件下载失败");
}

async function waitForCatalogVideo(context: OpenAiContext, provider: ConfiguredMediaProvider, jobId: string, queryPath: string, contentPath?: string): Promise<MediaAsset[]> {
  const base = baseUrl(provider);
  for (;;) {
    context.signal?.throwIfAborted();
    const path = queryPath.replaceAll("{task_id}", encodeURIComponent(jobId)).replaceAll("{id}", encodeURIComponent(jobId));
    const response = await context.tool.fetch(providerUrl(base, path).href, { headers: buildHeaders(provider) });
    if (!response.ok) throw await responseError(response);
    const payload = unwrap(await response.json());
    const failure = payloadFailure(payload);
    if (failure) throw new Error(`视频生成失败：${failure}`);
    const status = textField(payload, ["status", "state"]).toLowerCase();
    if (["completed", "complete", "succeeded", "success", "done"].includes(status)) {
      return downloadCatalogVideo(context, provider, base, payload, contentPath, jobId);
    }
    if (["failed", "failure", "error", "cancelled", "canceled", "rejected", "expired"].includes(status)) {
      const detail = errorDetail(payload);
      throw new Error(`视频生成失败${detail ? `：${detail}` : ""}`);
    }
    if (!status && textField(payload, ["result_url", "url", "video_url", "output_url", "download_url"])) {
      return downloadCatalogVideo(context, provider, base, payload, contentPath, jobId);
    }
    if (!status) throw new Error("视频接口未返回任务状态");
    await wait(5000, context.signal);
  }
}

async function generateCatalogVideo(context: OpenAiContext, provider: ConfiguredMediaProvider, request: VideoRequest): Promise<MediaAsset[] | undefined> {
  const catalog = await videoCatalog(context, provider);
  if (!catalog) return undefined;
  const entry = catalog.map(record).find(item => String(item.id ?? "").toLowerCase() === request.model.toLowerCase()
    && (item.type === undefined || String(item.type).toLowerCase() === "video"));
  if (!entry) return undefined;
  const selected = selectVideoCatalog(request, entry);
  if (!selected) {
    throw new Error("当前 API Key 的可用线路不支持本次视频生成模式或参数，请检查令牌分组后再试");
  }
  const { spec, examples, mode, group } = selected;
  const example = record(examples[mode]);
  if (textField(example, ["method"]).toUpperCase() !== "POST" || !textField(example, ["content_type"]).toLowerCase().startsWith("application/json") || !example.body) {
    throw new Error("当前线路的视频请求模板暂不支持，请更换线路或模型");
  }
  const base = baseUrl(provider);
  const capabilities = record(spec.capabilities);
  const rules = { ...capabilities, ...record(record(capabilities.constraints)[mode]) };
  const audio = catalogAudio(request, rules);
  const prompt = rules.aspect_ratio_in_prompt && request.ratio ? `${request.prompt}\n画面比例 ${request.ratio}` : request.prompt;
  const variables: Record<string, unknown> = {
    model: request.model, prompt, duration: request.duration, resolution: request.resolution,
    aspect_ratio: request.ratio, ratio: request.ratio, generate_audio: audio.value,
    image_url: undefined, image_urls: undefined, video_url: undefined, video_urls: undefined,
    audio_url: undefined, audio_urls: undefined, first_frame_url: undefined, last_frame_url: undefined,
  };
  const images = request.images ?? [];
  const videos = request.videos ?? [];
  const audios = request.audios ?? [];
  const template = JSON.stringify(example.body);
  const requirePlaceholder = (present: boolean, pattern: RegExp, name: string) => {
    if (present && !pattern.test(template)) throw new Error(`当前线路的请求模板缺少${name}字段`);
  };
  if (mode === "single_image") {
    requirePlaceholder(true, /\{\{image_urls?\}\}|\{\{first_frame_url\}\}/, "参考图片");
  } else if (mode === "first_last_frame") {
    requirePlaceholder(Boolean(request.firstFrame), /\{\{first_frame_url\}\}/, "首帧");
    requirePlaceholder(Boolean(request.lastFrame), /\{\{last_frame_url\}\}/, "尾帧");
  } else if (mode === "multi_reference") {
    requirePlaceholder(Boolean(images.length), /\{\{image_urls?\}\}/, "参考图片");
    requirePlaceholder(Boolean(videos.length), /\{\{video_urls?\}\}/, "参考视频");
    requirePlaceholder(Boolean(audios.length), /\{\{audio_urls?\}\}/, "参考音频");
  }
  // ACT: 先在不含素材地址时渲染一次，提前发现不支持的占位符或模板模型错误，避免上传后才失败。
  if (record(renderCatalogBody(example.body, variables)).model !== request.model) {
    throw new Error("当前线路的请求模板与所选视频模型不一致");
  }
  if (mode === "single_image") {
    const image = request.firstFrame ?? images[0];
    if (!image) throw new Error("当前视频生成模式缺少参考图片");
    const url = await catalogReferenceUrl(context, provider, base, image, "images");
    Object.assign(variables, { image_url: url, image_urls: [url], first_frame_url: url });
  } else if (mode === "first_last_frame") {
    if (!request.firstFrame && !request.lastFrame) throw new Error("当前视频生成模式缺少首帧或尾帧");
    Object.assign(variables, {
      first_frame_url: request.firstFrame ? await catalogReferenceUrl(context, provider, base, request.firstFrame, "images") : undefined,
      last_frame_url: request.lastFrame ? await catalogReferenceUrl(context, provider, base, request.lastFrame, "images") : undefined,
    });
  } else if (mode === "multi_reference") {
    const imageUrls: string[] = [];
    const videoUrls: string[] = [];
    const audioUrls: string[] = [];
    for (const image of images) imageUrls.push(await catalogReferenceUrl(context, provider, base, image, "images"));
    for (const video of videos) videoUrls.push(await catalogReferenceUrl(context, provider, base, video, "videos"));
    for (const audio of audios) audioUrls.push(await catalogReferenceUrl(context, provider, base, audio, "audios"));
    Object.assign(variables, {
      image_url: imageUrls[0], image_urls: imageUrls, video_url: videoUrls[0], video_urls: videoUrls,
      audio_url: audioUrls[0], audio_urls: audioUrls, first_frame_url: request.firstFrame ? await catalogReferenceUrl(context, provider, base, request.firstFrame, "images") : undefined,
      last_frame_url: request.lastFrame ? await catalogReferenceUrl(context, provider, base, request.lastFrame, "images") : undefined,
    });
  }
  const target = providerUrl(base, textField(example, ["path"]));
  if (group) target.searchParams.set("group", group);
  const response = await context.tool.fetch(target.href, {
    method: "POST", headers: buildHeaders(provider, true), body: JSON.stringify(record(renderCatalogBody(example.body, variables))),
  });
  if (!response.ok) throw await responseError(response);
  const payload = unwrap(await response.json());
  const failure = payloadFailure(payload);
  if (failure) throw new Error(`视频生成失败：${failure}`);
  const jobId = textField(payload, ["id", "task_id", "taskId"]);
  const query = record(spec.query);
  const queryPath = textField(query, ["path"]);
  const contentPath = textField(query, ["content_path"]);
  const status = textField(payload, ["status", "state"]).toLowerCase();
  if (["failed", "failure", "error", "cancelled", "canceled", "rejected", "expired"].includes(status)) {
    const detail = errorDetail(payload);
    throw new Error(`视频生成失败${detail ? `：${detail}` : ""}`);
  }
  if (["completed", "complete", "succeeded", "success", "done"].includes(status) || (!jobId && textField(payload, ["result_url", "url", "video_url", "output_url", "download_url"]))) {
    return downloadCatalogVideo(context, provider, base, payload, contentPath, jobId);
  }
  if (!jobId) throw new Error("视频接口未返回任务 ID");
  if (!queryPath) throw new Error("该视频线路未提供任务查询地址");
  await context.saveTaskData?.({
    jobId, mediaType: "videoCatalog", catalogQueryPath: queryPath,
    ...(contentPath ? { catalogContentPath: contentPath } : {}),
  });
  return waitForCatalogVideo(context, provider, jobId, queryPath, contentPath);
}

async function generateVideo(context: OpenAiContext, provider: ConfiguredMediaProvider, request: VideoRequest): Promise<MediaAsset[]> {
  const model = modelOf(provider, request.model);
  if (!model) throw new Error("所选媒体模型不存在，请重新选择");
  // ACT: 支持 /v1/media/models 的中转可提供完整生成模式和请求模板；优先按模板提交多参考视频，其他供应商仍走原有接口。
  const catalogVideo = await generateCatalogVideo(context, provider, request);
  if (catalogVideo) return catalogVideo;
  const images = request.images ?? [];
  if (request.lastFrame || request.videos?.length || request.audios?.length || images.length > 1 || (request.firstFrame && images.length)) {
    throw new Error("当前 OpenAI 兼容视频接口只支持文生视频或单张参考图");
  }
  const reference = request.firstFrame ?? images[0];
  const fields: Record<string, string> = { model: request.model, prompt: request.prompt };
  if (request.duration != null) fields.seconds = String(request.duration);
  const size = videoSize(request);
  if (size) fields.size = size;
  const base = baseUrl(provider);
  const hostname = new URL(base).hostname.toLowerCase();
  const explicit = provider.videoApi;
  const preferred: VideoStyle = explicit ?? (hostname === "api.openai.com" || hostname.endsWith(".openai.com") ? "openai" : "newapi");
  let response = await createVideo(context, provider, base, preferred, request, reference, fields, size);
  if (!response.ok && !explicit && [400, 404, 405, 422].includes(response.status)) {
    // 自动模式下被明确拒绝（4xx）时换另一种视频接口风格重试；已受理的任务不会重试。
    await response.body?.cancel();
    response = await createVideo(context, provider, base, preferred === "openai" ? "newapi" : "openai", request, reference, fields, size);
  }
  if (!response.ok) throw await responseError(response);
  const payload = unwrap(await response.json());
  const jobId = textField(payload, ["id", "task_id", "taskId"]);
  if (!jobId) throw new Error("视频接口未返回任务 ID");
  await context.saveTaskData?.({ jobId });
  const status = textField(payload, ["status", "state"]).toLowerCase();
  if (["completed", "complete", "succeeded", "success", "done"].includes(status)) return downloadVideo(context, provider, base, jobId, payload);
  if (["failed", "failure", "error", "cancelled", "canceled", "rejected", "expired"].includes(status)) {
    const detail = errorDetail(payload);
    throw new Error(`视频生成失败${detail ? `：${detail}` : ""}`);
  }
  return waitForVideo(context, provider, jobId);
}

export function createOpenAiMediaProvider(provider: ConfiguredMediaProvider, options: { signal?: AbortSignal; saveTaskData?: (data: ProviderTaskData) => Promise<void> } = {}) {
  const mediaModels = provider.models.filter(isMediaModel);
  const definition: Provider = {
    id: provider.id,
    label: provider.label,
    icon: provider.icon,
    rules: [],
    models: mediaModels as Provider["models"],
    generateImage: async function(this: OpenAiContext, request: ImageRequest) { return generateImage(this, provider, request); },
    generateVideo: async function(this: OpenAiContext, request: VideoRequest) { return generateVideo(this, provider, request); },
    generateAudio: async function(this: OpenAiContext, request: AudioRequest) { return generateAudio(this, provider, request); },
    resumeTask: async function(this: OpenAiContext, data: ProviderTaskData) {
      const jobId = typeof data.jobId === "string" ? data.jobId : "";
      if (!jobId) throw new Error("生成任务缺少任务 ID");
      if (data.mediaType === "audio") return waitForRelayAudio(this, provider, jobId);
      if (data.mediaType === "videoCatalog" && typeof data.catalogQueryPath === "string") {
        return waitForCatalogVideo(this, provider, jobId, data.catalogQueryPath, typeof data.catalogContentPath === "string" ? data.catalogContentPath : undefined);
      }
      return waitForVideo(this, provider, jobId);
    },
  };
  return createMediaProviderRuntime(definition, {
    config: { ...provider },
    signal: options.signal,
    saveTaskData: options.saveTaskData,
    sourceRevision: createHash("sha256").update(JSON.stringify(provider)).digest("hex"),
    terminal: async () => {
      throw Object.assign(new Error("OpenAI 兼容供应商不支持本机命令"), { status: 403 });
    },
  });
}
