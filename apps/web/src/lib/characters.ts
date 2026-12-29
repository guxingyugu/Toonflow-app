import axios from "axios";
import { computed, ref } from "vue";
import type { AgentMention } from "@toonflow/contracts/agent/types";
import { getMediaMimeType } from "@toonflow/node-shared/mediaTypes";

export type CharacterAsset = { name: string; path: string; mimeType: string };
export type CharacterEntry = {
  id: string;
  name: string;
  category: string;
  tags: string[];
  description: string;
  prompt: string;
  cover?: string;
  introVoice?: string;
  introVoiceText?: string;
  images: CharacterAsset[];
  voices: CharacterAsset[];
};
export type CharacterMention = {
  id: string;
  ownerId: string;
  ownerName: string;
  name: string;
  dataType: "IMAGE" | "AUDIO";
  media: { url: string; mimeType: string };
  avatar?: string;
  description: string;
};
export type CharacterAudioModel = {
  providerId: string;
  providerLabel: string;
  modelId: string;
  label: string;
  voices: { title: string; voice: string }[];
};

const charactersDirectory = "characters";
const imageExtensions: Record<string, string> = {
  avif: "image/avif", bmp: "image/bmp", gif: "image/gif", jpeg: "image/jpeg", jpg: "image/jpeg",
  png: "image/png", webp: "image/webp",
};
const audioExtensions: Record<string, string> = {
  aac: "audio/aac", flac: "audio/flac", m4a: "audio/mp4", mp3: "audio/mpeg",
  ogg: "audio/ogg", opus: "audio/opus", wav: "audio/wav",
};
const maxFiles = { image: 20, audio: 5 } as const;
const maxFileBytes = 50 * 1024 * 1024;

export const characters = ref<CharacterEntry[]>([]);
export const charactersLoading = ref(false);
export const charactersError = ref("");
export const charactersLoaded = ref(false);
export const characterAudioModels = ref<CharacterAudioModel[]>([]);
export const characterAudioModelsLoading = ref(false);
export const characterAudioModelsError = ref("");
export const characterAudioModelsLoaded = ref(false);
let loadRequest: Promise<CharacterEntry[]> | undefined;
let audioModelsRequest: Promise<CharacterAudioModel[]> | undefined;

export function assetUrl(path: string) {
  return `/api/assets/read?path=${encodeURIComponent(path)}`;
}

export function characterAssetLabel(name: string) {
  return name.replace(/-[0-9a-f]{8}(\.[a-z0-9]+)$/i, "$1");
}

export function suggestedCharacterName(source: string) {
  const trimmed = source.trim();
  const base = /\.(png|jpe?g|webp|gif|bmp|avif|apng|svg|ico|mp3|wav|ogg|opus|flac|m4a|aac|pcm)$/i.test(trimmed)
    ? trimmed.replace(/\.[^.]+$/, "") : trimmed;
  const name = base.split(/\s*[-－—_]\s*/)[0]?.trim() || base;
  return (name || "新角色").slice(0, 40);
}

export function characterCover(character: Pick<CharacterEntry, "cover" | "images">) {
  return character.cover || character.images[0]?.path;
}

export function characterCoverAsset(character: Pick<CharacterEntry, "cover" | "images">) {
  const cover = characterCover(character);
  return cover ? character.images.find(asset => asset.path === cover) : undefined;
}

export function characterPromptText(character: Pick<CharacterEntry, "prompt" | "description">) {
  return (character.prompt ?? "").trim() || (character.description ?? "").trim();
}

export function characterDescription(character: Pick<CharacterEntry, "description" | "prompt">) {
  return (character.description ?? "").trim() || (character.prompt ?? "").trim();
}

export function characterIntroText(character: Pick<CharacterEntry, "name" | "description" | "prompt">) {
  const introduction = (character.description ?? "").trim() || (character.prompt ?? "").trim();
  return `我是${(character.name ?? "").trim()}。${introduction}`;
}

export function sortedCharacterVoices(character: Pick<CharacterEntry, "voices" | "introVoice">) {
  return character.introVoice
    ? [...character.voices].sort((left, right) => Number(right.path === character.introVoice) - Number(left.path === character.introVoice))
    : character.voices;
}

export function characterErrorMessage(error: unknown, fallback: string) {
  return axios.isAxiosError<{ message?: string }>(error)
    ? error.response?.data?.message || error.message || fallback
    : error instanceof Error ? error.message || fallback : fallback;
}

export function characterMention(character: CharacterEntry): AgentMention {
  const cover = characterCoverAsset(character);
  return {
    id: crypto.randomUUID(),
    label: character.name,
    source: { kind: "character", characterId: character.id },
    dataType: "CHARACTER",
    value: {
   id: character.id,
   name: character.name,
   category: character.category,
   tags: character.tags ?? [],
   description: character.description,
      prompt: character.prompt,
      promptText: characterPromptText(character),
      introVoiceText: character.introVoiceText,
      ...(cover ? { cover: { url: cover.path, mimeType: cover.mimeType } } : {}),
      images: character.images.map(asset => ({ name: asset.name, path: asset.path, mimeType: asset.mimeType })),
      voices: sortedCharacterVoices(character).map(asset => ({ name: asset.name, path: asset.path, mimeType: asset.mimeType })),
    },
  };
}

export async function loadCharacters(force = false) {
  if (loadRequest) return loadRequest;
  if (charactersLoaded.value && !force) return characters.value;
  charactersLoading.value = true;
  charactersError.value = "";
  loadRequest = axios.get<{ code: number; data?: CharacterEntry[]; message?: string }>("/api/characters/list", {
    headers: { "Cache-Control": "no-cache" },
  }).then(({ data }) => {
    if (data.code !== 200 || !Array.isArray(data.data)) throw new Error(data.message || "角色库读取失败");
    characters.value = data.data;
    charactersLoaded.value = true;
    return characters.value;
  }).catch((error) => {
    charactersError.value = characterErrorMessage(error, "角色库读取失败");
    throw error;
  }).finally(() => {
    charactersLoading.value = false;
    loadRequest = undefined;
  });
  return loadRequest;
}

export async function loadCharacterAudioModels(force = false) {
  if (audioModelsRequest) return audioModelsRequest;
  if (characterAudioModelsLoaded.value && !force) return characterAudioModels.value;
  characterAudioModelsLoading.value = true;
  characterAudioModelsError.value = "";
  audioModelsRequest = axios.get<{ code: number; data?: { providerId: string; providerLabel: string; modelId: string; label: string; type?: string; voices?: { title: string; voice: string }[] }[]; message?: string }>("/api/ai/media/models", {
    headers: { "Cache-Control": "no-cache" },
  }).then(({ data }) => {
    if (data.code !== 200 || !Array.isArray(data.data)) throw new Error(data.message || "读取语音模型失败");
    characterAudioModels.value = data.data.filter(model => model.type === "audio").map(model => ({
      providerId: model.providerId, providerLabel: model.providerLabel, modelId: model.modelId, label: model.label,
      voices: Array.isArray(model.voices) ? model.voices : [],
    }));
    characterAudioModelsLoaded.value = true;
    return characterAudioModels.value;
  }).catch((error) => {
    characterAudioModelsError.value = characterErrorMessage(error, "读取语音模型失败");
    throw error;
  }).finally(() => {
    characterAudioModelsLoading.value = false;
    audioModelsRequest = undefined;
  });
  return audioModelsRequest;
}

export async function saveCharacter(input: { id?: string; name: string; category?: string; tags?: string[]; description?: string; prompt?: string; cover?: string }) {
  const { data } = await axios.post<{ code: number; data?: CharacterEntry; message?: string }>("/api/characters/save", input);
  if (data.code !== 200 || !data.data) throw new Error(data.message || "保存角色失败");
  await loadCharacters(true);
  return data.data;
}

export async function removeCharacter(id: string) {
  await axios.delete("/api/characters/remove", { data: { id } });
  await loadCharacters(true);
}

export async function generateCharacterVoice(id: string, input: { providerId: string; modelId: string; voice?: string }) {
  const { data } = await axios.post<{ code: number; data?: CharacterEntry; message?: string }>("/api/characters/voice", { id, ...input }, { timeout: 300000 });
  if (data.code !== 200 || !data.data) throw new Error(data.message || "合成角色语音失败");
  await loadCharacters(true);
  return data.data;
}

function fileExtension(file: File, kind: "image" | "audio") {
  const map = kind === "image" ? imageExtensions : audioExtensions;
  const raw = file.name.split(".").pop()?.toLowerCase() ?? "";
  const mime = file.type.toLowerCase();
  if (mime && !mime.startsWith(`${kind}/`)) throw new Error(`${file.name || "文件"} 不是有效的${kind === "image" ? "图片" : "音频"}`);
  const extension = map[raw] ? raw : mime ? Object.entries(map).find(([, value]) => value === mime)?.[0] : undefined;
  if (!extension) throw new Error(`${file.name || "文件"} 的格式不支持`);
  return extension;
}

function storedFileName(file: File, extension: string) {
  const original = file.name.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") ?? "asset";
  const base = original.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_").trim().slice(0, 60) || "asset";
  return `${base}-${crypto.randomUUID().slice(0, 8)}.${extension}`;
}

export async function uploadCharacterAssets(character: CharacterEntry, kind: "image" | "audio", files: File[]) {
  if (!files.length) return [];
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(character.id)) throw new Error("角色 ID 无效");
  const existing = kind === "image" ? character.images.length : character.voices.length;
  if (existing + files.length > maxFiles[kind]) throw new Error(`每个角色最多上传 ${maxFiles[kind]} 个${kind === "image" ? "参考图" : "音色样本"}`);
  const uploads = files.map(file => {
    if (!file.size) throw new Error(`${file.name || "文件"} 是空文件`);
    if (file.size > maxFileBytes) throw new Error(`${file.name || "文件"} 超过 50 MB`);
    const extension = fileExtension(file, kind);
    return { file, name: storedFileName(file, extension) };
  });
  const folder = kind === "image" ? "images" : "voices";
  const paths: string[] = [];
  try {
    for (const upload of uploads) {
      const path = `${charactersDirectory}/${character.id}/${folder}/${upload.name}`;
      await axios.put("/api/assets/save", upload.file, {
        params: { path },
        headers: { "Content-Type": "application/octet-stream" },
      });
      paths.push(path);
    }
  } finally {
    await loadCharacters(true).catch(() => {});
  }
  return paths;
}

export async function addCharacterFiles(character: CharacterEntry, kind: "image" | "audio", files: File[]) {
  const paths = await uploadCharacterAssets(character, kind, files);
  if (kind === "image" && paths[0] && !character.cover) {
    await saveCharacter({ id: character.id, name: character.name, cover: paths[0] });
  }
  return paths;
}

export async function addCharacterLibraryAssets(character: CharacterEntry, kind: "image" | "audio", assets: { path: string; name?: string; mimeType?: string }[]) {
  const files: File[] = [];
  for (const asset of assets) {
    const { data, headers } = await axios.get<ArrayBuffer>("/api/assets/read", { params: { path: asset.path }, responseType: "arraybuffer" });
    const name = asset.name || asset.path.split("/").pop() || "asset";
    if (!data.byteLength) throw new Error(`${name} 是空文件`);
    const headerType = String(headers["content-type"] || "").split(";")[0]?.trim() || "";
    const type = asset.mimeType || (headerType && headerType !== "application/octet-stream" ? headerType : getMediaMimeType({ name, type: "" }));
    files.push(new File([data], name, { type }));
  }
  return addCharacterFiles(character, kind, files);
}

export async function removeCharacterAsset(characterId: string, path: string) {
  const prefix = `${charactersDirectory}/${characterId}/`;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(characterId) || !path.startsWith(prefix)) {
    throw new Error("角色素材路径无效");
  }
  await axios.delete("/api/assets/remove", { data: { path } });
  await loadCharacters(true);
}

export const characterMentions = computed<CharacterMention[]>(() => characters.value.flatMap(character => [
  ...character.images.map(asset => ({
    id: asset.path,
    ownerId: character.id,
    ownerName: character.name,
    name: `${character.name} · ${characterAssetLabel(asset.name)}`,
    dataType: "IMAGE" as const,
    media: { url: asset.path, mimeType: asset.mimeType },
    avatar: assetUrl(asset.path),
    description: characterPromptText(character),
  })),
  ...sortedCharacterVoices(character).map(asset => ({
    id: asset.path,
    ownerId: character.id,
    ownerName: character.name,
    name: `${character.name} · ${characterAssetLabel(asset.name)}`,
    dataType: "AUDIO" as const,
    media: { url: asset.path, mimeType: asset.mimeType },
    description: characterPromptText(character),
  })),
]));
