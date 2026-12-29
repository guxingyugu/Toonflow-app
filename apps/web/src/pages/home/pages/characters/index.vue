<template>
  <div class="charactersPage">
    <header class="pageHeader">
      <div class="headerText">
        <h2 id="charactersTitle">角色库</h2>
        <p>按分类管理角色主图、介绍、角色提示词和语音；图片、视频节点和 AI 助手都可以调用角色库。</p>
      </div>
      <el-button type="primary" :icon="IconPlus" :disabled="charactersLoading && !charactersLoaded" @click="openCreate">新建角色</el-button>
    </header>

    <div class="libraryToolbar">
      <el-input v-model="searchQuery" class="searchInput" :prefixIcon="IconSearch" placeholder="搜索角色名称、分类、介绍或提示词" aria-label="搜索角色" clearable />
      <span class="characterCount">{{ characters.length ? `${filteredCharacters.length} / ${characters.length} 个角色` : "" }}</span>
    </div>

    <div v-if="categoryFilters.length > 1" class="categoryFilters" role="group" aria-label="角色分类">
      <button v-for="item in categoryFilters" :key="item.value" class="categoryChip" :class="{ active: categoryFilter === item.value }" type="button" :aria-pressed="categoryFilter === item.value" @click="categoryFilter = item.value">{{ item.label }}</button>
    </div>
    <div v-if="showTagFilters" class="categoryFilters tagFilters" role="group" aria-label="角色标签">
      <span class="tagFilterLabel">标签</span>
      <button v-for="item in tagFilters" :key="item.value" class="categoryChip" :class="{ active: tagFilter === item.value }" type="button" :aria-pressed="tagFilter === item.value" @click="tagFilter = item.value">{{ item.label }}</button>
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
      <p>创建角色，保存分类、主图、个人信息、角色提示词和语音，在生成和 AI 对话中直接调用。</p>
      <el-button type="primary" :icon="IconPlus" @click="openCreate">新建角色</el-button>
    </div>
    <div v-else-if="charactersError && !characters.length" class="stateBox">角色库暂时无法读取，请点击上方“重试”。</div>
    <div v-else-if="!filteredCharacters.length" class="stateBox">没有找到匹配的角色</div>
    <div v-else class="characterGrid">
      <article v-for="character in filteredCharacters" :key="character.id" class="characterCard">
        <button class="cardCover" type="button" :aria-label="`编辑角色 ${character.name}`" @click="openEdit(character)">
          <el-image v-if="characterCover(character)" class="coverImage" :src="assetUrl(characterCover(character)!)" fit="cover">
            <template #error><span class="coverFallback"><icon-user :size="34" aria-hidden="true" /></span></template>
          </el-image>
          <span v-else class="coverFallback"><icon-user :size="34" aria-hidden="true" /></span>
        </button>
        <div class="cardContent">
          <div class="cardTitleRow">
            <h3 :title="character.name">{{ character.name }}</h3>
            <span class="categoryTag" :title="character.category || '未分类'">{{ character.category || "未分类" }}</span>
          </div>
          <p class="characterDescription" :title="character.description || character.prompt">{{ cardDescription(character) }}</p>
          <div v-if="character.tags?.length" class="characterTags">
            <span v-for="tag in character.tags" :key="tag" class="characterTag" :title="tag">{{ tag }}</span>
          </div>
          <div class="characterMeta">
            <span><icon-photo :size="14" aria-hidden="true" />{{ character.images.length }} 张参考图</span>
            <span><icon-microphone :size="14" aria-hidden="true" />{{ character.voices.length ? `${character.voices.length} 条语音` : "暂无语音" }}</span>
            <button v-if="character.introVoice" class="introButton" :class="{ playing: playingIntroId === character.id }" type="button" :title="playingIntroId === character.id ? '暂停自我介绍' : '播放自我介绍'" :aria-label="playingIntroId === character.id ? `暂停 ${character.name} 的自我介绍` : `播放 ${character.name} 的自我介绍`" @click.stop="toggleIntro(character)">
              <component :is="playingIntroId === character.id ? IconPlayerPause : IconPlayerPlay" :size="13" aria-hidden="true" />
              <span>{{ playingIntroId === character.id ? "播放中" : "自我介绍" }}</span>
            </button>
          </div>
          <footer class="cardActions">
            <el-button text :icon="IconPencil" @click="openEdit(character)">编辑</el-button>
            <el-button text type="danger" :icon="IconTrash" @click="removeCharacterEntry(character)">删除</el-button>
          </footer>
        </div>
      </article>
    </div>

    <el-dialog v-model="editorVisible" :title="editingId ? '角色资料' : '新建角色'" width="min(960px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose :closeOnClickModal="false" :before-close="beforeEditorClose" class="characterDialog" @closed="resetEditor">
      <div class="editorBody">
        <div class="profileEditor">
          <aside class="visualColumn">
            <div class="visualSectionHeader"><strong>主图</strong><small v-if="editingCharacter">{{ editingCharacter.images.length }} 张参考图</small></div>
            <div class="mainImageBox">
              <el-image v-if="mainImagePath" class="mainImage" :src="assetUrl(mainImagePath)" :previewSrcList="editingCharacter?.images.map(item => assetUrl(item.path))" fit="cover" />
              <button v-else class="mainImageEmpty" type="button" :disabled="busy || !editingCharacter" @click="pickAssets('image')">
                <icon-user :size="34" aria-hidden="true" />
                <span>{{ editingCharacter ? "上传参考图作为主图" : "创建后可设置主图" }}</span>
              </button>
            </div>
            <template v-if="editingCharacter">
              <div class="visualSectionHeader">
                <strong>参考图</strong>
                <div class="visualActions">
                  <el-button size="small" text :icon="IconLibraryPhoto" :disabled="busy" title="从素材库选择参考图" @click="openAssetPicker('image')">素材库</el-button>
                  <el-button size="small" text :icon="IconUpload" :loading="uploading === 'image'" :disabled="busy" @click="pickAssets('image')">上传</el-button>
                </div>
              </div>
              <div v-if="editingCharacter.images.length" class="refGrid">
                <div v-for="asset in editingCharacter.images" :key="asset.path" class="refTile" :class="{ isCover: mainImagePath === asset.path }">
                  <el-image class="refImage" :src="assetUrl(asset.path)" fit="cover" />
                  <div class="refActions">
                    <el-button text circle size="small" :type="mainImagePath === asset.path ? 'warning' : 'default'" :icon="mainImagePath === asset.path ? IconStarFilled : IconStar" :aria-label="`设为主图 ${characterAssetLabel(asset.name)}`" title="设为主图" @click="makeCover(asset)" />
                    <el-button text circle size="small" :icon="IconTrash" :aria-label="`删除参考图 ${characterAssetLabel(asset.name)}`" title="删除参考图" @click="deleteAsset(asset)" />
                  </div>
                  <span class="refName" :title="characterAssetLabel(asset.name)">{{ characterAssetLabel(asset.name) }}</span>
                </div>
              </div>
              <div v-else class="sectionEmpty">暂无参考图</div>
            </template>
            <div v-else class="sectionEmpty">创建角色后可上传参考图</div>
          </aside>

          <div class="infoColumn">
            <el-form class="characterForm" label-position="top" @submit.prevent="saveForm">
              <div class="formRow">
                <el-form-item label="角色名称" required>
                  <el-input v-model="form.name" maxlength="40" show-word-limit placeholder="例如：林宁" :disabled="busy" />
                </el-form-item>
                <el-form-item label="角色分类">
                  <el-select v-model="form.category" class="categorySelect" filterable allow-create default-first-option clearable placeholder="未分类（可输入新分类）" :disabled="busy">
                    <el-option v-for="category in categoryOptions" :key="category" :label="category" :value="category" />
                  </el-select>
                </el-form-item>
              </div>
              <el-form-item label="角色标签（二级分类）">
                <el-select v-model="form.tags" class="tagSelect" multiple filterable allow-create default-first-option clearable placeholder="输入或选择角色标签，例如：公主、暗线、配角" :disabled="busy">
                  <el-option v-for="tag in tagOptions" :key="tag" :label="tag" :value="tag" />
                </el-select>
              </el-form-item>
              <el-form-item label="角色介绍（个人信息）">
                <el-input v-model="form.description" type="textarea" :rows="3" maxlength="2000" show-word-limit resize="vertical" placeholder="外貌、身份、性格、背景等；用于资料卡展示和自我介绍语音。" :disabled="busy" />
              </el-form-item>
              <el-form-item label="角色提示词">
                <el-input v-model="form.prompt" type="textarea" :rows="4" maxlength="4000" show-word-limit resize="vertical" placeholder="生成或导入角色时使用；留空时自动使用角色介绍。" :disabled="busy" />
              </el-form-item>
            </el-form>

            <section v-if="editingCharacter" class="voiceSection">
              <div class="sectionHeader">
                <div class="sectionText">
                  <strong>语音</strong>
                  <span>自动朗读“我是角色名 + 角色介绍”，也可以上传其他音色样本；最多 5 条上传音频，单个不超过 50 MB</span>
                </div>
                <div class="sectionActions">
                  <el-button size="small" text :icon="IconLibraryPhoto" :disabled="busy" title="从素材库选择音频" @click="openAssetPicker('audio')">从素材库</el-button>
                  <el-button size="small" :icon="IconUpload" :loading="uploading === 'audio'" :disabled="busy" @click="pickAssets('audio')">上传音频</el-button>
                </div>
              </div>
              <div class="synthPanel">
                <div class="synthPreview" :class="{ placeholder: !introPreviewText }">{{ introPreviewText || "填写角色名、角色介绍或角色提示词后，可合成自我介绍语音" }}</div>
                <div class="synthControls">
                  <el-select v-model="voiceModelKey" class="synthSelect" filterable placeholder="选择语音模型" :loading="characterAudioModelsLoading" :disabled="busy || !characterAudioModels.length">
                    <el-option v-for="model in characterAudioModels" :key="audioModelKey(model)" :label="`${model.label}（${model.providerLabel}）`" :value="audioModelKey(model)" />
                  </el-select>
                  <el-select v-if="voiceOptions.length" v-model="voiceId" class="voiceSelect" placeholder="默认音色" :disabled="busy">
                    <el-option v-for="(option, index) in voiceOptions" :key="`${option.voice}-${index}`" :label="option.title || option.voice || '默认音色'" :value="option.voice" />
                  </el-select>
                  <el-button type="primary" :icon="IconMicrophone" :loading="synthesizing" :disabled="!canSynthesize" @click="synthesizeVoice">{{ introVoicePath ? "重新合成" : "合成介绍语音" }}</el-button>
                </div>
                <p v-if="characterAudioModelsError" class="synthHint errorHint">{{ characterAudioModelsError }} <el-button text type="primary" size="small" :loading="characterAudioModelsLoading" @click="retryAudioModels">重试</el-button></p>
                <p v-else-if="characterAudioModelsLoading && !characterAudioModels.length" class="synthHint">正在读取语音模型…</p>
                <p v-else-if="characterAudioModelsLoaded && !characterAudioModels.length" class="synthHint">没有可用的语音模型，请先在设置中添加音频模型；也可以直接上传音频。</p>
                <p v-if="!form.description.trim() && !form.prompt.trim()" class="synthHint">需要先填写角色介绍或角色提示词，才能生成自我介绍语音。</p>
                <p v-if="introStale" class="synthHint warnHint">角色介绍已修改，重新合成后音频才会按最新内容朗读。</p>
              </div>
              <div v-if="orderedVoices.length" class="voiceList">
                <div v-for="asset in orderedVoices" :key="asset.path" class="voiceItem">
                  <div class="voiceInfo"><icon-microphone :size="18" aria-hidden="true" /><div class="voiceText"><span :title="voiceDisplayName(asset)">{{ voiceDisplayName(asset) }}</span><small v-if="asset.path === introVoicePath && editingCharacter.introVoiceText" :title="editingCharacter.introVoiceText">{{ editingCharacter.introVoiceText }}</small></div></div>
                  <audio :src="assetUrl(asset.path)" controls preload="metadata" :aria-label="`播放语音 ${voiceDisplayName(asset)}`" />
                  <el-button text circle :icon="IconTrash" :aria-label="`删除语音 ${voiceDisplayName(asset)}`" title="删除语音" @click="deleteAsset(asset)" />
                </div>
              </div>
              <div v-else class="sectionEmpty">暂无语音样本</div>
            </section>
            <p v-else class="createHint">创建角色后，可继续设置主图、上传参考图和合成自我介绍语音。</p>
            <p v-if="editingCharacter" class="editorHint">在图片或视频生成节点的提示词中输入 @ 可引用角色素材和角色提示词；画布加号菜单可直接导入该角色。</p>
          </div>
        </div>
      </div>
      <template #footer>
        <el-button :disabled="busy" @click="editorVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" :disabled="!form.name.trim() || busy" @click="saveForm">{{ editingId ? "保存" : "创建角色" }}</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="assetPickerVisible" class="characterAssetDialog" :title="assetPickerKind === 'image' ? '从素材库选择参考图' : '从素材库选择音频'" width="min(1200px, 88vw)" alignCenter appendToBody destroyOnClose :closeOnClickModal="false" :before-close="beforeAssetPickerClose" @closed="libraryPicked = []">
      <assetLibrary :modelValue="assetPickerVisible" expanded :accept="assetPickerAccept" :canSelect="canSelectLibraryAsset" :selecting="assetImporting" :selectionOrder="librarySelectionOrder" @select="toggleLibraryAsset" />
      <template #footer>
        <div class="assetPickerFooter">
          <span aria-live="polite">已选 {{ libraryPicked.length }} 项</span>
          <el-button :disabled="assetImporting" @click="assetPickerVisible = false">取消</el-button>
          <el-button type="primary" :loading="assetImporting" :disabled="!libraryPicked.length" @click="confirmLibraryAssets">确定</el-button>
        </div>
      </template>
    </el-dialog>

    <input ref="fileInput" class="fileInput" type="file" multiple hidden accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,audio/mpeg,audio/wav,audio/mp4,audio/ogg,audio/opus,audio/aac,audio/flac" aria-label="选择角色素材" @change="importFiles" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import {
  IconLibraryPhoto, IconMicrophone, IconPencil, IconPhoto, IconPlayerPause, IconPlayerPlay, IconPlus, IconSearch, IconStar, IconStarFilled,
  IconTrash, IconUpload, IconUser, IconUsers,
} from "@tabler/icons-vue";
import {
  addCharacterLibraryAssets, assetUrl, characterAssetLabel, characterAudioModels, characterAudioModelsError, characterAudioModelsLoaded, characterAudioModelsLoading,
  characterCover, characterErrorMessage, characterIntroText, characters, charactersError, charactersLoaded, charactersLoading,
  generateCharacterVoice, loadCharacterAudioModels, loadCharacters, removeCharacter, removeCharacterAsset, saveCharacter, sortedCharacterVoices,
  uploadCharacterAssets, type CharacterAsset, type CharacterAudioModel, type CharacterEntry,
} from "@/lib/characters";
import { acceptsMediaFile, getMediaMimeType } from "@toonflow/node-shared/mediaTypes";
import assetLibrary from "@/pages/workspace/panels/canvas/components/assetLibrary.vue";

const props = defineProps<{ active: boolean }>();
const searchQuery = ref("");
const categoryFilter = ref("__all__");
const tagFilter = ref("__all__");
const editorVisible = ref(false);
const editingId = ref<string>();
const saving = ref(false);
const uploading = ref<"" | "image" | "audio">("");
const synthesizing = ref(false);
const updatingCover = ref(false);
const pendingKind = ref<"image" | "audio">("image");
const fileInput = ref<HTMLInputElement>();
const assetPickerVisible = ref(false);
const assetPickerKind = ref<"image" | "audio">("image");
const assetImporting = ref(false);
const libraryPicked = ref<{ name: string; path: string }[]>([]);
const voiceModelKey = ref("");
const voiceId = ref("");
const playingIntroId = ref("");
let introAudio: HTMLAudioElement | undefined;
const form = reactive({ name: "", category: "", tags: [] as string[], description: "", prompt: "" });
const editingCharacter = computed(() => characters.value.find(character => character.id === editingId.value));
const busy = computed(() => saving.value || !!uploading.value || synthesizing.value || updatingCover.value || assetImporting.value);
const imageAssetAccept = "image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif";
const audioAssetAccept = "audio/mpeg,audio/wav,audio/mp4,audio/ogg,audio/opus,audio/aac,audio/flac";
const assetPickerAccept = computed(() => assetPickerKind.value === "image" ? imageAssetAccept : audioAssetAccept);
const librarySelectionOrder = computed(() => new Map(libraryPicked.value.map((asset, index) => [asset.path, index + 1])));
const categoryOptions = computed(() => [...new Set(characters.value.map(character => character.category.trim()).filter(Boolean))]
  .sort((left, right) => left.localeCompare(right, "zh-CN", { numeric: true })));
const tagOptions = computed(() => [...new Set(characters.value.flatMap(character => character.tags ?? []))]
  .sort((left, right) => left.localeCompare(right, "zh-CN", { numeric: true })));
function matchesCategory(character: CharacterEntry) {
  const category = character.category.trim();
  return categoryFilter.value === "__all__"
    || (categoryFilter.value === "__uncategorized__" ? !category : category === categoryFilter.value);
}
const categoryFilters = computed(() => {
  const categories = characters.value.map(character => character.category.trim());
  const filters = [{ value: "__all__", label: "全部" }, ...categoryOptions.value.map(category => ({ value: category, label: category }))];
  if (categories.some(category => !category)) filters.push({ value: "__uncategorized__", label: "未分类" });
  return filters;
});
const tagFilters = computed(() => {
  const pool = characters.value.filter(matchesCategory);
  const tags = [...new Set(pool.flatMap(character => character.tags ?? []))]
    .sort((left, right) => left.localeCompare(right, "zh-CN", { numeric: true }));
  const filters = [{ value: "__all__", label: "全部" }, ...tags.map(tag => ({ value: tag, label: tag }))];
  if (pool.some(character => !(character.tags?.length))) filters.push({ value: "__untagged__", label: "无标签" });
  return filters;
});
const showTagFilters = computed(() => tagFilters.value.some(item => item.value !== "__all__" && item.value !== "__untagged__"));
const filteredCharacters = computed(() => {
  const query = searchQuery.value.trim().toLocaleLowerCase();
  return characters.value.filter(character => {
    if (!matchesCategory(character)) return false;
    const tags = character.tags ?? [];
    if (tagFilter.value !== "__all__" && (tagFilter.value === "__untagged__" ? tags.length > 0 : !tags.includes(tagFilter.value))) return false;
    if (!query) return true;
    return `${character.name} ${character.category} ${tags.join(" ")} ${character.description} ${character.prompt}`.toLocaleLowerCase().includes(query);
  });
});
const mainImagePath = computed(() => editingCharacter.value ? characterCover(editingCharacter.value) : undefined);
const orderedVoices = computed(() => editingCharacter.value ? sortedCharacterVoices(editingCharacter.value) : []);
const introVoicePath = computed(() => editingCharacter.value?.introVoice);
const selectedAudioModel = computed(() => characterAudioModels.value.find(model => audioModelKey(model) === voiceModelKey.value));
const voiceOptions = computed(() => {
  const seen = new Set<string>();
  return (selectedAudioModel.value?.voices ?? []).filter(option => {
    if (seen.has(option.voice)) return false;
    seen.add(option.voice);
    return true;
  });
});
const introPreviewText = computed(() => form.name.trim()
  ? characterIntroText({ name: form.name, description: form.description, prompt: form.prompt }) : "");
const introStale = computed(() => !!introVoicePath.value
  && (editingCharacter.value?.introVoiceText ?? "") !== introPreviewText.value);
const canSynthesize = computed(() => !!editingCharacter.value && !!selectedAudioModel.value
  && !!form.name.trim() && !!(form.description.trim() || form.prompt.trim()) && !busy.value);

watch(() => props.active, active => {
  if (active) void refresh();
}, { immediate: true });
watch(categoryFilters, filters => {
  if (!filters.some(item => item.value === categoryFilter.value)) categoryFilter.value = "__all__";
});
watch(tagFilters, filters => {
  if (!filters.some(item => item.value === tagFilter.value)) tagFilter.value = "__all__";
});
watch(characterAudioModels, models => {
  if (!models.length) {
    voiceModelKey.value = "";
    return;
  }
  if (!models.some(model => audioModelKey(model) === voiceModelKey.value)) {
    const preferred = models.find(model => model.voices.some(voice => voice.voice.trim())) ?? models[0]!;
    voiceModelKey.value = audioModelKey(preferred);
  }
}, { immediate: true });
watch(voiceModelKey, () => {
  const options = selectedAudioModel.value?.voices ?? [];
  const preferred = options.find(option => option.voice.trim()) ?? options[0];
  voiceId.value = preferred?.voice ?? "";
}, { flush: "sync" });
watch(voiceOptions, options => {
  if (options.some(option => option.voice === voiceId.value)) return;
  const preferred = options.find(option => option.voice.trim()) ?? options[0];
  voiceId.value = preferred?.voice ?? "";
}, { flush: "sync" });
onBeforeUnmount(() => {
  introAudio?.pause();
  introAudio = undefined;
});

function audioModelKey(model: CharacterAudioModel) {
  return JSON.stringify([model.providerId, model.modelId]);
}

function cardDescription(character: CharacterEntry) {
  return character.description || character.prompt || "暂无角色介绍";
}

async function refresh() {
  await Promise.allSettled([loadCharacters(true), loadCharacterAudioModels(true)]);
}

async function retryAudioModels() {
  try { await loadCharacterAudioModels(true); }
  catch { /* 错误显示在语音区域。 */ }
}

function openCreate() {
  editingId.value = undefined;
  form.name = "";
  form.category = "";
  form.tags = [];
  form.description = "";
  form.prompt = "";
  editorVisible.value = true;
  if (!characterAudioModelsLoaded.value) void loadCharacterAudioModels().catch(() => {});
}

function openEdit(character: CharacterEntry) {
  editingId.value = character.id;
  form.name = character.name;
  form.category = character.category;
  form.tags = [...(character.tags ?? [])];
  form.description = character.description;
  form.prompt = character.prompt;
  editorVisible.value = true;
  if (!characterAudioModelsLoaded.value) void loadCharacterAudioModels().catch(() => {});
}

function resetEditor() {
  editingId.value = undefined;
  form.name = "";
  form.category = "";
  form.tags = [];
  form.description = "";
  form.prompt = "";
  uploading.value = "";
  saving.value = false;
  synthesizing.value = false;
  updatingCover.value = false;
  assetPickerVisible.value = false;
  assetImporting.value = false;
  libraryPicked.value = [];
}

function beforeEditorClose(done: () => void) {
  if (busy.value) {
    ElMessage.warning("正在保存、上传或合成语音，请稍候");
    return;
  }
  done();
}

async function saveForm() {
  if (busy.value || !form.name.trim()) return;
  saving.value = true;
  try {
    const created = !editingId.value;
    const saved = await saveCharacter({
      id: editingId.value, name: form.name, category: form.category ?? "", tags: [...form.tags],
      description: form.description, prompt: form.prompt,
    });
    form.name = saved.name;
    form.category = saved.category;
    form.tags = [...(saved.tags ?? [])];
    form.description = saved.description;
    form.prompt = saved.prompt;
    if (created) {
      editingId.value = saved.id;
      ElMessage.success("角色已创建，可继续设置主图和语音");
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
  if (playingIntroId.value === character.id) stopIntro();
  try {
    await ElMessageBox.confirm(`确定删除角色“${character.name}”及其全部参考图和语音？删除后不可恢复，引用该角色的画布节点需要重新选择素材。`, "删除角色", {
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
  if (!editingCharacter.value || busy.value) return;
  pendingKind.value = kind;
  const input = fileInput.value;
  if (!input) return;
  input.accept = kind === "image" ? imageAssetAccept : audioAssetAccept;
  input.value = "";
  input.click();
}

function openAssetPicker(kind: "image" | "audio") {
  if (!editingCharacter.value || busy.value) return;
  assetPickerKind.value = kind;
  libraryPicked.value = [];
  assetPickerVisible.value = true;
}

function canSelectLibraryAsset(entry: { name: string; type: string }) {
  return entry.type === "file" && acceptsMediaFile(assetPickerAccept.value, { name: entry.name, type: "" });
}

function toggleLibraryAsset(entry: { name: string; path: string; type: string }) {
  if (assetImporting.value || !canSelectLibraryAsset(entry)) return;
  libraryPicked.value = libraryPicked.value.some(asset => asset.path === entry.path)
    ? libraryPicked.value.filter(asset => asset.path !== entry.path)
    : [...libraryPicked.value, { name: entry.name, path: entry.path }];
}

function beforeAssetPickerClose(done: () => void) {
  if (assetImporting.value) {
    ElMessage.warning("正在从素材库添加素材，请稍候");
    return;
  }
  done();
}

async function confirmLibraryAssets() {
  const character = editingCharacter.value;
  const picks = libraryPicked.value;
  if (!character || !picks.length || assetImporting.value) return;
  assetImporting.value = true;
  try {
    await addCharacterLibraryAssets(character, assetPickerKind.value, picks.map(asset => ({
      ...asset, mimeType: getMediaMimeType({ name: asset.name, type: "" }),
    })));
    ElMessage.success(assetPickerKind.value === "image" ? `已从素材库添加 ${picks.length} 张参考图` : `已从素材库添加 ${picks.length} 条音色`);
    libraryPicked.value = [];
    assetPickerVisible.value = false;
  } catch (error) {
    ElMessage.error(characterErrorMessage(error, "从素材库添加素材失败"));
  } finally {
    assetImporting.value = false;
  }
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

async function makeCover(asset: CharacterAsset) {
  const character = editingCharacter.value;
  if (!character || busy.value || mainImagePath.value === asset.path) return;
  updatingCover.value = true;
  try {
    await saveCharacter({ id: character.id, name: character.name, cover: asset.path });
    ElMessage.success("已设为主图");
  } catch (error) {
    ElMessage.error(characterErrorMessage(error, "设置主图失败"));
  } finally {
    updatingCover.value = false;
  }
}

async function deleteAsset(asset: CharacterAsset) {
  if (!editingId.value || busy.value) return;
  try {
    await ElMessageBox.confirm(`确定删除“${characterAssetLabel(asset.name)}”？`, "删除角色素材", {
      type: "warning", confirmButtonText: "删除", cancelButtonText: "取消",
    });
    if (asset.path === introVoicePath.value && playingIntroId.value === editingId.value) stopIntro();
    await removeCharacterAsset(editingId.value, asset.path);
    ElMessage.success("素材已删除");
  } catch (error) {
    if (error === "cancel" || error === "close") return;
    ElMessage.error(characterErrorMessage(error, "删除角色素材失败"));
  }
}

function voiceDisplayName(asset: CharacterAsset) {
  return asset.path === introVoicePath.value ? "自我介绍" : characterAssetLabel(asset.name);
}

async function synthesizeVoice() {
  const character = editingCharacter.value;
  const model = selectedAudioModel.value;
  if (!character || !model || !canSynthesize.value) return;
  synthesizing.value = true;
  try {
    const saved = await saveCharacter({
      id: character.id, name: form.name, category: form.category ?? "", tags: [...form.tags],
      description: form.description, prompt: form.prompt,
    });
    form.name = saved.name;
    form.category = saved.category;
    form.tags = [...(saved.tags ?? [])];
    form.description = saved.description;
    form.prompt = saved.prompt;
    await generateCharacterVoice(saved.id, {
      providerId: model.providerId, modelId: model.modelId, voice: voiceId.value.trim() || undefined,
    });
    ElMessage.success("已合成介绍语音");
  } catch (error) {
    ElMessage.error(characterErrorMessage(error, "合成角色语音失败"));
  } finally {
    synthesizing.value = false;
  }
}

function stopIntro() {
  introAudio?.pause();
  introAudio = undefined;
  playingIntroId.value = "";
}

async function toggleIntro(character: CharacterEntry) {
  if (!character.introVoice) return;
  if (playingIntroId.value === character.id) {
    stopIntro();
    return;
  }
  stopIntro();
  const audio = new Audio(assetUrl(character.introVoice));
  introAudio = audio;
  playingIntroId.value = character.id;
  audio.onended = () => { if (introAudio === audio) stopIntro(); };
  audio.onerror = () => {
    if (introAudio !== audio) return;
    stopIntro();
    ElMessage.error("自我介绍音频读取失败");
  };
  try {
    await audio.play();
  } catch {
    if (introAudio === audio) {
      stopIntro();
      ElMessage.error("无法播放自我介绍音频");
    }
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
  margin-bottom: 12px;

  .searchInput { width: min(360px, 100%); }
  .characterCount { color: var(--el-text-color-secondary); font-size: 13px; white-space: nowrap; }
}

.categoryFilters {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 16px;

  .categoryChip {
    padding: 4px 12px;
    border: 1px solid var(--el-border-color);
    border-radius: 999px;
    background: transparent;
    color: var(--el-text-color-regular);
    font: inherit;
    font-size: 12px;
    line-height: 1.5;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;

    &:hover { background: var(--el-fill-color-light); color: var(--el-text-color-primary); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
    &.active { border-color: var(--el-color-primary-light-5); background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
  }
}

.categoryFilters + .tagFilters { margin-top: -8px; }
.tagFilters { align-items: center; }
.tagFilterLabel { padding-left: 2px; color: var(--el-text-color-secondary); font-size: 12px; }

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
  .emptyIcon { display: grid; place-items: center; width: 72px; height: 72px; margin-bottom: 14px; border-radius: 50%; background: var(--el-fill-color-light); color: var(--el-text-color-secondary); }
  h3 { margin: 0 0 6px; color: var(--el-text-color-primary); font-size: 16px; font-weight: 600; }
  p { margin: 0 0 18px; font-size: 13px; line-height: 1.7; }
}

.characterGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(330px, 1fr));
  gap: 16px;
}

.characterCard {
  display: flex;
  align-items: stretch;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-base);
  background: var(--el-bg-color-overlay);

  .cardCover {
    position: relative;
    display: grid;
    place-items: center;
    flex: 0 0 112px;
    width: 112px;
    min-height: 152px;
    padding: 0;
    border: 0;
    border-right: 1px solid var(--el-border-color-lighter);
    background: var(--el-fill-color-light);
    color: var(--el-text-color-secondary);
    cursor: pointer;

    &:hover { filter: brightness(.96); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
  }
  .coverImage { width: 100%; height: 100%; min-height: 152px; }
  .coverFallback { display: grid; place-items: center; width: 100%; height: 100%; min-height: 152px; }

  .cardContent { display: flex; flex: 1; flex-direction: column; min-width: 0; padding: 12px 12px 6px; }
  .cardTitleRow { display: flex; align-items: center; gap: 8px; min-width: 0; margin-bottom: 6px; }
  .cardTitleRow h3 { min-width: 0; margin: 0; overflow: hidden; font-size: 15px; font-weight: 600; line-height: 1.5; text-overflow: ellipsis; white-space: nowrap; }
  .categoryTag { flex-shrink: 0; max-width: 96px; overflow: hidden; padding: 1px 6px; border-radius: 4px; background: var(--el-fill-color); color: var(--el-text-color-secondary); font-size: 11px; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
  .characterDescription {
    display: -webkit-box;
    min-height: 38px;
    margin: 0 0 8px;
    overflow: hidden;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 1.6;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
  }
  .characterTags { display: flex; flex-wrap: wrap; gap: 4px; margin: -2px 0 6px; }
  .characterTag { max-width: 100%; overflow: hidden; padding: 0 6px; border-radius: 4px; background: var(--el-color-primary-light-9); color: var(--el-color-primary); font-size: 11px; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
  .characterMeta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; color: var(--el-text-color-secondary); font-size: 12px; }
  .characterMeta > span { display: inline-flex; align-items: center; gap: 4px; }
  .introButton {
    display: inline-flex; align-items: center; gap: 3px; padding: 2px 5px; border: 0; border-radius: 4px; background: transparent; color: var(--el-color-primary); font: inherit; font-size: 12px; cursor: pointer;
    &:hover { background: var(--el-color-primary-light-9); }
    &.playing { color: var(--el-color-primary); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
  }
  .cardActions { display: flex; justify-content: flex-end; gap: 2px; margin-top: auto; padding-top: 4px; :deep(.el-button) { margin: 0; } }
}

.editorBody { min-width: 0; }
.profileEditor { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 22px; align-items: start; }
.visualColumn { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.visualSectionHeader { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 24px; font-size: 13px; strong { font-weight: 600; } small { color: var(--el-text-color-secondary); font-size: 12px; } }
.visualActions { display: flex; align-items: center; gap: 2px; flex-shrink: 0; :deep(.el-button) { margin-left: 0; } }
.mainImageBox { display: grid; place-items: center; width: 100%; aspect-ratio: 3 / 4; overflow: hidden; border: 1px solid var(--el-border-color-lighter); border-radius: var(--el-border-radius-base); background: var(--el-fill-color-light); color: var(--el-text-color-secondary); }
.mainImage { display: block; width: 100%; height: 100%; }
.mainImageEmpty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; width: 100%; height: 100%; padding: 10px; border: 0; background: transparent; color: var(--el-text-color-secondary); font: inherit; font-size: 12px; line-height: 1.6; text-align: center; cursor: pointer; &:disabled { cursor: default; opacity: 0.8; } &:not(:disabled):hover { color: var(--el-color-primary); } }
.refGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; max-height: 220px; overflow-y: auto; padding-right: 4px; }
.refTile {
  position: relative; min-width: 0; overflow: hidden; border: 1px solid var(--el-border-color-lighter); border-radius: var(--el-border-radius-base); background: var(--el-fill-color-light);
  &.isCover { border-color: var(--el-color-primary); box-shadow: 0 0 0 1px var(--el-color-primary); }
  .refImage { display: block; width: 100%; aspect-ratio: 1; }
  .refName { display: block; overflow: hidden; padding: 4px 6px; color: var(--el-text-color-secondary); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
  .refActions { position: absolute; top: 2px; right: 2px; display: flex; gap: 2px; :deep(.el-button) { width: 22px; height: 22px; padding: 0; margin: 0; color: #fff; background: color-mix(in srgb, #000 58%, transparent); &:hover { background: color-mix(in srgb, #000 74%, transparent); } } }
}
.infoColumn { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.characterForm { :deep(.el-form-item__label) { padding-bottom: 4px; font-weight: 500; } :deep(.el-form-item) { margin-bottom: 14px; } }
.formRow { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; .categorySelect { width: 100%; } }
.tagSelect { width: 100%; }
.voiceSection {
  .sectionHeader { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
  .sectionText { display: flex; flex-direction: column; gap: 3px; min-width: 0; strong { font-size: 14px; } span { color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; } }
  .sectionHeader :deep(.el-button) { flex-shrink: 0; }
  .sectionActions { display: flex; align-items: center; gap: 4px; flex-shrink: 0; :deep(.el-button) { margin-left: 0; } }
  .sectionEmpty { padding: 14px 0; border: 1px dashed var(--el-border-color-lighter); border-radius: var(--el-border-radius-base); color: var(--el-text-color-secondary); font-size: 13px; text-align: center; }
}
.sectionEmpty { padding: 14px 0; border: 1px dashed var(--el-border-color-lighter); border-radius: var(--el-border-radius-base); color: var(--el-text-color-secondary); font-size: 13px; text-align: center; }
.synthPanel { display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px; padding: 10px; border: 1px solid var(--el-border-color-lighter); border-radius: var(--el-border-radius-base); background: var(--el-fill-color-lighter); }
.synthPreview { color: var(--el-text-color-primary); font-size: 12px; line-height: 1.7; overflow-wrap: anywhere; &.placeholder { color: var(--el-text-color-secondary); } }
.synthControls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; .synthSelect { width: 220px; } .voiceSelect { width: 150px; } }
.synthHint { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.6; &.errorHint { color: var(--el-color-danger); } &.warnHint { color: var(--el-color-warning); } }
.voiceList { display: flex; flex-direction: column; gap: 8px; max-height: 210px; overflow-y: auto; padding-right: 4px; }
.voiceItem {
  display: flex; align-items: center; gap: 10px; min-width: 0; padding: 8px 10px; border: 1px solid var(--el-border-color-lighter); border-radius: var(--el-border-radius-base);
  .voiceInfo { display: flex; flex: 1; align-items: flex-start; gap: 6px; min-width: 0; color: var(--el-text-color-secondary); }
  .voiceText { display: flex; flex-direction: column; gap: 2px; min-width: 0; span { overflow: hidden; font-size: 13px; text-overflow: ellipsis; white-space: nowrap; } small { display: -webkit-box; overflow: hidden; font-size: 11px; line-height: 1.5; -webkit-box-orient: vertical; -webkit-line-clamp: 2; } }
  audio { flex: 0 0 190px; width: 190px; }
}
.editorHint, .createHint { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.7; }
.fileInput { display: none; }
:global(.characterDialog .el-dialog__body) { max-height: calc(100dvh - 190px); overflow-y: auto; }
:global(.characterAssetDialog) { display: flex; flex-direction: column; height: 80dvh; max-height: calc(100dvh - var(--titleBarHeight, 0px) - 32px); overflow: hidden; }
:global(.characterAssetDialog .el-dialog__body) { display: flex; flex: 1; min-height: 0; overflow: hidden; }
.assetPickerFooter { display: flex; align-items: center; gap: 8px; span { margin-inline-end: auto; color: var(--el-text-color-secondary); } :deep(.el-button + .el-button) { margin-left: 0; } }

@media (max-width: 720px) {
  .profileEditor { grid-template-columns: 1fr; gap: 16px; }
  .visualColumn { max-width: 260px; margin-inline: auto; width: 100%; }
  .formRow { grid-template-columns: 1fr; gap: 0; }
  .voiceItem { flex-wrap: wrap; audio { flex-basis: 100%; width: 100%; margin-left: 24px; } }
}

@media (max-width: 560px) {
  .pageHeader { flex-direction: column; align-items: stretch; gap: 12px; }
  .libraryToolbar { align-items: flex-start; flex-direction: column; }
  .libraryToolbar .searchInput { width: 100%; }
  .characterGrid { grid-template-columns: 1fr; }
  .synthControls .synthSelect, .synthControls .voiceSelect { width: 100%; }
}
</style>
