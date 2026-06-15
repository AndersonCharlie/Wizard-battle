/* Replaces the Claude-artifact storage API with browser localStorage.
   Import this BEFORE App.jsx. Same semantics as the artifact:
   get() throws on missing keys, values are strings. */
window.storage = {
  async get(key) {
    const v = localStorage.getItem(key);
    if (v === null) throw new Error("Key not found: " + key);
    return { key, value: v };
  },
  async set(key, value) { localStorage.setItem(key, value); return { key, value }; },
  async delete(key) { localStorage.removeItem(key); return { key, deleted: true }; },
  async list(prefix = "") {
    return { keys: Object.keys(localStorage).filter((k) => k.startsWith(prefix)) };
  },
};
