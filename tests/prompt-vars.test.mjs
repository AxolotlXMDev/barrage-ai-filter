import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultProfile, resolveDefaultProfile } from "../src/core/profiles.ts";
import { applyPromptVariables, renderPromptTemplate } from "../src/core/prompt-vars.ts";

test("renderPromptTemplate interpolates video metadata variables and aliases", () => {
  const tpl =
    "标题:${video_name} 别名:${ vedio_name } UP:${up_name} 分P:${video_part} 标签:${video_tags} 时长:${video_duration} 未知:${unknown_var}";
  const rendered = renderPromptTemplate(tpl, {
    title: "测试视频_哔哩哔哩_bilibili",
    upName: "某UP主",
    part: "P2 下集",
    tags: ["动画", "杂谈", "动画"],
    duration: 125,
  });
  assert.equal(
    rendered,
    "标题:测试视频 别名:测试视频 UP:某UP主 分P:P2 下集 标签:动画、杂谈 时长:02:05 未知:${unknown_var}",
  );
});

test("renderPromptTemplate truncates long description and handles empty context", () => {
  const longDesc = "a".repeat(350);
  const renderedDesc = renderPromptTemplate("${video_desc}", { desc: longDesc });
  assert.equal(renderedDesc.length, 301);
  assert.ok(renderedDesc.endsWith("…"));

  const emptyRendered = renderPromptTemplate(
    "视频:${video_name}|UP:${up_name}|简介:${video_desc}|标签:${video_tags}|时长:${video_duration}",
  );
  assert.equal(emptyRendered, "视频:|UP:|简介:|标签:|时长:");
});

test("applyPromptVariables renders both systemPrompt and question without mutating original", () => {
  const base = resolveDefaultProfile(createDefaultProfile());
  base.systemPrompt = "正在观看《${video_name}》（UP主：${up_name}）";
  base.question = "在《${vedio_name}》中是否剧透？";

  const applied = applyPromptVariables(base, {
    title: "命运石之门 第1话",
    upName: "官方番剧",
  });

  assert.equal(applied.systemPrompt, "正在观看《命运石之门 第1话》（UP主：官方番剧）");
  assert.equal(applied.question, "在《命运石之门 第1话》中是否剧透？");
  assert.equal(base.systemPrompt, "正在观看《${video_name}》（UP主：${up_name}）");
});
