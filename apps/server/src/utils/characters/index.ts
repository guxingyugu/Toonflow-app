import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeAtomic } from "@toonflow/file";
import { join } from "node:path";
import { z } from "zod";
import { charactersDirectory, getAssetsDirectory } from "@/utils/assets";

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
const metadataSchema = z.object({
  version: z.literal(1).optional(),
  name: z.string().trim().min(1).max(40),
  description: z.string().max(2000).optional(),
});
export type CharacterAsset = { name: string; path: string; mimeType: string };
export type CharacterEntry = { id: string; name: string; description: string; images: CharacterAsset[]; voices: CharacterAsset[] };
export type CharacterInput = { id?: string; name: string; description?: string };

function invalid(message: string, status = 400) {
  return Object.assign(new Error(message), { status });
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

function normalizeDescription(value: string | undefined) {
  const description = (value ?? "").trim();
  if (description.length > 2000) throw invalid("角色设定不能超过 2000 个字符");
  return description;
}

async function characterRoot() {
  const root = join(await getAssetsDirectory(), charactersDirectory);
  await mkdir(root, { recursive: true });
  return root;
}

async function readMetadata(root: string, id: string) {
  try {
    const parsed = metadataSchema.safeParse(JSON.parse((await readFile(join(root, id, metadataFile))).toString("utf8")));
    return parsed.success ? { name: parsed.data.name, description: (parsed.data.description ?? "").trim() } : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return undefined;
    throw error;
  }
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
    characters.push({ id: entry.name, ...meta, images, voices });
  }
  return characters.sort((left, right) => left.name.localeCompare(right.name, "zh-CN", { numeric: true }));
}

export async function listCharacters() {
  return listEntries(await characterRoot());
}

export async function saveCharacter(input: CharacterInput) {
  const name = normalizeName(input.name);
  const description = normalizeDescription(input.description);
  const root = await characterRoot();
  const characters = await listEntries(root);
  if (characters.some(item => item.id !== input.id && item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    throw invalid("已有同名角色，请使用其他名称", 409);
  }
  if (input.id) {
    const id = normalizeId(input.id);
    const current = characters.find(item => item.id === id);
    if (!current) throw invalid("角色不存在或已被删除", 404);
    await writeAtomic(join(root, id, metadataFile), JSON.stringify({ version: 1, name, description }, null, 2));
    return { ...current, name, description };
  }
  const id = randomUUID();
  const directory = join(root, id);
  await mkdir(join(directory, "images"), { recursive: true });
  await mkdir(join(directory, "voices"), { recursive: true });
  await writeAtomic(join(directory, metadataFile), JSON.stringify({ version: 1, name, description }, null, 2));
  return { id, name, description, images: [], voices: [] } satisfies CharacterEntry;
}

export async function removeCharacter(id: string) {
  const target = normalizeId(id);
  const root = await characterRoot();
  if (!await readMetadata(root, target)) throw invalid("角色不存在或已被删除", 404);
  await rm(join(root, target), { recursive: true });
}
