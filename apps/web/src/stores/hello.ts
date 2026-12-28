import { computed } from "vue";
import { defineStore } from "pinia";
import { customProviders, saveSettings, settings } from "@/stores/settings";

export const useHelloStore = defineStore("hello", () => {
  const completed = computed(() => settings.value.helloCompleted === true);

  function isLocalApiUrl(apiUrl: string) {
    try {
      const host = new URL(apiUrl).hostname;
      return ["localhost", "127.0.0.1"].includes(host) || host.endsWith(".local")
        || host.startsWith("10.") || host.startsWith("192.168.") || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
    } catch {
      return false;
    }
  }

  async function load() {
    if (typeof settings.value.helloCompleted === "boolean") return completed.value;
    let previouslyCompleted = false;
    try {
      previouslyCompleted = JSON.parse(localStorage.getItem("toonflow.hello") ?? "null")?.completed === true;
    } catch {
      // ACT: 旧缓存不可读时仍可从已配置的模型恢复；桌面随机端口之间无法迁移 localStorage。
    }
    if (previouslyCompleted || customProviders.value.some(provider => typeof provider.apiKey === "string"
      && (provider.apiKey.trim() || isLocalApiUrl(provider.apiUrl))
      && provider.models.some(model => (model.type ?? "text") === "text")))
      await complete();
    return completed.value;
  }

  async function complete() {
    await saveSettings(() => ({ helloCompleted: true }));
  }

  async function reset() {
    await saveSettings(() => ({ helloCompleted: false }));
  }

  return { completed, load, complete, reset };
});
