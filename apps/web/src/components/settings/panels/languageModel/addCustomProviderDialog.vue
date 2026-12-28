<template>
  <el-dialog
    v-model="visible"
    class="providerDialog"
    :title="provider ? '编辑供应商' : '添加供应商'"
    :width="provider ? 'min(760px, calc(100vw - 32px))' : 'min(960px, calc(100vw - 32px))'"
    alignCenter
    appendToBody
    destroyOnClose
    :closeOnClickModal="false"
    :closeOnPressEscape="!saving && !builtinSaving"
    :showClose="!saving && !builtinSaving"
    @closed="resetForm">
    <el-alert v-if="!provider" class="thirdPartyNotice" title="各平台独立计费：添加后使用该平台的 API Key，在该平台充值的余额用于该平台的模型；Toonflow 官方模型使用 Toonflow 账号余额。" type="info" :closable="false" showIcon />
    <el-tabs v-if="!provider" v-model="addMode" class="providerTabs">
      <el-tab-pane label="内置供应商" name="builtin" :disabled="busy" />
      <el-tab-pane label="OpenAI 兼容 / 自定义" name="custom" :disabled="busy" />
    </el-tabs>
    <div class="providerLayout" :class="{ providerEditing: !!provider || addMode === 'custom' }">
      <aside v-if="!provider && addMode === 'builtin'" class="providerSidebar" aria-label="选择厂商">
        <button
          v-for="item in vendors"
          :key="item.id"
          class="providerItem"
          type="button"
          :title="item.description || item.name"
          :disabled="busy"
          :aria-pressed="addMode === 'builtin' && selectedProvider === item.id"
          @click="selectedProvider = item.id">
          <modelIcon :model="item.id" :size="18" />
          <span>{{ item.name }}</span>
        </button>
      </aside>
      <el-scrollbar class="providerDetails">
        <template v-if="!provider && addMode === 'builtin'">
          <section v-if="listLoading || sourceLoading || listError || sourceError || !vendors.length" class="providerContent" :aria-busy="listLoading || sourceLoading">
            <el-text v-if="listLoading || sourceLoading" type="info">正在获取…</el-text>
            <template v-else-if="listError || sourceError">
              <el-alert :title="listError || sourceError" type="error" :closable="false" showIcon />
              <el-button @click="listError ? listRefresh++ : sourceRefresh++">重试</el-button>
            </template>
            <el-text v-else type="info">暂无供应商</el-text>
          </section>
          <addProviderDialog
            v-else
            ref="builtinForm"
            v-model="visible"
            :provider="activeProvider"
            v-model:saving="builtinSaving"
            v-model:fetching="builtinFetching" />
        </template>
        <section v-else class="providerContent">
          <el-form ref="providerForm" :model="form" :rules="rules" labelPosition="top" :disabled="saving" class="customProviderForm">
            <h4 class="sectionTitle">连接配置</h4>
            <el-text class="connectionHint" type="info" size="small">只需填写 API 地址和 API 密钥，其余自动完成：自动生成供应商名称、获取模型列表、识别文本 / 图片 / 视频 / 音频模型并补齐基础能力。支持 OpenAI 官方、各类中转站及 Ollama / LM Studio / vLLM 等本地服务。</el-text>
            <template v-if="form.protocol !== 'cli'">
              <el-form-item label="API 地址" prop="apiUrl" required class="apiUrlField">
                <el-input v-model="form.apiUrl" dir="ltr" placeholder="https://api.example.com/v1（中转站填其 OpenAI 兼容基础地址）" />
                <div class="apiPresets" aria-label="常用 API 地址预设">
                  <el-button v-for="preset in providerPresets" :key="preset.label" size="small" @click="form.apiUrl = preset.apiUrl">{{ preset.label }}</el-button>
                </div>
                <el-text class="localHint" type="info" size="small">本地服务地址通常以 /v1 结尾。在平板上使用电脑的 Ollama / LM Studio / vLLM 时，请把 127.0.0.1 换成电脑的局域网 IP（例如 http://192.168.1.10:11434/v1）。</el-text>
              </el-form-item>
              <el-form-item label="API 密钥" prop="apiKey">
                <el-input v-model="form.apiKey" type="password" dir="ltr" showPassword autocomplete="off" placeholder="本地无鉴权服务可留空" />
              </el-form-item>
            </template>
            <el-text v-else class="cliMainHint" type="info" size="small">命令行协议请在下方高级设置中配置 Provider ID、显示名称与模型。</el-text>
            <details class="advancedSettings" :open="advancedOpen" @toggle="onAdvancedToggle">
              <summary>高级设置（供应商 ID、协议、请求头、模型类型与能力）</summary>
              <div class="advancedContent">
                <div class="formGrid">
                  <el-form-item label="Provider ID" prop="id"><el-input v-model="form.id" placeholder="例如 myProvider" /></el-form-item>
                  <el-form-item label="显示名称" prop="label"><el-input v-model="form.label" placeholder="供应商的显示名称" /></el-form-item>
                  <el-form-item label="API 协议" prop="protocol" required>
                    <el-select v-model="form.protocol" aria-label="API 协议">
                      <el-option v-for="protocol in protocols" :key="protocol" :label="protocolLabel(protocol)" :value="protocol" />
                    </el-select>
                  </el-form-item>
                  <el-form-item v-if="form.protocol !== 'cli'" label="视频接口风格">
                    <el-select v-model="form.videoApi" aria-label="视频接口风格">
                      <el-option label="自动识别（推荐）" value="" />
                      <el-option label="OpenAI Videos（官方标准）" value="openai" />
                      <el-option label="NewAPI / One API（/v1/videos 兼容）" value="newapi" />
                    </el-select>
                  </el-form-item>
                  <el-form-item v-if="form.protocol === 'cli'" label="命令行工具" prop="cli" required>
                    <el-select v-model="form.cli" aria-label="命令行工具">
                      <el-option v-for="item in cliAdapters" :key="item.id" :label="item.label" :value="item.id" />
                    </el-select>
                  </el-form-item>
                </div>
                <el-form-item v-if="form.protocol !== 'cli'" label="自定义请求头" prop="headers" class="requestHeaders">
                  <div class="headersEditor">
                    <div v-for="item in form.headers" :key="item.key" class="headerRow">
                      <el-input v-model="item.name" class="headerName" dir="ltr" autocomplete="off" placeholder="请求头名称" aria-label="请求头名称" />
                      <el-input v-model="item.value" type="password" dir="ltr" showPassword autocomplete="off" placeholder="请求头值（可留空）" aria-label="请求头值" />
                      <el-button text type="danger" :icon="IconTrash" aria-label="删除请求头" @click="form.headers = form.headers.filter(header => header.key !== item.key)" />
                    </div>
                    <el-button text :icon="IconPlus" @click="addRequestHeader">添加请求头</el-button>
                  </div>
                </el-form-item>
                <div class="modelHeader">
                  <el-text tag="strong">模型列表</el-text>
                  <el-button :icon="IconDownload" :loading="fetching" @click="fetchModels()">获取模型列表</el-button>
                </div>
                <el-text class="modelHint" type="info" size="small">支持文本、图片、视频、音频模型；从接口获取列表时请选择要添加的类型，媒体模型添加后可在模型行中编辑类型与能力。</el-text>
                <div class="modelList">
                  <div v-for="item in models" :key="item.key" class="modelItem">
                <div class="modelRow">
                  <el-input v-model="item.id" placeholder="模型 ID" aria-label="模型 ID" />
                  <el-input v-model="item.label" placeholder="显示名称" aria-label="模型显示名称" />
                  <div class="modelRowActions">
                    <el-button
                      v-if="isTextModel(item)"
                      text
                      :icon="expandedModels.has(item.key) ? IconChevronUp : IconChevronDown"
                      :aria-expanded="expandedModels.has(item.key)"
                      aria-label="展开模型设置"
                      @click="expandedModels.has(item.key) ? expandedModels.delete(item.key) : expandedModels.add(item.key)" />
                    <el-button
                      text
                      type="danger"
                      :icon="IconTrash"
                      aria-label="删除模型"
                      @click="models = models.filter((model) => model.key !== item.key)" />
                  </div>
                </div>
                <div class="modelMeta">
                  <el-tag size="small" type="info" effect="plain">{{ modelTypeLabel(item) }}</el-tag>
                  <el-text v-if="isMediaModel(item)" type="info" size="small">{{ mediaSummary(item) }}</el-text>
                  <el-button v-if="form.protocol !== 'cli'" text size="small" :icon="IconPencil" @click="editModelCapabilities(item)">编辑类型与能力</el-button>
                </div>
                <div v-if="isTextModel(item) && expandedModels.has(item.key)" class="modelSettings">
                  <div class="formGrid tokenSettings">
                    <el-form-item label="上下文窗口">
                      <el-input-number
                        v-model="item.contextWindow"
                        :min="1"
                        :max="Number.MAX_SAFE_INTEGER"
                        :precision="0"
                        controlsPosition="right"
                        placeholder="未设置"
                        aria-label="上下文窗口" />
                    </el-form-item>
                    <el-form-item label="最大输出 token">
                      <el-input-number
                        v-model="item.maxOutputTokens"
                        :min="1"
                        :max="Number.MAX_SAFE_INTEGER"
                        :precision="0"
                        controlsPosition="right"
                        placeholder="未设置"
                        aria-label="最大输出 token" />
                    </el-form-item>
                  </div>
                  <el-form-item class="reasoningMode" label="思考强度档位">
                    <el-select :modelValue="getReasoningMode(item)" aria-label="思考强度配置方式" @update:modelValue="setReasoningMode(item, $event)">
                      <el-option label="继承模型目录" value="inherit" />
                      <el-option label="禁用思考强度" value="disabled" />
                      <el-option label="自定义档位" value="custom" />
                    </el-select>
                  </el-form-item>
                  <div v-if="getReasoningMode(item) === 'custom'" class="reasoningSettings">
                    <div class="reasoningChoices" aria-label="支持的思考档位">
                      <el-checkbox
                        v-for="level in thinkingLevels"
                        :key="level"
                        class="reasoningChoice"
                        border
                        :modelValue="hasReasoningLevel(item, level)"
                        @update:modelValue="setReasoningLevel(item, level, !!$event)">
                        {{ thinkingLevelLabels[level] }}
                      </el-checkbox>
                    </div>
                    <el-text type="info" size="small">勾选支持的档位并填写接口值；off 可留空，不指定强度值。</el-text>
                    <div class="reasoningMappings">
                      <div v-for="level in thinkingLevels.filter(level => hasReasoningLevel(item, level))" :key="level" class="reasoningRow">
                        <div class="reasoningLevel">
                          <span>{{ thinkingLevelLabels[level] }}</span>
                          <span class="reasoningKey">{{ level }}</span>
                        </div>
                        <el-input
                          :modelValue="getReasoningValue(item, level)"
                          :placeholder="level === 'off' ? '留空使用协议默认值' : '接口值，例如 ' + level"
                          :aria-label="level + ' 接口值'"
                          @update:modelValue="setReasoningValue(item, level, $event)" />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
                <div class="manualActions">
                  <el-button class="manualAdd" :icon="IconPlus" @click="addManualModel">手动添加文本模型</el-button>
                  <el-button v-if="form.protocol !== 'cli'" class="manualAdd" :icon="IconPlus" @click="addMediaModel">添加图片 / 视频 / 音频模型</el-button>
                </div>
                <el-text v-if="form.protocol === 'cli' && cliHint" tag="p" type="info" size="small" class="cliHint">{{ cliHint }}</el-text>
              </div>
            </details>
            <el-alert v-if="formError" ref="errorAlert" :title="formError" type="error" :closable="false" showIcon />
          </el-form>
        </section>
      </el-scrollbar>
    </div>
    <template #footer>
      <el-button :disabled="saving || builtinSaving" @click="visible = false">取消</el-button>
      <el-button type="primary" :loading="primaryBusy" :disabled="!provider && addMode === 'builtin' ? !builtinForm?.canSubmit : fetching || saving" @click="submitProvider">
        {{ primaryLabel }}
      </el-button>
    </template>
  </el-dialog>
  <el-dialog v-model="resultsVisible" title="选择要添加的模型" width="min(680px, 92vw)" alignCenter appendToBody destroyOnClose>
    <div class="resultTypeRow">
      <el-text tag="label">添加为</el-text>
      <el-select v-model="fetchedModelType" :disabled="form.protocol === 'cli'" aria-label="要添加的模型类型" placeholder="请选择模型类型">
        <el-option v-for="option in modelTypeOptions" :key="option.value" :label="option.label" :value="option.value" />
      </el-select>
      <el-text v-if="fetchedModelType" type="info" size="small">{{ selectedTypeHint }}</el-text>
    </div>
    <el-input v-model="modelSearch" clearable :prefixIcon="IconSearch" placeholder="搜索模型 ID 或显示名称" aria-label="搜索模型" />
    <div class="modelResults">
      <el-auto-resizer>
        <template #default="{ height, width }">
          <el-table-v2
            :columns="resultColumns"
            :data="filteredModels"
            :width="width"
            :height="height"
            :rowHeight="38"
            :headerHeight="36"
            rowKey="id"
            fixed />
        </template>
      </el-auto-resizer>
    </div>
    <el-text type="info">{{ filteredModels.length }} 个结果，已勾选 {{ selectedIds.size }} 个</el-text>
    <template #footer>
      <el-button @click="resultsVisible = false">取消</el-button>
      <el-button type="primary" :disabled="!selectedIds.size || !fetchedModelType" @click="addSelectedModels">添加勾选的模型（{{ selectedIds.size }}）</el-button>
    </template>
  </el-dialog>
  <component :is="mediaModelEditor" v-model="mediaEditorVisible" :model="editingMediaModel" :models="mediaEditorModels" @confirmed="confirmMediaModel" />
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, h, onBeforeUnmount, reactive, ref, shallowRef, watch, type Component, type ComponentPublicInstance } from "vue";
import axios from "axios";
import { t } from "@toonflow/i18n/vue";
import { ElCheckbox, type FormInstance, type FormRules, type Column } from "element-plus";
import {
  IconPlus,
  IconDownload,
  IconTrash,
  IconPencil,
  IconChevronDown,
  IconChevronUp,
  IconSearch,
} from "@tabler/icons-vue";
import { customProviders, saveSettings, type CustomProvider, type CustomProviderModel } from "@/stores/settings";
import { useBuiltinProviders, type BuiltinLanguageProvider } from "@/lib/builtinProviders";
import { applyAutoCapabilities, inferModelType, suggestProviderIdentity } from "@/lib/modelAutoConfig";
import { modelIcon } from "@toonflow/model-icons";
import { thinkingLevels, type ThinkingLevel, type ReasoningEfforts } from "@toonflow/contracts/modelReasoning";
import type { MediaProviderModel } from "@toonflow/provider-web/types";
import addProviderDialog from "./addProviderDialog.vue";
import "@toonflow/provider-web/providerDialog.scss";

const props = defineProps<{ provider?: CustomProvider; initialMode?: "builtin" | "custom" }>();
const visible = defineModel<boolean>({ default: false });
const addMode = ref<"builtin" | "custom">("builtin");
const { vendors, selectedProvider, activeProvider, listLoading, sourceLoading, listError, sourceError, listRefresh, sourceRefresh } = useBuiltinProviders<BuiltinLanguageProvider>(
  "language", () => visible.value && !props.provider && addMode.value === "builtin",
);
const builtinForm = ref<InstanceType<typeof addProviderDialog>>();
const builtinSaving = ref(false);
const builtinFetching = ref(false);
const busy = computed(() => saving.value || fetching.value || builtinSaving.value || builtinFetching.value);
const providerForm = ref<FormInstance>();
const form = reactive({ id: "", label: "", apiUrl: "", protocol: "openai-completions", videoApi: "" as "" | "openai" | "newapi", cli: "", apiKey: "", headers: [] as { key: string; name: string; value: string }[] });
const models = ref<(CustomProviderModel & { key: string })[]>([]);
const expandedModels = ref(new Set<string>());
const advancedOpen = ref(false);
const mediaModelEditor = shallowRef<Component>();
const mediaEditorVisible = ref(false);
const editingMediaKey = ref<string>();
const editingMediaModel = ref<CustomProviderModel & { key?: string }>();
const mediaEditorModels = computed(() => models.value as unknown as MediaProviderModel[]);
const fetchedModels = shallowRef<CustomProviderModel[]>([]);
const selectedIds = ref(new Set<string>());
const modelSearch = ref("");
const fetchedModelType = ref<CustomProviderModel["type"] | "">("text");
const saving = ref(false);
const primaryBusy = computed(() => saving.value || builtinSaving.value || (!props.provider && addMode.value === "custom" && fetching.value));
const primaryLabel = computed(() => {
  if (props.provider) return "保存修改";
  if (addMode.value === "builtin") return "添加供应商";
  return form.protocol !== "cli" && models.value.length === 0 ? "自动获取并添加" : "添加供应商";
});
const thinkingLevelLabels: Record<ThinkingLevel, string> = { off: "关闭", minimal: "最小", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最高" };
const modelTypeOptions = [
  { value: "text", label: "文本模型" },
  { value: "image", label: "图片模型" },
  { value: "video", label: "视频模型" },
  { value: "audio", label: "音频模型" },
] as const;
const selectedTypeHint = computed(() => {
  if (fetchedModelType.value === "text") return "用于对话、Agent 与文本生成";
  if (fetchedModelType.value === "image") return "用于图片节点；添加后可编辑生成模式、尺寸与比例";
  if (fetchedModelType.value === "video") return "用于视频节点；添加后可编辑模式、时长、分辨率与比例";
  if (fetchedModelType.value === "audio") return "用于音频节点；添加后可编辑音色";
  return "";
});
const protocols = ["openai-completions", "openai-responses", "anthropic-messages", "cli"];
const providerPresets = [
  { label: "OpenAI 官方", apiUrl: "https://api.openai.com/v1" },
  { label: "Ollama 本地", apiUrl: "http://127.0.0.1:11434/v1" },
  { label: "LM Studio 本地", apiUrl: "http://127.0.0.1:1234/v1" },
  { label: "vLLM 本地", apiUrl: "http://127.0.0.1:8000/v1" },
];
// 命令行工具由服务端已注册的适配器决定，名称与模型 ID 写法提示按当前语言返回。
const cliAdapters = ref<{ id: string; label: string; modelHint: string }[]>([]);
const cliHint = computed(() => cliAdapters.value.find(item => item.id === form.cli)?.modelHint ?? "");
const addedIds = computed(() => new Set(models.value.map((item) => item.id.trim())));
const filteredModels = computed(() => {
  const query = modelSearch.value.trim().toLowerCase();
  return query ? fetchedModels.value.filter((item) => `${item.id} ${item.label}`.toLowerCase().includes(query)) : fetchedModels.value;
});
const resultColumns = computed<Column[]>(() => [
  {
    key: "selection",
    width: 42,
    cellRenderer: ({ rowData }) =>
      h(ElCheckbox, {
        modelValue: selectedIds.value.has(rowData.id),
        disabled: addedIds.value.has(rowData.id),
        ariaLabel: t`选择 ${rowData.id}`,
        onChange: (value: boolean | string | number) => {
          if (value) selectedIds.value.add(rowData.id);
          else selectedIds.value.delete(rowData.id);
        },
      }),
  },
  { key: "id", dataKey: "id", title: "模型 ID", width: 240, flexGrow: 1 },
  { key: "label", dataKey: "label", title: "显示名称", width: 200, flexGrow: 1 },
]);
const resultsVisible = ref(false);
const fetching = ref(false);
const formError = ref("");
const errorAlert = ref<ComponentPublicInstance>();
// 错误提示在滚动区底部，首屏常常看不到：出错时滚进可见区，免得以为点了没反应。
watch(formError, message => { if (message) errorAlert.value?.$el.scrollIntoView({ block: "nearest" }); }, { flush: "post" });
let request: AbortController | undefined;
const rules: FormRules = {
  id: [
    { required: true, message: "请输入 Provider ID", trigger: "blur" },
    { pattern: /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/, message: "仅支持字母、数字、点、下划线和短横线", trigger: "blur" },
    { max: 96, message: "Provider ID 不能超过 96 个字符", trigger: "blur" },
  ],
  label: [{ required: true, whitespace: true, message: "请输入显示名称", trigger: "blur" }],
  apiUrl: [
    {
      validator: (_rule, value, callback) => {
        try {
          const url = new URL(value);
          if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
          callback();
        } catch {
          callback(new Error("请输入有效的 HTTP API 基础地址，不包含查询参数"));
        }
      },
      trigger: "blur",
    },
  ],
  headers: [{
    validator: (_rule, _value, callback) => {
      try { getProviderHeaders(); callback(); }
      catch (error) { callback(error as Error); }
    },
    trigger: "blur",
  }],
};

watch(visible, (value) => {
  if (value) {
    addMode.value = props.provider ? "custom" : props.initialMode ?? "builtin";
    resetForm();
    if (props.provider) {
      const { models: providerModels, id, label, apiUrl, protocol, videoApi, cli, apiKey, headers } = props.provider;
      Object.assign(form, { id, label, apiUrl, protocol, videoApi: videoApi ?? "", cli: cli ?? "", apiKey });
      form.headers = Object.entries(headers ?? {}).map(([name, value]) => ({ key: crypto.randomUUID(), name, value }));
      models.value = providerModels.map((item) => ({ ...item, type: item.type ?? "text", key: crypto.randomUUID() }));
    }
  }
}, { immediate: true });
watch([visible, addMode], ([isVisible, mode]) => {
  if (isVisible && mode === "custom") return;
  request?.abort();
  request = undefined;
  fetching.value = false;
  resultsVisible.value = false;
  formError.value = "";
  providerForm.value?.clearValidate();
}, { flush: "sync" });
watch(() => visible.value && form.protocol === "cli", async (needed) => {
  if (!needed) return;
  try {
    const { data } = await axios.get("/api/ai/cliAdapters");
    if (data.code !== 200 || !Array.isArray(data.data)) throw new Error(data.message || "获取命令行工具列表失败");
    cliAdapters.value = data.data;
    if (!form.cli) form.cli = cliAdapters.value[0]?.id ?? "";
  } catch (error) {
    formError.value = axios.isAxiosError(error) ? error.response?.data?.message || "获取命令行工具列表失败" : error instanceof Error ? error.message : "获取命令行工具列表失败";
  }
}, { immediate: true });
onBeforeUnmount(() => request?.abort());
watch([() => form.id, () => form.apiUrl, () => form.protocol, () => form.cli, () => form.apiKey], () => request?.abort());
watch(() => form.headers, () => request?.abort(), { deep: true });

function resetForm() {
  advancedOpen.value = false;
  mediaEditorVisible.value = false;
  editingMediaKey.value = undefined;
  editingMediaModel.value = undefined;
  Object.assign(form, { id: "", label: "", apiUrl: "", protocol: "openai-completions", videoApi: "", cli: "", apiKey: "" });
  form.headers = [];
  models.value = [];
  expandedModels.value = new Set();
  fetchedModels.value = [];
  selectedIds.value = new Set();
  modelSearch.value = "";
  // 不预设类型，获取模型列表后由用户明确选择要添加为文本还是图片/视频/音频。
  fetchedModelType.value = "";
  formError.value = "";
}

function submitProvider() {
  if (!props.provider && addMode.value === "builtin") return builtinForm.value?.addProvider();
  if (!props.provider && addMode.value === "custom" && form.protocol !== "cli" && !models.value.length) return autoAddProvider();
  return addProvider();
}

function onAdvancedToggle(event: Event) {
  advancedOpen.value = (event.target as HTMLDetailsElement).open;
}

function addRequestHeader() {
  form.headers.push({ key: crypto.randomUUID(), name: "", value: "" });
}

function protocolLabel(protocol: string) {
  if (protocol === "openai-completions") return "OpenAI Chat Completions（常用）";
  if (protocol === "openai-responses") return "OpenAI Responses";
  if (protocol === "anthropic-messages") return "Anthropic Messages";
  if (protocol === "cli") return "命令行 CLI";
  return protocol;
}

function isTextModel(model: CustomProviderModel) {
  return (model.type ?? "text") === "text";
}

function isMediaModel(model: CustomProviderModel) {
  return model.type === "image" || model.type === "video" || model.type === "audio";
}

function modelTypeLabel(model: CustomProviderModel) {
  if (model.type === "image") return "图片";
  if (model.type === "video") return "视频";
  if (model.type === "audio") return "音频";
  return "文本";
}

function mediaSummary(model: CustomProviderModel) {
  if (model.type === "image") {
    const sizes = model.imageSizes?.length ? `尺寸：${model.imageSizes.join(" / ")}` : "";
    return sizes || "在编辑中设置图片模式与尺寸";
  }
  if (model.type === "video") {
    const durations = model.durationResolutionMap?.flatMap(row => row.duration) ?? [];
    return durations.length ? `可用时长：${[...new Set(durations)].join(" / ")} 秒` : "在编辑中设置视频时长与分辨率";
  }
  if (model.type === "audio") return model.voices?.length ? `音色：${model.voices.length} 个` : "在编辑中填写可用音色";
  return "";
}

function getProviderHeaders() {
  const entries: [string, string][] = [];
  const names = new Set<string>();
  for (const item of form.headers) {
    const name = item.name.trim();
    if (!name && /^[\t ]*$/.test(item.value)) continue;
    if (!name) throw new Error("请输入请求头名称");
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) throw new Error("请求头名称只能包含字母、数字和 HTTP 标记字符");
    if (names.has(name.toLowerCase())) throw new Error("请求头名称不能重复（不区分大小写）");
    if (!/^[\t\x20-\x7e\x80-\xff]*$/.test(item.value)) throw new Error("请求头值不能包含控制字符、换行或非 Latin1 字符");
    names.add(name.toLowerCase());
    entries.push([name, item.value]);
  }
  return entries.length ? Object.fromEntries(entries) : undefined;
}

async function fetchModels() {
  if (saving.value || fetching.value || !visible.value || addMode.value !== "custom") return;
  fetching.value = true;
  formError.value = "";
  const controller = new AbortController();
  request = controller;
  try {
    const cli = form.protocol === "cli";
    if (!(await providerForm.value?.validateField(cli ? ["cli"] : ["apiUrl", "headers"]).catch(() => false)) || controller.signal.aborted) return;
    // cli 需要启动命令行并逐个读取模型的推理档位，冷启动可能要十几秒。
    const { data } = cli
      ? await axios.post("/api/providers/cliModels", { cli: form.cli }, { signal: controller.signal, timeout: 120000 })
      : await axios.post(
        "/api/providers/models",
        { apiUrl: form.apiUrl.trim(), protocol: form.protocol, apiKey: form.apiKey.trim(), headers: getProviderHeaders() },
        { signal: controller.signal, timeout: 35000 }
      );
    if (controller.signal.aborted) return;
    if (data.code !== 200 || !Array.isArray(data.data)) throw new Error(data.message || "获取模型列表失败");
    fetchedModels.value = data.data;
    selectedIds.value = new Set();
    modelSearch.value = "";
    if (cli) fetchedModelType.value = "text";
    resultsVisible.value = true;
  } catch (error) {
    if (!controller.signal.aborted) {
      formError.value = axios.isAxiosError(error)
        ? error.response?.data?.message || "获取模型列表失败，请检查连接配置"
        : error instanceof Error
        ? error.message
        : "获取模型列表失败";
    }
  } finally {
    if (request === controller) {
      request = undefined;
      fetching.value = false;
    }
  }
}

function addSelectedModels() {
  const type = form.protocol === "cli" ? "text" : fetchedModelType.value;
  if (!type) return;
  const added = new Set(addedIds.value);
  for (const item of fetchedModels.value) {
    if (selectedIds.value.has(item.id) && !added.has(item.id)) {
      const model: CustomProviderModel & { key: string } = { ...item, type, key: crypto.randomUUID() };
      applyAutoCapabilities(model);
      models.value.push(model);
      added.add(item.id);
    }
  }
  resultsVisible.value = false;
}

async function autoAddProvider() {
  if (saving.value || fetching.value) return;
  formError.value = "";
  const identity = suggestProviderIdentity(form.apiUrl, customProviders.value.map(provider => provider.id));
  if (!form.id.trim()) form.id = identity.id;
  if (!form.label.trim()) form.label = identity.label;
  if (!(await providerForm.value?.validate().catch(() => false))) return;
  const controller = new AbortController();
  request = controller;
  fetching.value = true;
  try {
    const { data } = await axios.post<{
      code: number;
      data?: (Partial<CustomProviderModel> & { id?: string; label?: string; type?: string })[];
      message?: string;
    }>(
      "/api/providers/models",
      { apiUrl: form.apiUrl.trim(), protocol: form.protocol, apiKey: form.apiKey.trim(), headers: getProviderHeaders() },
      { signal: controller.signal, timeout: 45000 },
    );
    if (controller.signal.aborted) return;
    if (data.code !== 200 || !Array.isArray(data.data)) throw new Error(data.message || "获取模型列表失败");
    const added = new Set(addedIds.value);
    let count = 0;
    for (const item of data.data) {
      const id = typeof item.id === "string" ? item.id.trim() : "";
      if (!id || added.has(id)) continue;
      const rawType = item.type;
      const type = rawType === "text" || rawType === "image" || rawType === "video" || rawType === "audio" ? rawType : inferModelType(id);
      if (type === "skip") continue;
      const model: CustomProviderModel & { key: string } = {
        ...item, id, label: item.label?.trim() || id, type, key: crypto.randomUUID(),
      } as CustomProviderModel & { key: string };
      applyAutoCapabilities(model);
      models.value.push(model);
      added.add(id);
      count++;
    }
    if (!count) throw new Error("未获取到可用的文本、图片、视频或音频模型，请检查 API 地址和密钥，或在高级设置中手动添加模型");
  } catch (error) {
    if (!controller.signal.aborted) {
      formError.value = axios.isAxiosError(error)
        ? error.response?.data?.message || "自动获取模型失败，请检查 API 地址和密钥"
        : error instanceof Error ? error.message : "自动获取模型失败";
    }
    return;
  } finally {
    if (request === controller) {
      request = undefined;
      fetching.value = false;
    }
  }
  await addProvider();
}

function addManualModel() {
  const key = crypto.randomUUID();
  models.value.push({ key, id: "", label: "", type: "text" });
}

function editModelCapabilities(item: CustomProviderModel & { key: string }) {
  mediaModelEditor.value ??= defineAsyncComponent(() => import("@toonflow/provider-web/modelEditor"));
  editingMediaKey.value = item.key;
  editingMediaModel.value = item;
  mediaEditorVisible.value = true;
}

function addMediaModel() {
  mediaModelEditor.value ??= defineAsyncComponent(() => import("@toonflow/provider-web/modelEditor"));
  editingMediaKey.value = undefined;
  editingMediaModel.value = undefined;
  mediaEditorVisible.value = true;
}

function confirmMediaModel(model: MediaProviderModel) {
  const key = editingMediaKey.value ?? crypto.randomUUID();
  const index = models.value.findIndex(item => item.key === editingMediaKey.value);
  const next = { ...model, type: model.type ?? "text", key } as CustomProviderModel & { key: string };
  if (index >= 0) models.value.splice(index, 1, next);
  else {
    applyAutoCapabilities(next);
    models.value.push(next);
  }
  mediaEditorVisible.value = false;
}

function getReasoningMode(model: CustomProviderModel) {
  return model.reasoningEfforts === undefined ? "inherit" : model.reasoningEfforts === false ? "disabled" : "custom";
}

function setReasoningMode(model: CustomProviderModel, mode: string) {
  model.reasoningEfforts = mode === "inherit" ? undefined : mode === "disabled" ? false : {};
}

function hasReasoningLevel(model: CustomProviderModel, level: ThinkingLevel) {
  return !!model.reasoningEfforts && Object.hasOwn(model.reasoningEfforts, level);
}

function getReasoningValue(model: CustomProviderModel, level: ThinkingLevel) {
  return model.reasoningEfforts && model.reasoningEfforts[level] || "";
}

function setReasoningLevel(model: CustomProviderModel, level: ThinkingLevel, enabled: boolean) {
  const efforts = { ...(model.reasoningEfforts || {}) };
  if (enabled) efforts[level] = level === "off" ? null : level;
  else delete efforts[level];
  model.reasoningEfforts = efforts;
}

function setReasoningValue(model: CustomProviderModel, level: ThinkingLevel, value: string) {
  model.reasoningEfforts = { ...(model.reasoningEfforts || {}), [level]: level === "off" && !value ? null : value };
}

async function addProvider() {
  if (fetching.value) return;
  formError.value = "";
  if (saving.value || !(await providerForm.value?.validate().catch(() => false))) return;
  if (!visible.value || addMode.value !== "custom") return;
  if (form.id.toLowerCase() === "toonflow") {
    formError.value = "toonflow 为账号供应商保留 ID，请使用其他 ID";
    return;
  }
  const providerId = props.provider?.id;
  const ids = models.value.map((item) => item.id.trim());
  if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
    formError.value = "模型 ID 不能为空或重复";
    return;
  }
  if (
    models.value.some((item) =>
      isTextModel(item) && [item.contextWindow, item.maxOutputTokens].some((value) => value != null && (!Number.isSafeInteger(value) || value < 1))
    )
  ) {
    formError.value = "token 限制必须为正整数或留空";
    return;
  }
  for (const item of models.value) {
    if (!isTextModel(item)) continue;
    const efforts = item.reasoningEfforts;
    if (!efforts) continue;
    if (!Object.keys(efforts).some(level => level !== "off")) {
      formError.value = `${item.id} 请至少启用一个思考档位，或选择继承目录 / 禁用`;
      return;
    }
    if (Object.entries(efforts).some(([level, value]) => !(level === "off" && value === null) && (typeof value !== "string" || !value.trim()))) {
      formError.value = `${item.id} 的思考档位接口值不能为空，只有 off 可以留空`;
      return;
    }
  }
  saving.value = true;
  try {
    // cli 协议在本机启动命令行，不保存接口地址、密钥与请求头。
    const cli = form.protocol === "cli";
    // 手动添加的 cli 模型没有声明档位时，向命令行工具读取它支持的档位；读取失败不阻止保存，运行时按不支持推理强度处理。
    const pending = cli ? models.value.filter(item => isTextModel(item) && item.reasoningEfforts === undefined) : [];
    if (pending.length) {
      try {
        const { data } = await axios.post("/api/providers/cliModels", { cli: form.cli, ids: pending.map(item => item.id.trim()) }, { timeout: 120000 });
        const efforts = new Map<string, ReasoningEfforts>(data.code === 200 && Array.isArray(data.data) ? data.data.map((item: CustomProviderModel) => [item.id, item.reasoningEfforts]) : []);
        for (const item of pending) if (efforts.has(item.id.trim())) item.reasoningEfforts = efforts.get(item.id.trim());
      } catch { /* 见上方说明 */ }
    }
    const updatedProvider = {
      ...form,
      label: form.label.trim(),
      cli: cli ? form.cli : undefined,
      apiUrl: cli ? "" : form.apiUrl.trim(),
      apiKey: cli ? "" : form.apiKey.trim(),
      headers: cli ? undefined : getProviderHeaders(),
      videoApi: cli || !form.videoApi ? undefined : form.videoApi,
      models: models.value.map(({ key, ...item }) => ({
        ...item,
        type: item.type ?? "text",
        id: item.id.trim(),
        label: item.label.trim() || item.id.trim(),
        contextWindow: item.contextWindow ?? undefined,
        maxOutputTokens: item.maxOutputTokens ?? undefined,
        reasoningEfforts: item.reasoningEfforts
          ? Object.fromEntries(Object.entries(item.reasoningEfforts).map(([level, value]) => [level, value === null ? null : value.trim()])) as ReasoningEfforts
          : item.reasoningEfforts,
      })),
    };
    if (updatedProvider.models.some(isMediaModel)) {
      try {
        const { data } = await axios.get<{ data?: { id?: string }[] }>("/api/providers/media/list");
        if (Array.isArray(data.data) && data.data.some(item => item?.id === updatedProvider.id)) {
          formError.value = "Provider ID 与已安装的 TS 媒体供应商重复，请换一个 ID";
          return;
        }
      } catch {
        // ACT: 冲突检查只是提前提示，读取已安装列表失败不阻止保存。
      }
    }
    await saveSettings(settings => {
      const existing = settings.customProviders;
      if (existing !== undefined && !Array.isArray(existing)) throw new Error("已保存的供应商配置格式不正确");
      if (existing?.some(item => typeof item?.id === "string" && item.id !== providerId && item.id.toLowerCase() === updatedProvider.id.toLowerCase())) {
        throw new Error("Provider ID 已存在");
      }
      if (providerId && !existing?.some(item => item.id === providerId)) throw new Error("供应商已不存在");
      return { customProviders: providerId
        ? existing!.map(item => item.id === providerId ? { ...item, ...updatedProvider } : item)
        : [...(existing ?? []), updatedProvider] };
    });
    visible.value = false;
  } catch (error) {
    formError.value = error instanceof Error ? error.message : "保存失败，请重试；当前填写的内容已保留";
  } finally {
    saving.value = false;
  }
}
</script>

<style lang="scss" scoped>
.customProviderForm {
  .connectionHint {
    display: block;
    margin-bottom: 12px;
    line-height: 1.6;
  }

  .cliMainHint {
    display: block;
    margin-bottom: 12px;
    line-height: 1.6;
  }

  .advancedSettings {
    margin: 16px 0 0;
    padding-top: 12px;
    border-top: 1px solid var(--el-border-color-lighter);

    summary {
      width: fit-content;
      color: var(--el-text-color-regular);
      font-size: 13px;
      line-height: 1.5;
      cursor: pointer;

      &:focus-visible {
        outline: 2px solid var(--el-color-primary);
        outline-offset: 2px;
      }
    }

    &[open] summary {
      margin-bottom: 16px;
    }
  }

  > .el-alert {
    margin-top: 16px;
  }

  .apiUrlField {
    .apiPresets {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 8px;

      .el-button {
        margin: 0;
      }
    }

    .localHint {
      display: block;
      margin-top: 6px;
      line-height: 1.5;
    }
  }

  .requestHeaders {
    .headersEditor {
      width: 100%;

      .headerRow {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr) auto;
        gap: 8px;
        margin-bottom: 8px;

        @media (max-width: 560px) {
          grid-template-columns: minmax(0, 1fr) auto;

          .headerName {
            grid-column: 1 / -1;
          }
        }
      }
    }
  }

  .formGrid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0 20px;

    .el-input-number {
      width: 100%;
    }
  }

  .modelHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 8px 0 16px;
  }

  .modelHint {
    display: block;
    margin: -8px 0 12px;
    line-height: 1.6;
  }

  .cliHint {
    margin: -8px 0 12px;
  }

  .modelList {
    .modelItem {
      padding: 8px 0;
      border-bottom: 1px solid var(--el-border-color-lighter);

      .modelRow {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
        align-items: center;
        gap: 8px;

        .modelRowActions {
          display: flex;
          align-items: center;

          .el-button {
            margin: 0;
            padding: 4px;
          }
        }
      }

      .modelMeta {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px 8px;
        margin-top: 6px;

        .el-button {
          height: auto;
          min-height: 24px;
          margin: 0;
          padding: 0 2px;
          font-size: 12px;
        }
      }

      .modelSettings {
        display: grid;
        gap: 16px;
        margin-top: 12px;
        padding: 16px;
        border-radius: var(--el-border-radius-base);
        background: var(--el-fill-color-light);

        .tokenSettings {
          .el-form-item {
            margin-bottom: 0;
          }
        }

        .reasoningMode {
          margin-bottom: 0;
        }

        .reasoningSettings {
          display: grid;
          gap: 12px;

          .reasoningChoices {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(72px, 1fr));
            gap: 8px;

            .reasoningChoice {
              display: flex;
              justify-content: center;
              height: 32px;
              margin: 0;
              padding: 0 8px;
              background: var(--el-bg-color);
              border-color: var(--el-border-color);

              &.is-checked {
                border-color: var(--el-color-primary);
                background: var(--el-color-primary-light-9);
              }
            }
          }

          .reasoningMappings {
            display: grid;
            gap: 8px;

            .reasoningRow {
              display: grid;
              grid-template-columns: 112px minmax(0, 1fr);
              align-items: center;
              gap: 12px;

              .reasoningLevel {
                display: flex;
                align-items: center;
                gap: 8px;
                color: var(--el-text-color-primary);
                font-size: 13px;

                .reasoningKey {
                  color: var(--el-text-color-secondary);
                  font-size: 12px;
                }
              }

              @media (max-width: 420px) {
                grid-template-columns: minmax(0, 1fr);
                gap: 6px;
              }
            }
          }
        }
      }
    }
  }

  .manualActions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 16px 0;

    .manualAdd {
      margin: 0;
    }
  }

  @media (max-width: 560px) {
    .formGrid {
      grid-template-columns: 1fr;
    }

    .modelList .modelItem .modelRow {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);

      .modelRowActions {
        grid-column: 1 / -1;
        justify-content: flex-end;
      }
    }
  }
}
.modelResults {
  height: min(420px, 55dvh);
  margin: 12px 0;
}
.resultTypeRow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-bottom: 12px;

  .el-select {
    width: 140px;
  }
}
</style>
