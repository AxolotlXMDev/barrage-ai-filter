export async function storageGet<T>(key: string, fallback: T): Promise<T> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return fallback;
  }
  const result = await chrome.storage.local.get(key);
  return Object.prototype.hasOwnProperty.call(result, key)
    ? (result[key] as T)
    : fallback;
}

export async function storageSet<T>(key: string, value: T): Promise<void> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return;
  }
  await chrome.storage.local.set({ [key]: value });
}
