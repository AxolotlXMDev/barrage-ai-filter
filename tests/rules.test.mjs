import assert from "node:assert/strict";
import test from "node:test";
import {
  charLength,
  compileRules,
  evaluateCompiledRules,
  evaluateRules,
  matchRule,
} from "../src/core/rules.ts";

test("charLength counts Unicode code points after trim", () => {
  assert.equal(charLength("  😀👍  "), 2);
  assert.equal(charLength("hello"), 5);
});

test("evaluateRules short-circuits default rules before active rules", () => {
  const defaultRules = [
    {
      id: "d1",
      enabled: true,
      type: "regex",
      pattern: "^打卡$",
      flags: "",
      action: "force_hide",
    },
    {
      id: "d2",
      enabled: false,
      type: "regex",
      pattern: "禁用",
      flags: "",
      action: "force_hide",
    },
    {
      id: "d3",
      enabled: true,
      type: "regex",
      pattern: "白名单",
      flags: "",
      action: "decide",
    },
  ];
  const activeRules = [
    {
      id: "a1",
      enabled: true,
      type: "regex",
      pattern: "打卡|白名单",
      flags: "",
      action: "force_show",
    },
    {
      id: "a2",
      enabled: true,
      type: "length",
      min: 1,
      max: 2,
      action: "force_hide",
    },
  ];

  // default 命中 force_hide，短路不走 active
  assert.deepEqual(evaluateRules("打卡", defaultRules, activeRules, false), {
    action: "force_hide",
    matchedRuleId: "d1",
  });

  // default 的 decide 也立刻短路，不继续执行 active 的 force_show
  assert.deepEqual(evaluateRules("白名单测试", defaultRules, activeRules, false), {
    action: "decide",
    matchedRuleId: "d3",
  });

  // default 禁用的规则跳过
  assert.deepEqual(evaluateRules("禁用测试词", defaultRules, activeRules, false), {
    action: "decide",
    matchedRuleId: null,
  });

  // active 长度规则命中
  assert.deepEqual(evaluateRules("哈哈", defaultRules, activeRules, false), {
    action: "force_hide",
    matchedRuleId: "a2",
  });

  // 当激活配置为 default 本身时，不重复跑 activeRules
  assert.deepEqual(evaluateRules("哈哈", defaultRules, defaultRules, true), {
    action: "decide",
    matchedRuleId: null,
  });
});

test("matchRule handles g flag deterministically and ignores invalid regex", () => {
  const globalRegexRule = {
    id: "r1",
    enabled: true,
    type: "regex",
    pattern: "abc",
    flags: "gi",
    action: "force_hide",
  };
  assert.equal(matchRule("ABC", globalRegexRule), true);
  assert.equal(matchRule("ABC", globalRegexRule), true);

  const invalidRule = {
    id: "r2",
    enabled: true,
    type: "regex",
    pattern: "[unclosed",
    flags: "",
    action: "force_hide",
  };
  assert.equal(matchRule("anything", invalidRule), false);
});

test("compileRules and evaluateCompiledRules match evaluateRules and skip invalid/disabled rules", () => {
  const defaultRules = [
    { id: "bad", enabled: true, type: "regex", pattern: "[unclosed", flags: "", action: "force_hide" },
    { id: "off", enabled: false, type: "regex", pattern: "跳过", flags: "", action: "force_hide" },
    { id: "d1", enabled: true, type: "regex", pattern: "^打卡$", flags: "i", action: "force_hide" },
  ];
  const activeRules = [
    { id: "a1", enabled: true, type: "length", min: 1, max: 2, action: "force_show" },
  ];
  const compiledDef = compileRules(defaultRules);
  const compiledAct = compileRules(activeRules);
  assert.equal(compiledDef.length, 1);
  assert.equal(compiledAct.length, 1);

  assert.deepEqual(evaluateCompiledRules("打卡", compiledDef, compiledAct, false), {
    action: "force_hide",
    matchedRuleId: "d1",
  });
  assert.deepEqual(evaluateCompiledRules("哈哈", compiledDef, compiledAct, false), {
    action: "force_show",
    matchedRuleId: "a1",
  });
  assert.deepEqual(evaluateCompiledRules("跳过测试", compiledDef, compiledAct, false), {
    action: "decide",
    matchedRuleId: null,
  });
});
