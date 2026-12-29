import type { AgentMention } from "@toonflow/contracts/agent/types";
import { translate } from "@toonflow/i18n/vue";

export function mentionName(mention: AgentMention) {
  const sourceName = mention.source.kind === "asset" ? translate("全局素材")
    : mention.source.kind === "character" ? translate("角色库") : mention.source.canvasName;
  return `${sourceName} / ${mention.label}`;
}

export function mentionThumbnailProps(mention: AgentMention) {
  if (mention.source.kind === "character") {
    const cover = (mention.value as { cover?: { url?: unknown; mimeType?: unknown } } | null)?.cover;
    return {
      thumbnail: typeof cover?.url === "string" && typeof cover.mimeType === "string" ? { url: cover.url, mimeType: cover.mimeType } : undefined,
      globalAsset: true,
    };
  }
  const value = mention.value as { url?: unknown; mimeType?: unknown } | null;
  return {
    thumbnail: ["IMAGE", "MASK", "VIDEO"].includes(mention.dataType) && typeof value?.url === "string" && typeof value.mimeType === "string"
      ? { url: value.url, mimeType: value.mimeType } : undefined,
    globalAsset: mention.source.kind === "asset" && value?.url === mention.source.path,
  };
}

export function mentionParts(content: string, mentions: AgentMention[] = []) {
  const byId = new Map(mentions.map(mention => [mention.id, mention]));
  return content.split(/(\{\{mention:[^{}]+\}\})/g).filter(Boolean).map(text => {
    const id = /^\{\{mention:([^{}]+)\}\}$/.exec(text)?.[1];
    return { text, mention: id ? byId.get(id) : undefined };
  });
}

export function mentionPlainText(content: string, mentions?: AgentMention[]) {
  return mentionParts(content, mentions).map(part => part.mention ? `@${mentionName(part.mention)}` : part.text).join("");
}
