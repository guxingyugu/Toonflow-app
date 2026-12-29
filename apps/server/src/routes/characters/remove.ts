import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().delete("/", validateFields({ id: z.uuid("角色 ID 无效") }), async (req, res) => {
  await u.characters.removeCharacter(req.body.id);
  res.json(success());
});
