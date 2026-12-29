<template>
  <el-dialog
    :modelValue="visible"
    title="添加到角色库"
    width="min(720px, calc(100vw - 32px))"
    alignCenter
    appendToBody
    destroyOnClose
    class="characterUploadDialog"
    :showClose="!busy"
    :closeOnClickModal="!busy"
    :closeOnPressEscape="!busy"
    @update:modelValue="emit('update:visible', $event)"
    @open="resetForm">
    <div class="pickerBody">
      <div class="sourceRow">
        <span class="sourceKind">{{ kind === "image" ? "图片" : "音频" }}</span>
        <span v-if="sourceName" class="sourceName" :title="sourceName">{{ sourceName }}</span>
        <span class="sourceTarget">将作为{{ kind === "image" ? "参考图" : "音色样本" }}添加</span>
      </div>
      <el-segmented v-model="mode" :options="modeOptions" block ariaLabel="添加到角色库的方式" :disabled="!!busy" />
      <div v-if="mode === 'create'" class="createPane">
        <p class="autoHint">{{ autoHint }}</p>
        <el-form class="createForm" labelPosition="top" @submit.prevent="submitCreate">
          <div class="formRow">
            <el-form-item label="角色名称" required>
              <el-input v-model="form.name" maxlength="40" show-word-limit placeholder="例如：林宁" :disabled="!!busy" />
            </el-form-item>
            <el-form-item label="角色分类">
              <el-select v-model="form.category" class="categorySelect" filterable allow-create default-first-option clearable placeholder="未分类（可输入新分类）" :disabled="!!busy">
                <el-option v-for="category in categoryOptions" :key="category" :label="category" :value="category" />
              </el-select>
            </el-form-item>
          </div>
          <el-form-item label="角色标签（二级分类）">
            <el-select v-model="form.tags" class="tagSelect" multiple filterable allow-create default-first-option clearable placeholder="输入或选择角色标签，例如：公主、暗线、配角" :disabled="!!busy">
              <el-option v-for="tag in tagOptions" :key="tag" :label="tag" :value="tag" />
            </el-select>
          </el-form-item>
          <el-form-item label="角色介绍（个人背景）">
            <el-input v-model="form.description" type="textarea" :rows="3" maxlength="2000" show-word-limit resize="vertical" placeholder="外貌、身份、性格、背景等" :disabled="!!busy" />
          </el-form-item>
          <el-form-item label="角色提示词">
            <el-input v-model="form.prompt" type="textarea" :rows="4" maxlength="4000" show-word-limit resize="vertical" placeholder="生成角色时使用；留空时使用角色介绍" :disabled="!!busy" />
          </el-form-item>
        </el-form>
      </div>
      <div v-else class="existingPane">
        <div v-if="characters.length" class="characterList">
          <button
            v-for="character in characters"
            :key="character.id"
            type="button"
            class="characterItem"
            :class="{ busy: busyId === character.id }"
            :disabled="!!busy"
            :aria-busy="busyId === character.id || undefined"
            @click="selectCharacter(character)">
            <span class="characterCover">
              <img v-if="characterCover(character)" :src="assetUrl(characterCover(character)!)" alt="" draggable="false" />
              <icon-user v-else :size="22" aria-hidden="true" />
            </span>
            <span class="characterInfo">
              <strong :title="character.name">{{ character.name }}</strong>
              <small>{{ character.category || "未分类" }}</small>
              <span>{{ character.images.length }} 张参考图 · {{ character.voices.length }} 条语音</span>
            </span>
            <span class="characterAction">{{ busyId === character.id ? "添加中…" : "添加" }}</span>
          </button>
        </div>
        <div v-else class="emptyHint">角色库暂无角色，请切换到“新建角色”。</div>
      </div>
    </div>
    <template #footer>
      <el-button :disabled="!!busy" @click="close">取消</el-button>
      <el-button v-if="mode === 'create'" type="primary" :loading="creating" :disabled="!form.name.trim() || (!!busy && !creating)" @click="submitCreate">创建角色并添加</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import { IconUser } from "@tabler/icons-vue";
import { assetUrl, characterCover, type CharacterEntry } from "@/lib/characters";

const props = withDefaults(defineProps<{
  visible: boolean;
  characters: CharacterEntry[];
  kind: "image" | "audio";
  suggestedName?: string;
  suggestedDescription?: string;
  suggestedPrompt?: string;
  sourceName?: string;
  busyId?: string;
  creating?: boolean;
  defaultMode?: "create" | "existing";
}>(), {
  suggestedName: "", suggestedDescription: "", suggestedPrompt: "", sourceName: "",
  busyId: "", creating: false, defaultMode: "existing",
});
const emit = defineEmits<{
  "update:visible": [visible: boolean];
  select: [character: CharacterEntry];
  create: [draft: { name: string; category: string; description: string; prompt: string; tags: string[] }];
}>();
const mode = ref<"create" | "existing">("existing");
const form = reactive({ name: "", category: "", tags: [] as string[], description: "", prompt: "" });
const modeOptions = [{ label: "新建角色", value: "create" }, { label: "添加到已有角色", value: "existing" }];
const busy = computed(() => !!props.busyId || props.creating);
const categoryOptions = computed(() => [...new Set(props.characters.map(character => character.category.trim()).filter(Boolean))]
  .sort((left, right) => left.localeCompare(right, "zh-CN", { numeric: true })));
const tagOptions = computed(() => [...new Set(props.characters.flatMap(character => character.tags ?? []))]
  .sort((left, right) => left.localeCompare(right, "zh-CN", { numeric: true })));
const autoHint = computed(() => props.suggestedPrompt.trim() || props.suggestedDescription.trim()
  ? "已根据来源自动填入角色名称、角色介绍（个人背景）和角色提示词，可修改后创建。"
  : "请确认角色信息，创建后会同时把当前素材添加到该角色。");

function resetForm() {
  mode.value = props.defaultMode;
  form.name = props.suggestedName.slice(0, 40);
  form.category = "";
  form.tags = [];
  form.description = props.suggestedDescription.slice(0, 2000);
  form.prompt = props.suggestedPrompt.slice(0, 4000);
}

function close() {
  if (!busy.value) emit("update:visible", false);
}

function selectCharacter(character: CharacterEntry) {
  if (busy.value) return;
  emit("select", character);
}

function submitCreate() {
  if (busy.value || !form.name.trim()) return;
  emit("create", { name: form.name.trim(), category: form.category.trim(), tags: [...form.tags], description: form.description.trim(), prompt: form.prompt.trim() });
}
</script>

<style scoped lang="scss">
:global(.characterUploadDialog .el-dialog__body) { max-height: calc(100dvh - 210px); overflow-y: auto; }

.pickerBody { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.sourceRow { display: flex; align-items: center; gap: 8px; min-width: 0; color: var(--el-text-color-secondary); font-size: 12px; }
.sourceKind { flex-shrink: 0; padding: 1px 7px; border-radius: 4px; background: var(--el-fill-color); color: var(--el-text-color-regular); }
.sourceName { min-width: 0; overflow: hidden; color: var(--el-text-color-primary); text-overflow: ellipsis; white-space: nowrap; }
.sourceTarget { flex-shrink: 0; margin-left: auto; }
.createPane, .existingPane { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.autoHint { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.7; }
.createForm { :deep(.el-form-item) { margin-bottom: 12px; } :deep(.el-form-item__label) { padding-bottom: 4px; font-weight: 500; } }
.formRow { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; .categorySelect { width: 100%; } }
.tagSelect { width: 100%; }
.characterList { display: flex; flex-direction: column; gap: 8px; max-height: 360px; overflow-y: auto; padding-right: 4px; }
.characterItem {
  display: flex; align-items: center; gap: 10px; width: 100%; min-width: 0; padding: 8px 10px; border: 1px solid var(--el-border-color-lighter); border-radius: var(--el-border-radius-base); background: transparent; color: var(--el-text-color-primary); font: inherit; text-align: left; cursor: pointer;
  &:hover:not(:disabled) { border-color: var(--el-color-primary); background: var(--el-fill-color-lighter); }
  &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
  &:disabled { cursor: default; opacity: 0.75; }
  &.busy { border-color: var(--el-color-primary); }
}
.characterCover { display: flex; flex: 0 0 44px; align-items: center; justify-content: center; width: 44px; height: 44px; overflow: hidden; border-radius: var(--el-border-radius-base); background: var(--el-fill-color-light); color: var(--el-text-color-secondary); img { width: 100%; height: 100%; object-fit: cover; } }
.characterInfo { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; strong { overflow: hidden; font-size: 14px; text-overflow: ellipsis; white-space: nowrap; } small { color: var(--el-text-color-secondary); font-size: 12px; } > span { color: var(--el-text-color-secondary); font-size: 12px; } }
.characterAction { flex-shrink: 0; color: var(--el-color-primary); font-size: 12px; }
.emptyHint { padding: 26px 12px; border: 1px dashed var(--el-border-color-lighter); border-radius: var(--el-border-radius-base); color: var(--el-text-color-secondary); font-size: 13px; text-align: center; }

@media (max-width: 560px) {
  .formRow { grid-template-columns: 1fr; gap: 0; }
  .sourceTarget { display: none; }
}
</style>
