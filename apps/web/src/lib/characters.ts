import axios from "axios";
import { computed, ref } from "vue";

export type CharacterAsset = { name: string; path: string; mimeType: string };
export type CharacterEntry = { id: string; name: string; description: string; images: CharacterAsset[]; voices: CharacterAsset[] };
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
export const characterFileAccept = "image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,audio/mpeg,audio/wav,audio/mp4,audio/ogg,audio/opus,audio/aac,audio/flac";

export const characters = ref<CharacterEntry[]>([]);
export const charactersLoading = ref(false);
export const charactersError = ref("");
export const charactersLoaded = ref(false);
let loadRequest: Promise<CharacterEntry[]> | undefined;

export function assetUrl(path: string) {
  return `/api/assets/read?path=${encodeURIComponent(path)}`;
}

export function characterAssetLabel(name: string) {
  return name.replace(/-[0-9a-f]{8}(\.[a-z0-9]+)$/i, "$1");
}

export function characterErrorMessage(error: unknown, fallback: string) {
  return axios.isAxiosError<{ message?: string }>(error)
    ? error.response?.data?.message || error.message || fallback
    : error instanceof Error ? error.message || fallback : fallback;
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

export async function saveCharacter(input: { id?: string; name: string; description?: string }) {
  const { data } = await axios.post<{ code: number; data?: CharacterEntry; message?: string }>("/api/characters/save", input);
  if (data.code !== 200 || !data.data) throw new Error(data.message || "保存角色失败");
  await loadCharacters(true);
  return data.data;
}

export async function removeCharacter(id: string) {
  await axios.delete("/api/characters/remove", { data: { id } });
  await loadCharacters(true);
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
  if (!files.length) return;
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
  try {
    for (const upload of uploads) {
      await axios.put("/api/assets/save", upload.file, {
        params: { path: `${charactersDirectory}/${character.id}/${folder}/${upload.name}` },
        headers: { "Content-Type": "application/octet-stream" },
      });
    }
  } finally {
    await loadCharacters(true).catch(() => {});
  }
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
    description: character.description,
  })),
  ...character.voices.map(asset => ({
    id: asset.path,
    ownerId: character.id,
    ownerName: character.name,
    name: `${character.name} · ${characterAssetLabel(asset.name)}`,
    dataType: "AUDIO" as const,
    media: { url: asset.path, mimeType: asset.mimeType },
    description: character.description,
  })),
]));
