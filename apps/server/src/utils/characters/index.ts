import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, unlink, writeAtomic } from "@toonflow/file";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { z } from "zod";
import { charactersDirectory, getAssetsDirectory } from "@/utils/assets";
import { generateMedia, listMediaModels } from "@/utils/media/generation";
import { isEnabled } from "@/utils/multiTenant/mode";

const metadataFile = "character.json";
const characterIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const imageMimeTypes: Record<string, string> = {
  avif: "image/avif", bmp: "image/bmp", gif: "image/gif", jpeg: "image/jpeg", jpg: "image/jpeg",
  png: "image/png", webp: "image/webp",
};
const audioMimeTypes: Record<string, string> = {
  aac: "audio/aac", flac: "audio/flac", m4a: "audio/mp4", mp3: "audio/mpeg",
  ogg: "audio/ogg", opus: "audio/opus", wav: "audio/wav",
};
const audioExtensions: Record<string, string> = {
  "audio/aac": "aac", "audio/flac": "flac", "audio/mp4": "m4a", "audio/mpeg": "mp3",
  "audio/ogg": "ogg", "audio/opus": "opus", "audio/wav": "wav",
};
const metadataSchema = z.object({
  version: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  name: z.string().trim().min(1).max(40),
  category: z.string().max(30).optional(),
  tags: z.array(z.string().max(20)).max(12).optional(),
  description: z.string().max(2000).optional(),
  prompt: z.string().max(4000).optional(),
  cover: z.string().max(4096).optional(),
  introVoice: z.string().max(4096).optional(),
  introVoiceText: z.string().max(6000).optional(),
});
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
export type CharacterInput = { id?: string; name: string; category?: string; tags?: string[]; description?: string; prompt?: string; cover?: string };
type CharacterMetadata = { name: string; category: string; tags: string[]; description: string; prompt: string; cover?: string; introVoice?: string; introVoiceText?: string };

function invalid(message: string, status = 400) {
  return Object.assign(new Error(message), { status });
}

export function characterIntroText(character: Pick<CharacterMetadata, "name" | "description" | "prompt">) {
  const name = character.name.trim();
  const introduction = character.description.trim() || character.prompt.trim();
  return introduction ? `我是${name}。${introduction}` : `我是${name}。`;
}

function normalizeId(id: string) {
  if (!characterIdPattern.test(id)) throw invalid("角色 ID 无效");
  return id;
}

function normalizeName(value: string) {
  const name = value.trim();
  if (!name) throw invalid("请填写角色名称");
  if (name.length > 40) throw invalid("角色名称不能超过 40 个字符");
  if (name === "." || name === ".." || /[\\/\u0000-\u001f\u007f]/.test(name)) throw invalid("角色名称不能包含斜杠或控制字符");
  return name;
}

function normalizeCategory(value: string) {
  const category = value.trim();
  if (category.length > 30) throw invalid("角色分类不能超过 30 个字符");
  if (/[\u0000-\u001f\u007f]/.test(category)) throw invalid("角色分类不能包含控制字符");
  return category;
}

function normalizeTags(values: string[]) {
  const tags = [...new Set(values.map(value => value.trim()).filter(Boolean))];
  if (tags.length > 12) throw invalid("角色标签最多 12 个");
  if (tags.some(tag => tag.length > 20)) throw invalid("单个角色标签不能超过 20 个字符");
  if (tags.some(tag => /[\u0000-\u001f\u007f]/.test(tag))) throw invalid("角色标签不能包含控制字符");
  return tags;
}

function normalizeDescription(value: string) {
  const description = value.trim();
  if (description.length > 2000) throw invalid("角色介绍不能超过 2000 个字符");
  return description;
}

function normalizePrompt(value: string) {
  const prompt = value.trim();
  if (prompt.length > 4000) throw invalid("角色提示词不能超过 4000 个字符");
  return prompt;
}

function normalizeCover(value: string, id: string) {
  const cover = value.trim();
  if (!cover) return undefined;
  if (!cover.startsWith(`${charactersDirectory}/${id}/images/`)) throw invalid("主图必须是该角色的参考图");
  return cover;
}

async function characterRoot() {
  const root = join(await getAssetsDirectory(), charactersDirectory);
  await mkdir(root, { recursive: true });
  return root;
}

async function readMetadata(root: string, id: string): Promise<CharacterMetadata | undefined> {
  try {
    const parsed = metadataSchema.safeParse(JSON.parse((await readFile(join(root, id, metadataFile))).toString("utf8")));
    if (!parsed.success) return undefined;
    return {
      name: parsed.data.name,
      category: (parsed.data.category ?? "").trim(),
      tags: [...new Set((parsed.data.tags ?? []).map(tag => tag.trim()).filter(Boolean))],
      description: (parsed.data.description ?? "").trim(),
      prompt: (parsed.data.prompt ?? "").trim(),
      ...(parsed.data.cover ? { cover: parsed.data.cover } : {}),
      ...(parsed.data.introVoice ? { introVoice: parsed.data.introVoice } : {}),
      ...(parsed.data.introVoiceText ? { introVoiceText: parsed.data.introVoiceText } : {}),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return undefined;
    throw error;
  }
}

function writeMetadata(root: string, id: string, metadata: CharacterMetadata) {
  const payload = {
    version: 3, name: metadata.name, category: metadata.category, tags: metadata.tags, description: metadata.description, prompt: metadata.prompt,
    ...(metadata.cover ? { cover: metadata.cover } : {}),
    ...(metadata.introVoice ? { introVoice: metadata.introVoice } : {}),
    ...(metadata.introVoiceText ? { introVoiceText: metadata.introVoiceText } : {}),
  };
  return writeAtomic(join(root, id, metadataFile), JSON.stringify(payload, null, 2));
}

async function listFiles(root: string, id: string, folder: "images" | "voices", mimeTypes: Record<string, string>) {
  const directory = join(root, id, folder);
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") return [];
    throw error;
  }
  return entries.filter(entry => entry.isFile()).flatMap((entry): CharacterAsset[] => {
    const ext = entry.name.split(".").pop()?.toLowerCase() ?? "";
    const mimeType = mimeTypes[ext];
    return mimeType ? [{ name: entry.name, path: `${charactersDirectory}/${id}/${folder}/${entry.name}`, mimeType }] : [];
  }).sort((left, right) => left.name.localeCompare(right.name, "zh-CN", { numeric: true }));
}

async function listEntries(root: string) {
  await mkdir(root, { recursive: true });
  const entries = await readdir(root, { withFileTypes: true });
  const characters: CharacterEntry[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !characterIdPattern.test(entry.name)) continue;
    const meta = await readMetadata(root, entry.name);
    if (!meta) continue;
    const [images, voices] = await Promise.all([
      listFiles(root, entry.name, "images", imageMimeTypes),
      listFiles(root, entry.name, "voices", audioMimeTypes),
    ]);
    const cover = meta.cover && images.some(asset => asset.path === meta.cover) ? meta.cover : images[0]?.path;
    const introVoice = meta.introVoice && voices.some(asset => asset.path === meta.introVoice) ? meta.introVoice : undefined;
    characters.push({
      id: entry.name, name: meta.name, category: meta.category, tags: meta.tags, description: meta.description, prompt: meta.prompt,
      ...(cover ? { cover } : {}),
      ...(introVoice ? { introVoice, ...(meta.introVoiceText ? { introVoiceText: meta.introVoiceText } : {}) } : {}),
      images, voices,
    });
  }
  return characters.sort((left, right) => left.name.localeCompare(right.name, "zh-CN", { numeric: true }));
}

export async function listCharacters() {
  return listEntries(await characterRoot());
}

export async function saveCharacter(input: CharacterInput) {
  const name = normalizeName(input.name);
  const root = await characterRoot();
  const characters = await listEntries(root);
  if (characters.some(item => item.id !== input.id && item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    throw invalid("已有同名角色，请使用其他名称", 409);
  }
  if (input.id) {
    const id = normalizeId(input.id);
    const current = await readMetadata(root, id);
    if (!current) throw invalid("角色不存在或已被删除", 404);
    const metadata: CharacterMetadata = {
      name,
      category: input.category === undefined ? current.category : normalizeCategory(input.category),
      tags: input.tags === undefined ? current.tags : normalizeTags(input.tags),
      description: input.description === undefined ? current.description : normalizeDescription(input.description),
      prompt: input.prompt === undefined ? current.prompt : normalizePrompt(input.prompt),
      cover: input.cover === undefined ? current.cover : normalizeCover(input.cover, id),
      introVoice: current.introVoice,
      introVoiceText: current.introVoiceText,
    };
    await writeMetadata(root, id, metadata);
    const saved = (await listEntries(root)).find(item => item.id === id);
    if (!saved) throw invalid("角色不存在或已被删除", 404);
    return saved;
  }
  const id = randomUUID();
  const directory = join(root, id);
  const metadata = {
    name, category: normalizeCategory(input.category ?? ""), tags: normalizeTags(input.tags ?? []), description: normalizeDescription(input.description ?? ""), prompt: normalizePrompt(input.prompt ?? ""),
  };
  await mkdir(join(directory, "images"), { recursive: true });
  await mkdir(join(directory, "voices"), { recursive: true });
  await writeMetadata(root, id, metadata);
  return { id, ...metadata, images: [], voices: [] } satisfies CharacterEntry;
}

export async function generateCharacterVoice(input: { id: string; providerId: string; modelId: string; voice?: string }, signal?: AbortSignal) {
  if (isEnabled()) throw invalid("当前模式不支持合成角色语音");
  const id = normalizeId(input.id);
  const root = await characterRoot();
  const metadata = await readMetadata(root, id);
  if (!metadata) throw invalid("角色不存在或已被删除", 404);
  const introText = characterIntroText(metadata);
  if (!metadata.description && !metadata.prompt) throw invalid("请先填写角色介绍或角色提示词");
  const models = await listMediaModels();
  if (!models.some(model => model.providerId === input.providerId && model.modelId === input.modelId && model.type === "audio")) {
    throw invalid("所选语音模型不存在、不可用或已被停用");
  }
  const temp = await mkdtemp(join(tmpdir(), "toonflow-character-voice-"));
  try {
    const files = await generateMedia(temp, "audio", {
      providerId: input.providerId, modelId: input.modelId, prompt: introText,
      ...(input.voice?.trim() ? { voice: input.voice.trim() } : {}),
      outputDirectory: "assets/generated",
    }, signal);
    const file = files.find(item => item.mediaType === "audio");
    if (!file) throw invalid("语音模型未返回音频结果");
    const bytes = await readFile(join(temp, file.path), { signal });
    if (!bytes.byteLength || bytes.byteLength > 100 * 1024 * 1024) throw invalid("生成的语音为空或超过 100 MB");
    const extension = audioExtensions[(file.mimeType ?? "").split(";")[0]!.trim().toLowerCase()];
    if (!extension) throw invalid("语音模型返回了不支持的音频格式");
    const fileName = `自我介绍-${randomUUID().slice(0, 8)}.${extension}`;
    const introVoice = `${charactersDirectory}/${id}/voices/${fileName}`;
    await mkdir(join(root, id, "voices"), { recursive: true });
    await writeAtomic(join(root, id, "voices", fileName), bytes, { exclusive: true });
    await writeMetadata(root, id, { ...metadata, introVoice, introVoiceText: introText });
    const previous = metadata.introVoice;
    if (previous && previous !== introVoice && previous.startsWith(`${charactersDirectory}/${id}/voices/`)) {
      await unlink(join(root, id, "voices", basename(previous))).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("旧角色语音清理失败", error);
      });
    }
    const saved = (await listEntries(root)).find(item => item.id === id);
    if (!saved) throw invalid("角色不存在或已被删除", 404);
    return saved;
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(error => console.warn("角色语音临时目录清理失败", error));
  }
}

export async function removeCharacter(id: string) {
  const target = normalizeId(id);
  const root = await characterRoot();
  if (!await readMetadata(root, target)) throw invalid("角色不存在或已被删除", 404);
  await rm(join(root, target), { recursive: true });
}
