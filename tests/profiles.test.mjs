import assert from "node:assert/strict";
import test from "node:test";
import {
  createDefaultProfile,
  createEmptyProfile,
  DEFAULT_PROFILE_ID,
  exportProfilesToJson,
  mergeImportedProfiles,
  parseImportedProfiles,
  resolveProfile,
} from "../src/core/profiles.ts";

test("resolveProfile inherits empty and null fields from default", () => {
  const def = createDefaultProfile();
  def.apiKey = "sk-default";
  def.model = "jev-pro";
  def.hideThreshold = 0.65;
  def.replaceMode = "replace";
  def.replaceText = "[masked]";
  def.inputPricePerMillion = 1.5;
  def.currency = "CNY";
  def.dynamicWindowSeconds = 30;

  const child = createEmptyProfile("p1", "Custom");
  child.model = "jev-lite";
  const resolved = resolveProfile(child, def);

  assert.equal(resolved.model, "jev-lite");
  assert.equal(resolved.baseUrl, def.baseUrl);
  assert.equal(resolved.apiKey, "sk-default");
  assert.equal(resolved.hideThreshold, 0.65);
  assert.equal(resolved.replaceMode, "replace");
  assert.equal(resolved.replaceText, "[masked]");
  assert.equal(resolved.inputPricePerMillion, 1.5);
  assert.equal(resolved.currency, "CNY");
  assert.equal(resolved.dynamicWindowSeconds, 30);
});

test("resolveProfile distinguishes inherit vs explicit hide vs replace", () => {
  const def = createDefaultProfile();
  def.replaceMode = "replace";
  def.replaceText = "<已屏蔽>";

  const childHide = createEmptyProfile("p-hide", "Hide");
  childHide.replaceMode = "hide";
  const resolvedHide = resolveProfile(childHide, def);
  assert.equal(resolvedHide.replaceMode, "hide");
  assert.equal(resolvedHide.replaceText, "");

  const childReplace = createEmptyProfile("p-rep", "Replace");
  childReplace.replaceMode = "replace";
  childReplace.replaceText = "***";
  const resolvedReplace = resolveProfile(childReplace, def);
  assert.equal(resolvedReplace.replaceMode, "replace");
  assert.equal(resolvedReplace.replaceText, "***");
});

test("exportProfilesToJson strips apiKey unless includeApiKey is true", () => {
  const def = createDefaultProfile();
  def.apiKey = "secret-key";

  const withoutKey = parseImportedProfiles(
    exportProfilesToJson([def], { includeApiKey: false }),
  );
  assert.equal(withoutKey[0].apiKey, "");

  const withKey = parseImportedProfiles(
    exportProfilesToJson([def], { includeApiKey: true }),
  );
  assert.equal(withKey[0].apiKey, "secret-key");
});

test("mergeImportedProfiles handles overwrite, copy, and preserves default", () => {
  const def = createDefaultProfile();
  const p1 = createEmptyProfile("p1", "Work");
  p1.model = "old-model";

  const impDef = createDefaultProfile();
  impDef.model = "new-default";
  const impP1 = createEmptyProfile("p1", "Work");
  impP1.model = "new-model";

  const overwritten = mergeImportedProfiles([def, p1], [impDef, impP1], "overwrite");
  assert.equal(overwritten.length, 2);
  assert.equal(overwritten[0].id, DEFAULT_PROFILE_ID);
  assert.equal(overwritten[0].model, "new-default");
  assert.equal(overwritten[1].model, "new-model");

  const copied = mergeImportedProfiles([def, p1], [impP1], "copy");
  assert.equal(copied.length, 3);
  assert.equal(copied[1].model, "old-model");
  assert.equal(copied[2].name, "Work (导入)");
});
