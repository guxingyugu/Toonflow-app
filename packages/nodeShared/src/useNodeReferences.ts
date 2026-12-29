import { computed, h, inject, nextTick, onScopeDispose, ref, render, toValue, type MaybeRefOrGetter } from "vue";
import { useNode, useVueFlow } from "@vue-flow/core";
import { IconMusic } from "@tabler/icons-vue";
import { isTypeCompatible, validateConnection, type NodeData } from "@toonflow/nodes-scaffold/connection";
import { useNodeEvent } from "@toonflow/nodes-scaffold/nodeEvent";
import { isNodeOutput, type NodeInputValue, type NodeMediaValue } from "@toonflow/nodes-scaffold/values";
import type { MentionItem } from "x-sender";

export type ReferenceMention = MentionItem & { value: string; label?: string; dataType?: string; previewable?: boolean };
export type MaterialMention = {
  id: string;
  name: string;
  dataType: "IMAGE" | "VIDEO" | "AUDIO" | "STRING";
  source: string;
  sourceHandle: string;
  disabled: boolean;
  media?: NodeMediaValue;
};
export type ExternalNodeMention = {
  id: string;
  ownerId?: string;
  ownerName?: string;
  name: string;
  dataType: "IMAGE" | "AUDIO" | "VIDEO";
  media: NodeMediaValue;
  avatar?: string;
  description?: string;
};
export type NodeReferenceValue = NodeInputValue & {
  external?: boolean;
  label?: string;
  avatar?: string;
  ownerName?: string;
  description?: string;
};

const audioIconElement = document.createElement("div");
render(h(IconMusic, { color: "#409eff" }), audioIconElement);
const audioAvatar = `data:image/svg+xml,${encodeURIComponent(audioIconElement.innerHTML)}`;
render(null, audioIconElement);

export function referenceIdsFromModel(model: unknown) {
  const ids = new Set<string>();
  const visit = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== "object") return;
    const tag = value as { type?: unknown; html?: unknown };
    if (tag.type !== "Custom" || typeof tag.html !== "string") return;
    for (const match of tag.html.matchAll(/data-reference-id=(?:"([^"]+)"|'([^']+)')/g)) {
      const id = match[1] ?? match[2];
      if (id) ids.add(id);
    }
  };
  visit(model);
  return ids;
}

export function isExternalReferenceKey(key: unknown) {
  if (typeof key !== "string" || !key) return false;
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(key));
    return Array.isArray(parsed) && parsed.length === 2 && typeof parsed[0] === "string"
      && parsed[0].startsWith("external:") && typeof parsed[1] === "string";
  } catch {
    return false;
  }
}

// externalNodeMentions 由宿主注入角色库等全局素材；节点只按自身支持的素材类型展示，
// 只有提示词模型中真正出现引用标签的素材才会进入生成请求。
export function useNodeReferences(
  handleId = "in",
  selectedReferences?: MaybeRefOrGetter<ReadonlySet<string> | undefined>,
  externalDataTypes: readonly string[] = [],
) {
  const { id, node } = useNode<NodeData & { referenceOrder?: Record<string, string[]> }>();
  const flow = useVueFlow();
  const { findNode, removeEdges } = flow;
  const selectNodeAsset = inject<((targetId: string, targetHandleId: string) => Promise<{ source: string; sourceHandle: string } | undefined>) | undefined>("selectNodeAsset", undefined);
  const externalMentions = inject<MaybeRefOrGetter<ExternalNodeMention[]>>("externalNodeMentions", []);
  let disposed = false;
  onScopeDispose(() => { disposed = true; });
  const inputValues = ref<NodeInputValue[]>([]);
  const previews = ref(new Map<string, string>());
  const externalValues = computed<NodeReferenceValue[]>(() => {
    const allowed = new Set(externalDataTypes);
    return toValue(externalMentions).filter(item => allowed.has(item.dataType)).map(item => ({
      source: `external:${item.ownerId ?? item.id}`,
      sourceHandle: item.id,
      dataType: item.dataType,
      value: item.media,
      external: true,
      label: item.name,
      avatar: item.avatar,
      ownerName: item.ownerName,
      description: item.description,
    }));
  });
  const allInputValues = computed<NodeReferenceValue[]>(() => [...inputValues.value, ...externalValues.value]);
  const orderedRefs = computed<NodeReferenceValue[]>(() => {
    const order = new Map(node.data.referenceOrder?.[handleId]?.map((key, index) => [key, index]));
    return [...allInputValues.value].sort((a, b) => (order.get(referenceKey(a)) ?? order.size) - (order.get(referenceKey(b)) ?? order.size));
  });
  const refList = computed<NodeReferenceValue[]>({
    get() {
      const selected = toValue(selectedReferences);
      return orderedRefs.value.filter(item => !item.external || (!!selected && selected.has(referenceKey(item))));
    },
    set(values: NodeReferenceValue[]) {
      node.data.referenceOrder = { ...node.data.referenceOrder, [handleId]: values.map(referenceKey) };
    },
  });
  const referenceMentions = computed<ReferenceMention[]>(() => {
    const positions = new Map(refList.value.map((item, index) => [referenceKey(item), index + 1]));
    return orderedRefs.value.flatMap<ReferenceMention>((item) => {
      const dataType = String(item.dataType ?? "");
      if (!["IMAGE", "VIDEO", "AUDIO", "STRING", "FILE"].includes(dataType)) return [];
      const key = referenceKey(item);
      if (item.external) {
        const name = item.label?.trim() || item.ownerName?.trim() || "角色素材";
        return [{
          id: key,
          label: name,
          name,
          dataType,
          value: `@${item.ownerName?.trim() || name}`,
          avatar: item.avatar,
          previewable: dataType === "IMAGE" ? undefined : false,
        }];
      }
      const position = positions.get(key);
      if (position === undefined) return [];
      const sourceName = findNode<NodeData>(item.source)?.data.label?.trim();
      const mediaUrl = item.value && typeof item.value === "object" && "url" in item.value ? item.value.url : "";
      return [{
        id: key,
        label: sourceName || item.source,
        dataType,
        name: dataType === "AUDIO"
          ? `参考 ${position}：${sourceName || mediaUrl.split(/[\\/]/).pop() || "音频"}`
          : `参考 ${position}`,
        value: `{{ref ${position}}}`,
        avatar: dataType === "AUDIO" ? audioAvatar : previews.value.get(key) || undefined,
        previewable: dataType === "IMAGE" || dataType === "VIDEO",
      }];
    });
  });
  const referenceDescriptions = computed(() => {
    const seen = new Set<string>();
    const notes: { name: string; description: string }[] = [];
    for (const item of refList.value) {
      if (!item.external) continue;
      const description = item.description?.trim();
      if (!description || seen.has(item.source)) continue;
      seen.add(item.source);
      notes.push({ name: item.ownerName?.trim() || item.label?.trim() || "角色", description });
    }
    return notes;
  });
  const unresolvedReferences = computed(() => {
    const selected = toValue(selectedReferences);
    if (!selected?.size) return [];
    const known = new Set(orderedRefs.value.map(referenceKey));
    return [...selected].filter(key => isExternalReferenceKey(key) && !known.has(key));
  });
  const materialMentions = computed<MaterialMention[]>(() => {
    const connected = new Set(flow.getEdges.value.filter(edge => edge.target === id && edge.targetHandle === handleId).map(edge => edge.source));
    const targetHandle = node.data.handles?.find(handle => handle.type === "target" && handle.id === handleId);
    return flow.getNodes.value.flatMap(sourceNode => {
      if (sourceNode.id === id || connected.has(sourceNode.id)) return [];
      const data = sourceNode.data as NodeData;
      return (data.handles ?? []).flatMap<MaterialMention>(handle => {
        if (handle.type !== "source") return [];
        const output = data.outputs?.[handle.id];
        const valid = isNodeOutput(output) && isTypeCompatible(output.dataType, handle.dataType);
        const dataType = valid ? output.dataType : (Array.isArray(handle.dataType) ? handle.dataType : handle.dataType.split(","))
          .map(type => type.trim()).find(type => ["IMAGE", "VIDEO", "AUDIO", "STRING"].includes(type));
        if (dataType !== "IMAGE" && dataType !== "VIDEO" && dataType !== "AUDIO" && dataType !== "STRING") return [];
        const connection = { source: sourceNode.id, sourceHandle: handle.id, target: id, targetHandle: handleId };
        return [{
          id: referenceKey(connection),
          name: data.label?.trim() || sourceNode.id,
          dataType,
          source: sourceNode.id,
          sourceHandle: handle.id,
          disabled: !valid || (output.dataType === "STRING" && !output.value.trim()) || !flow.nodesConnectable.value
            || !targetHandle || !isTypeCompatible(output.dataType, targetHandle.dataType)
            || sourceNode.connectable === false || node.connectable === false
            || !validateConnection(connection, { sourceNode, targetNode: node, nodes: flow.getNodes.value, edges: flow.getEdges.value }),
          media: valid && (output.dataType === "IMAGE" || output.dataType === "VIDEO" || output.dataType === "AUDIO") ? output.value : undefined,
        }];
      });
    });
  });

  async function selectMaterialReference(referenceId: string) {
    if (disposed || findNode(id) !== node) return;
    const current = materialMentions.value.find(item => item.id === referenceId);
    if (!current || current.disabled) return;
    flow.addEdges({ id: crypto.randomUUID(), source: current.source, sourceHandle: current.sourceHandle, target: id, targetHandle: handleId });
    await nextTick();
    if (!disposed) return referenceMentions.value.find(item => item.id === referenceId);
  }

  async function selectAssetReference() {
    if (disposed || findNode(id) !== node) return;
    if (!selectNodeAsset) throw new Error("当前画布未提供全局素材库选择能力");
    const source = await selectNodeAsset(id, handleId);
    await nextTick();
    if (!disposed && source) return referenceMentions.value.find(item => item.id === referenceKey(source));
  }

  useNodeEvent().on(`input:${handleId}`, (values) => {
    inputValues.value = values;
    const ids = new Set(values.filter(item => item.dataType === "IMAGE" || item.dataType === "VIDEO").map(referenceKey));
    for (const key of previews.value.keys()) {
      if (!ids.has(key)) previews.value.delete(key);
    }
  });

  function setReferencePreview(item: NodeInputValue, url: string) {
    previews.value.set(referenceKey(item), url);
  }

  function removeReference(item: NodeReferenceValue) {
    if (item.external) return;
    removeEdges(edges => edges.filter(edge =>
      edge.target === id && edge.targetHandle === handleId && edge.source === item.source && edge.sourceHandle === item.sourceHandle
    ));
  }

  return { refList, referenceMentions, referenceDescriptions, unresolvedReferences, materialMentions, selectMaterialReference, selectAssetReference, setReferencePreview, removeReference };
}

function referenceKey(item: { source: string; sourceHandle: string }) {
  return encodeURIComponent(JSON.stringify([item.source, item.sourceHandle]));
}
