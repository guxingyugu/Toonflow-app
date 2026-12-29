import axios from "axios";
import type { useVueFlow } from "@vue-flow/core";
import type { NodeOutput } from "@toonflow/nodes-scaffold/values";
import { uploadNodeFile } from "@toonflow/nodes-scaffold/workspaceFiles";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { characterAssetLabel, characterCover, characterPromptText, sortedCharacterVoices, type CharacterAsset, type CharacterEntry } from "@/lib/characters";

type CharacterImportContext = {
  directory: string;
  availableNodes: { type: string }[];
  signal: AbortSignal;
  flow: Pick<ReturnType<typeof useVueFlow>, "addNodes">;
};

const nodeKinds = {
  image: { type: "remote-imageNode", label: "图片" },
  audio: { type: "remote-audioNode", label: "音频" },
  text: { type: "remote-textNode", label: "文本" },
} as const;

export async function importCharacterNodes(character: CharacterEntry, position: { x: number; y: number }, context: CharacterImportContext) {
  const { directory, availableNodes, signal, flow } = context;
  signal.throwIfAborted();
  const cover = characterCover(character);
  const images = [...character.images].sort((left, right) => Number(right.path === cover) - Number(left.path === cover));
  const voices = sortedCharacterVoices(character);
  const needed = new Set<keyof typeof nodeKinds>(["text"]);
  if (images.length) needed.add("image");
  if (voices.length) needed.add("audio");
  for (const kind of needed) {
    const node = nodeKinds[kind];
    if (!availableNodes.some(item => item.type === node.type)) throw new Error(`请先安装并启用${node.label}节点`);
  }
  const rightX = position.x + 500;
  const entries: { id: string; type: string; position: { x: number; y: number }; data: Record<string, unknown> }[] = [{
    id: crypto.randomUUID(),
    type: nodeKinds.text.type,
    position: { x: rightX, y: position.y },
    data: { label: `角色提示词 · ${character.name}`, textSnapshot: characterPromptText(character) || `角色：${character.name}` },
  }];
  const assets: (CharacterAsset & { kind: "image" | "audio"; label: string; row: number })[] = [
    ...images.map((asset, index) => ({
      ...asset, kind: "image" as const, row: index,
      label: asset.path === cover ? `主图 · ${character.name}` : `参考图 ${index + 1} · ${character.name}`,
    })),
    ...voices.map((asset, index) => ({
      ...asset, kind: "audio" as const, row: index,
      label: asset.path === character.introVoice ? `自我介绍 · ${character.name}` : `${character.name} · ${characterAssetLabel(asset.name)}`,
    })),
  ];
  const files = useWorkspaceFiles(directory);
  const copiedPaths: string[] = [];
  try {
    for (const asset of assets) {
      signal.throwIfAborted();
      const { data } = await axios.get<ArrayBuffer>("/api/assets/read", { params: { path: asset.path }, responseType: "arraybuffer", signal });
      if (!data.byteLength) throw new Error(`${asset.label} 是空文件`);
      const nodeId = crypto.randomUUID();
      const file = new File([data], asset.name, { type: asset.mimeType });
      const copiedPath = await uploadNodeFile(files, nodeId, file);
      copiedPaths.push(copiedPath);
      const output: NodeOutput = {
        dataType: asset.kind === "image" ? "IMAGE" : "AUDIO",
        value: { url: copiedPath, mimeType: asset.mimeType },
      };
      entries.push({
        id: nodeId,
        type: nodeKinds[asset.kind].type,
        position: asset.kind === "image"
          ? { x: position.x, y: position.y + asset.row * 330 }
          : { x: rightX, y: position.y + 360 + asset.row * 230 },
        data: { label: asset.label, outputs: { [asset.kind]: output } },
      });
    }
    signal.throwIfAborted();
    flow.addNodes(entries);
    return entries.map(entry => entry.id);
  } catch (error) {
    await Promise.all(copiedPaths.map(path => files.remove(path).catch(() => {})));
    if (signal.aborted) return [];
    throw error;
  }
}
