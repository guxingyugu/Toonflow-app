import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const characterName = z.string().trim().min(1, "请填写角色名称").max(40, "角色名称不能超过 40 个字符")
  .refine(name => name !== "." && name !== ".." && !/[\\/\u0000-\u001f\u007f]/.test(name), "角色名称不能包含斜杠或控制字符");
const characterCategory = z.string().max(30, "角色分类不能超过 30 个字符")
  .refine(value => !/[\u0000-\u001f\u007f]/.test(value), "角色分类不能包含控制字符");
const characterTags = z.array(z.string().trim().min(1, "角色标签不能为空").max(20, "单个角色标签不能超过 20 个字符")
  .refine(value => !/[\u0000-\u001f\u007f]/.test(value), "角色标签不能包含控制字符")).max(12, "角色标签最多 12 个");
const characterDescription = z.string().max(2000, "角色介绍不能超过 2000 个字符");
const characterPrompt = z.string().max(4000, "角色提示词不能超过 4000 个字符");

export default Router().post("/", validateFields({
  id: z.uuid("角色 ID 无效").optional(),
  name: characterName,
  category: characterCategory.optional(),
  tags: characterTags.optional(),
  description: characterDescription.optional(),
  prompt: characterPrompt.optional(),
  cover: z.string().max(4096, "主图路径无效").optional(),
}), async (req, res) => {
  const character = await u.characters.saveCharacter({
    id: req.body.id, name: req.body.name, category: req.body.category, tags: req.body.tags,
    description: req.body.description, prompt: req.body.prompt, cover: req.body.cover,
  });
  res.json(success(character, req.body.id ? "已保存" : "已创建"));
});
