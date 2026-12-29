import type { CustomProviderModel } from "@/stores/settings";

export type AutoModelType = "text" | "image" | "video" | "audio";
export type AutoModelSuggestion = AutoModelType | "skip";
export const videoCapabilitiesRevision = 2;

// 与后端 /api/providers/models 的模型分类保持一致：后端未返回类型时按模型 ID 兜底。
export function inferModelType(id: string): AutoModelSuggestion {
  const value = id.toLowerCase().split("/").pop()?.replaceAll("_", "-") ?? "";
  if (/embedding|embed-|(-|^)embed($|-)|rerank|moderation|whisper|transcri|speech-to-text|(^|-)(asr|realtime|voice-clone)($|-)/.test(value)) return "skip";
  if (/audio-preview|audio-chat/.test(value)) return "text";
  if (/(^|-)(sora|veo|kling|hailuo|seedance|runway|pika|luma|vidu|cogvideo|mochi|pixverse)(-|$)|hunyuan-video|wan2|wanx-video|(^|-)video($|-)|(^|-)(t2v|i2v)($|-)|text-to-video/.test(value)) return "video";
  if (/dall-?e|gpt-image|(^|-)image($|-)|imagen|flux|sdxl|stable-diffusion|midjourney|seedream|seededit|kolors|recraft|ideogram|kandinsky|cogview|hunyuan-image|nano-banana|qwen-image|(^|-)t2i($|-)|(^|-)i2i($|-)|text-to-image/.test(value)) return "image";
  if (/tts|speech|voice|music|suno|udio|lyria|seed-audio|(^|-)audio($|-)|audio-gen|cosyvoice|fish-speech|minimax-speech|qwen-audio|sound/.test(value)) return "audio";
  return "text";
}

export function applyAutoCapabilities(model: CustomProviderModel) {
  if (model.type === "image") {
    if (!model.mode?.length) model.mode = ["text"];
    if (!model.imageRatios?.length) model.imageRatios = ["1:1", "16:9", "9:16"];
  }
  if (model.type === "video") {
    if (!model.mode?.length) model.mode = ["text"];
    if (!model.durationResolutionMap?.length) model.durationResolutionMap = [{ duration: [4], resolution: ["720p"], ratio: ["16:9"] }];
  }
  if (model.type === "audio" && !model.voices?.length) {
    const openAiTts = /(^|[-/])(tts-1|tts-1-hd|gpt-4o-mini-tts|gpt-4o-tts)([-/]|$)/i.test(model.id);
    model.voices = openAiTts ? [{ title: "alloy", voice: "alloy" }] : [{ title: "默认音色", voice: "" }];
  }
}

export function isAutoVideoCapabilityFallback(model: CustomProviderModel) {
  if (model.type !== "video" || model.durationResolutionMap?.length !== 1) return false;
  const row = model.durationResolutionMap[0]!;
  return row.duration.length === 1 && row.duration[0] === 4
    && row.resolution.length === 1 && row.resolution[0] === "720p"
    && (!row.ratio?.length || (row.ratio.length === 1 && row.ratio[0] === "16:9"));
}

export function isAutoVideoModeFallback(model: CustomProviderModel) {
  if (model.type !== "video") return false;
  return !model.mode?.length || (model.mode.length === 1 && model.mode[0] === "text");
}

export function suggestProviderIdentity(apiUrl: string, existingIds: string[]) {
  let hostname = "";
  try {
    hostname = new URL(apiUrl).hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    hostname = "";
  }
  const local = !hostname || hostname === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":");
  const cleaned = hostname.replace(/^(api|www|gateway)\./, "");
  const base = local ? "local" : (cleaned.split(".")[0] ?? "").replace(/[^a-z0-9]/g, "");
  let slug = base || "provider";
  if (!/^[a-z]/.test(slug)) slug = `p${slug}`;
  slug = slug.slice(0, 80);
  const taken = new Set(existingIds.map(id => id.toLowerCase()));
  taken.add("toonflow");
  let id = slug;
  for (let index = 2; taken.has(id.toLowerCase()); index++) id = `${slug}${index}`;
  const label = local ? (hostname ? `本地模型（${hostname}）` : "本地模型") : cleaned || id;
  return { id, label };
}
