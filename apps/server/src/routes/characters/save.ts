import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const characterName = z.string().trim().min(1, "请填写角色名称").max(40, "角色名称不能超过 40 个字符")
  .refine(name => name !== "." && name !== ".." && !/[\\/\u0000-\u001f\u007f]/.test(name), "角色名称不能包含斜杠或控制字符");
const characterDescription = z.string().max(2000, "角色设定不能超过 2000 个字符");

export default Router().post("/", validateFields({
  id: z.uuid("角色 ID 无效").optional(),
  name: characterName,
  description: characterDescription.optional(),
}), async (req, res) => {
  const character = await u.characters.saveCharacter({
    id: req.body.id, name: req.body.name, description: req.body.description,
  });
  res.json(success(character, req.body.id ? "已保存" : "已创建"));
});
