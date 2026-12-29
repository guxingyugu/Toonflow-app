import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({
  id: z.uuid("角色 ID 无效"),
  providerId: z.string().min(1).max(96),
  modelId: z.string().trim().min(1).max(256),
  voice: z.string().trim().min(1).max(256).optional(),
}), async (req, res) => {
  const controller = new AbortController();
  const close = () => controller.abort();
  res.once("close", close);
  req.once("aborted", close);
  try {
    const character = await u.characters.generateCharacterVoice({
      id: req.body.id, providerId: req.body.providerId, modelId: req.body.modelId, voice: req.body.voice,
    }, controller.signal);
    if (!res.destroyed) res.json(success(character, "已合成介绍语音"));
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    res.off("close", close);
    req.off("aborted", close);
  }
});
