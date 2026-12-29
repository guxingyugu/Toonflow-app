<template>
  <div class="charactersPage">
    <header class="pageHeader">
      <div class="headerText">
        <h2 id="charactersTitle">角色库</h2>
        <p>集中管理角色设定、参考图和音色；在图片或视频节点输入 @ 选择角色素材时，会一并带入对应角色设定。</p>
      </div>
      <el-button type="primary" :icon="IconPlus" :disabled="charactersLoading && !charactersLoaded" @click="openCreate">新建角色</el-button>
    </header>

    <div class="libraryToolbar">
      <el-input v-model="searchQuery" class="searchInput" :prefixIcon="IconSearch" placeholder="搜索角色名称或设定" aria-label="搜索角色" clearable />
      <span class="characterCount">{{ characters.length ? `${filteredCharacters.length} / ${characters.length} 个角色` : "" }}</span>
    </div>

    <el-alert v-if="charactersError" class="loadError" type="error" :closable="false" showIcon :title="charactersError">
      <template #default>
        <el-button text type="primary" size="small" :loading="charactersLoading" @click="refresh">重试</el-button>
      </template>
    </el-alert>

    <div v-if="charactersLoading && !charactersLoaded" class="stateBox">正在加载角色库…</div>
    <div v-else-if="!characters.length && !charactersError" class="emptyState">
      <div class="emptyIcon"><icon-users :size="34" aria-hidden="true" /></div>
      <h3>还没有角色</h3>
      <p>创建角色，保存设定、参考图和音色，在生成时通过 @ 快速引用。</p>
      <el-button type="primary" :icon="IconPlus" @click="openCreate">新建角色</el-button>
    </div>
    <div v-else-if="charactersError && !characters.length" class="stateBox">角色库暂时无法读取，请点击上方“重试”。</div>
    <div v-else-if="!filteredCharacters.length" class="stateBox">没有找到匹配的角色</div>
    <div v-else class="characterGrid">
      <article v-for="character in filteredCharacters" :key="character.id" class="characterCard">
        <button class="coverButton" type="button" :aria-label="`编辑角色 ${character.name}`" @click="openEdit(character)">
          <el-image v-if="coverPath(character)" class="coverImage" :src="assetUrl(coverPath(character)!)" fit="cover">
            <template #error>
              <span class="coverFallback"><icon-user :size="34" aria-hidden="true" /></span>
            </template>
          </el-image>
          <span v-else class="coverFallback"><icon-user :size="34" aria-hidden="true" /></span>
        </button>
        <div class="characterInfo">
          <h3 :title="character.name">{{ character.name }}</h3>
          <p class="characterDescription" :title="character.description">{{ character.description || "暂无角色设定" }}</p>
          <div class="characterMeta">
            <span><icon-photo :size="14" aria-hidden="true" />{{ character.images.length }} 张参考图</span>
            <span><icon-microphone :size="14" aria-hidden="true" />{{ character.voices.length ? `${character.voices.length} 条音色` : "暂无音色" }}</span>
          </div>
        </div>
        <footer class="cardActions">
          <el-button text :icon="IconPencil" @click="openEdit(character)">编辑</el-button>
          <el-button text type="danger" :icon="IconTrash" @click="removeCharacterEntry(character)">删除</el-button>
        </footer>
      </article>
    </div>

    <el-dialog v-model="editorVisible" :title="editingId ? '编辑角色' : '新建角色'" width="min(760px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose :closeOnClickModal="false" @closed="resetEditor">
      <div class="editorBody">
        <el-form class="characterForm" label-position="top" @submit.prevent="saveForm">
          <el-form-item label="角色名称" required>
            <el-input v-model="form.name" maxlength="40" show-word-limit placeholder="例如：林宁" :disabled="saving || !!uploading" />
          </el-form-item>
          <el-form-item label="角色设定">
            <el-input v-model="form.description" type="textarea" :rows="5" maxlength="2000" show-word-limit resize="vertical" placeholder="描述外貌、服装、性格、身份等；引用该角色素材时会一并写入生成提示词。" :disabled="saving || !!uploading" />
          </el-form-item>
        </el-form>

        <template v-if="editingCharacter">
          <section class="editorSection">
            <div class="sectionHeader">
              <div class="sectionText">
                <strong>参考图</strong>
                <span>支持 PNG、JPG、WebP、GIF、BMP、AVIF，最多 20 张，单张不超过 50 MB</span>
              </div>
              <el-button :icon="IconUpload" :loading="uploading === 'image'" :disabled="!!uploading || saving" @click="pickAssets('image')">上传参考图</el-button>
            </div>
            <div v-if="editingCharacter.images.length" class="assetGrid">
              <div v-for="(asset, index) in editingCharacter.images" :key="asset.path" class="assetTile">
                <el-image class="assetImage" :src="assetUrl(asset.path)" :previewSrcList="editingCharacter.images.map(item => assetUrl(item.path))" :initialIndex="index" fit="cover" />
                <span class="assetName" :title="characterAssetLabel(asset.name)">{{ characterAssetLabel(asset.name) }}</span>
                <el-button class="removeAssetButton" text circle :icon="IconTrash" :aria-label="`删除参考图 ${characterAssetLabel(asset.name)}`" title="删除参考图" @click="deleteAsset(asset)" />
              </div>
            </div>
            <div v-else class="sectionEmpty">暂无参考图</div>
          </section>
          <section class="editorSection">
            <div class="sectionHeader">
              <div class="sectionText">
                <strong>音色样本</strong>
                <span>最多 5 条，单个文件不超过 50 MB；可在视频生成节点通过 @ 作为参考音频引用</span>
              </div>
              <el-button :icon="IconUpload" :loading="uploading === 'audio'" :disabled="!!uploading || saving" @click="pickAssets('audio')">上传音色</el-button>
            </div>
            <div v-if="editingCharacter.voices.length" class="voiceList">
              <div v-for="asset in editingCharacter.voices" :key="asset.path" class="voiceItem">
                <div class="voiceInfo"><icon-microphone :size="18" aria-hidden="true" /><span :title="characterAssetLabel(asset.name)">{{ characterAssetLabel(asset.name) }}</span></div>
                <audio :src="assetUrl(asset.path)" controls preload="metadata" :aria-label="`播放音色 ${characterAssetLabel(asset.name)}`" />
                <el-button text circle :icon="IconTrash" :aria-label="`删除音色 ${characterAssetLabel(asset.name)}`" title="删除音色" @click="deleteAsset(asset)" />
              </div>
            </div>
            <div v-else class="sectionEmpty">暂无音色样本</div>
          </section>
          <p class="editorHint">在图片或视频生成节点的提示词中输入 @，可分别选择这里的参考图和音色；角色设定会随所选素材写入生成提示词。</p>
        </template>
        <p v-else class="createHint">创建角色后，可继续上传参考图和音色样本。</p>
      </div>
      <template #footer>
        <el-button :disabled="saving || !!uploading" @click="editorVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" :disabled="!form.name.trim() || !!uploading" @click="saveForm">{{ editingId ? "保存" : "创建角色" }}</el-button>
      </template>
    </el-dialog>

    <input ref="fileInput" class="fileInput" type="file" multiple hidden accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,audio/mpeg,audio/wav,audio/mp4,audio/ogg,audio/opus,audio/aac,audio/flac" aria-label="选择角色素材" @change="importFiles" />
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconMicrophone, IconPencil, IconPhoto, IconPlus, IconSearch, IconTrash, IconUpload, IconUser, IconUsers } from "@tabler/icons-vue";
import {
  assetUrl, characterAssetLabel, characterErrorMessage, characters, charactersError, charactersLoaded, charactersLoading,
  loadCharacters, removeCharacter, removeCharacterAsset, saveCharacter, uploadCharacterAssets,
  type CharacterAsset, type CharacterEntry,
} from "@/lib/characters";

const props = defineProps<{ active: boolean }>();
const searchQuery = ref("");
const editorVisible = ref(false);
const editingId = ref<string>();
const saving = ref(false);
const uploading = ref<"" | "image" | "audio">("");
const pendingKind = ref<"image" | "audio">("image");
const fileInput = ref<HTMLInputElement>();
const form = reactive({ name: "", description: "" });
const editingCharacter = computed(() => characters.value.find(character => character.id === editingId.value));
const filteredCharacters = computed(() => {
  const query = searchQuery.value.trim().toLocaleLowerCase();
  if (!query) return characters.value;
  return characters.value.filter(character =>
    character.name.toLocaleLowerCase().includes(query) || character.description.toLocaleLowerCase().includes(query));
});

watch(() => props.active, active => {
  if (active) void refresh();
}, { immediate: true });

function coverPath(character: CharacterEntry) {
  return character.images[0]?.path;
}

async function refresh() {
  try { await loadCharacters(true); }
  catch { /* 错误显示在角色库顶部，保留已有列表。 */ }
}

function openCreate() {
  editingId.value = undefined;
  form.name = "";
  form.description = "";
  editorVisible.value = true;
}

function openEdit(character: CharacterEntry) {
  editingId.value = character.id;
  form.name = character.name;
  form.description = character.description;
  editorVisible.value = true;
}

function resetEditor() {
  editingId.value = undefined;
  form.name = "";
  form.description = "";
  uploading.value = "";
}

async function saveForm() {
  if (saving.value || uploading.value || !form.name.trim()) return;
  saving.value = true;
  try {
    const created = !editingId.value;
    const saved = await saveCharacter({ id: editingId.value, name: form.name, description: form.description });
    form.name = saved.name;
    form.description = saved.description;
    if (created) {
      editingId.value = saved.id;
      ElMessage.success("角色已创建，可继续上传参考图和音色");
    } else {
      ElMessage.success("角色已保存");
    }
  } catch (error) {
    ElMessage.error(characterErrorMessage(error, "保存角色失败"));
  } finally {
    saving.value = false;
  }
}

async function removeCharacterEntry(character: CharacterEntry) {
  try {
    await ElMessageBox.confirm(`确定删除角色“${character.name}”及其全部参考图和音色？删除后不可恢复，引用该角色的画布节点需要重新选择素材。`, "删除角色", {
      type: "warning", confirmButtonText: "删除", cancelButtonText: "取消",
    });
    await removeCharacter(character.id);
    if (editingId.value === character.id) editorVisible.value = false;
    ElMessage.success("角色已删除");
  } catch (error) {
    if (error === "cancel" || error === "close") return;
    ElMessage.error(characterErrorMessage(error, "删除角色失败"));
  }
}

function pickAssets(kind: "image" | "audio") {
  if (!editingCharacter.value || uploading.value || saving.value) return;
  pendingKind.value = kind;
  const input = fileInput.value;
  if (!input) return;
  input.accept = kind === "image"
    ? "image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
    : "audio/mpeg,audio/wav,audio/mp4,audio/ogg,audio/opus,audio/aac,audio/flac";
  input.value = "";
  input.click();
}

async function importFiles(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = "";
  const character = editingCharacter.value;
  if (!character || !files.length) return;
  uploading.value = pendingKind.value;
  try {
    await uploadCharacterAssets(character, pendingKind.value, files);
    ElMessage.success(`已上传 ${files.length} 个${pendingKind.value === "image" ? "参考图" : "音色样本"}`);
  } catch (error) {
    ElMessage.error(characterErrorMessage(error, "上传角色素材失败"));
  } finally {
    uploading.value = "";
  }
}

async function deleteAsset(asset: CharacterAsset) {
  if (!editingId.value || uploading.value || saving.value) return;
  try {
    await ElMessageBox.confirm(`确定删除“${characterAssetLabel(asset.name)}”？`, "删除角色素材", {
      type: "warning", confirmButtonText: "删除", cancelButtonText: "取消",
    });
    await removeCharacterAsset(editingId.value, asset.path);
    ElMessage.success("素材已删除");
  } catch (error) {
    if (error === "cancel" || error === "close") return;
    ElMessage.error(characterErrorMessage(error, "删除角色素材失败"));
  }
}
</script>

<style scoped lang="scss">
.charactersPage {
  width: 100%;
  max-width: 1280px;
  min-width: 0;
  margin-inline: auto;
}

.pageHeader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 20px;

  .headerText { min-width: 0; }
  h2 { margin: 0 0 8px; font-size: 22px; font-weight: 600; line-height: 1.5; }
  p { margin: 0; color: var(--el-text-color-secondary); font-size: 13px; line-height: 1.7; }
}

.libraryToolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;

  .searchInput { width: min(360px, 100%); }
  .characterCount { color: var(--el-text-color-secondary); font-size: 13px; white-space: nowrap; }
}

.loadError { margin-bottom: 16px; }

.stateBox,
.emptyState {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 260px;
  padding: 36px 20px;
  border: 1px dashed var(--el-border-color);
  border-radius: var(--el-border-radius-base);
  color: var(--el-text-color-secondary);
  text-align: center;
}

.emptyState {
  .emptyIcon {
    display: grid;
    place-items: center;
    width: 72px;
    height: 72px;
    margin-bottom: 14px;
    border-radius: 50%;
    background: var(--el-fill-color-light);
    color: var(--el-text-color-secondary);
  }
  h3 { margin: 0 0 6px; color: var(--el-text-color-primary); font-size: 16px; font-weight: 600; }
  p { margin: 0 0 18px; font-size: 13px; line-height: 1.7; }
}

.characterGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 16px;
}

.characterCard {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-base);
  background: var(--el-bg-color-overlay);

  .coverButton {
    position: relative;
    display: grid;
    place-items: center;
    width: 100%;
    aspect-ratio: 4 / 3;
    padding: 0;
    border: 0;
    background: var(--el-fill-color-light);
    color: var(--el-text-color-secondary);
    cursor: pointer;

    &:hover { filter: brightness(.96); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
  }
  .coverImage { width: 100%; height: 100%; }
  .coverFallback { display: grid; place-items: center; width: 100%; height: 100%; }

  .characterInfo {
    flex: 1;
    min-width: 0;
    padding: 12px 12px 8px;

    h3 { margin: 0 0 6px; overflow: hidden; font-size: 15px; font-weight: 600; line-height: 1.5; text-overflow: ellipsis; white-space: nowrap; }
    .characterDescription {
      display: -webkit-box;
      min-height: 38px;
      margin: 0 0 10px;
      overflow: hidden;
      color: var(--el-text-color-secondary);
      font-size: 12px;
      line-height: 1.6;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
    }
    .characterMeta { display: flex; flex-wrap: wrap; gap: 6px 12px; color: var(--el-text-color-secondary); font-size: 12px; }
    .characterMeta span { display: inline-flex; align-items: center; gap: 4px; }
  }

  .cardActions { display: flex; justify-content: flex-end; gap: 2px; padding: 0 8px 8px; :deep(.el-button) { margin: 0; } }
}

.editorBody { display: flex; flex-direction: column; gap: 18px; }
.characterForm { :deep(.el-form-item__label) { padding-bottom: 4px; font-weight: 500; } }

.editorSection {
  .sectionHeader { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
  .sectionText { display: flex; flex-direction: column; gap: 3px; min-width: 0; strong { font-size: 14px; } span { color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; } }
  .sectionHeader :deep(.el-button) { flex-shrink: 0; }
  .sectionEmpty { padding: 16px 0; border: 1px dashed var(--el-border-color-lighter); border-radius: var(--el-border-radius-base); color: var(--el-text-color-secondary); font-size: 13px; text-align: center; }
}

.assetGrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 10px; max-height: 264px; overflow-y: auto; padding-right: 4px; }
.assetTile {
  position: relative;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-base);
  background: var(--el-fill-color-light);

  .assetImage { display: block; width: 100%; aspect-ratio: 1; }
  .assetName { display: block; overflow: hidden; padding: 5px 6px; color: var(--el-text-color-secondary); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
  .removeAssetButton { position: absolute; top: 4px; right: 4px; width: 26px; height: 26px; padding: 0; margin: 0; color: #fff; background: color-mix(in srgb, #000 58%, transparent); &:hover { background: color-mix(in srgb, #000 74%, transparent); } }
}

.voiceList { display: flex; flex-direction: column; gap: 8px; max-height: 196px; overflow-y: auto; padding-right: 4px; }
.voiceItem {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-base);

  .voiceInfo { display: flex; flex: 1; align-items: center; gap: 6px; min-width: 0; color: var(--el-text-color-secondary); span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } }
  audio { flex: 1; min-width: 160px; max-width: 340px; }
}

.editorHint,
.createHint { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.7; }
.fileInput { display: none; }

@media (max-width: 560px) {
  .pageHeader { flex-direction: column; align-items: stretch; gap: 12px; }
  .libraryToolbar { align-items: flex-start; flex-direction: column; }
  .libraryToolbar .searchInput { width: 100%; }
  .characterGrid { grid-template-columns: 1fr; }
  .editorSection .sectionHeader { flex-direction: column; }
  .voiceItem { flex-wrap: wrap; audio { flex-basis: 100%; max-width: none; } }
}
</style>
