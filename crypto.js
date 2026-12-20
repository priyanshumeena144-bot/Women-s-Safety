/**
 * SafeCircle Web Security Module
 * - Real AES-256-GCM encryption via Web Crypto API
 * - PBKDF2 key derivation from private group join codes for E2E shareable location snapshots
 * - IndexedDB private vault for Audio/Video evidence blobs (stays strictly on-device)
 */
const SafeCrypto = (() => {
  const LOCAL_KEY_STORAGE = "safecircle_local_aes_key_v1";
  const DB_NAME = "safecircle_vault_db";
  const DB_VERSION = 1;
  const STORE_NAME = "evidence_blobs";

  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function bufToB64(buf) {
    const bytes = new Uint8Array(buf);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  function b64ToBuf(b64) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  function b64UrlEncode(str) {
    return btoa(unescape(encodeURIComponent(str)))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  }

  function b64UrlDecode(str) {
    let s = str.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    return decodeURIComponent(escape(atob(s)));
  }

  async function getOrCreateLocalKey() {
    if (!window.crypto || !crypto.subtle) return null;
    const saved = localStorage.getItem(LOCAL_KEY_STORAGE);
    if (saved) {
      try {
        const raw = b64ToBuf(saved);
        return await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, true, [
          "encrypt",
          "decrypt",
        ]);
      } catch {
        // regenerate if corrupted
      }
    }
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
      "encrypt",
      "decrypt",
    ]);
    const exported = await crypto.subtle.exportKey("raw", key);
    localStorage.setItem(LOCAL_KEY_STORAGE, bufToB64(exported));
    return key;
  }

  async function encryptLocal(plaintext) {
    try {
      const key = await getOrCreateLocalKey();
      if (!key) return `plain:${plaintext}`;
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(plaintext));
      return `v1:${bufToB64(iv)}:${bufToB64(ct)}`;
    } catch {
      return `plain:${plaintext}`;
    }
  }

  async function decryptLocal(payload) {
    if (!payload) return "";
    if (payload.startsWith("plain:")) return payload.slice(6);
    if (!payload.startsWith("v1:")) return payload;
    try {
      const [, ivB64, ctB64] = payload.split(":");
      const key = await getOrCreateLocalKey();
      if (!key) return "";
      const plainBuf = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: new Uint8Array(b64ToBuf(ivB64)) },
        key,
        b64ToBuf(ctB64)
      );
      return dec.decode(plainBuf);
    } catch {
      return "";
    }
  }

  async function deriveGroupKey(joinCode) {
    const clean = (joinCode || "").trim().toUpperCase();
    const baseKey = await crypto.subtle.importKey(
      "raw",
      enc.encode(`SafeCircle::${clean}`),
      { name: "PBKDF2" },
      false,
      ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: enc.encode("safecircle-e2e-salt-v1"),
        iterations: 100000,
        hash: "SHA-256",
      },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function encryptForGroup(jsonObj, joinCode) {
    const key = await deriveGroupKey(joinCode);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      enc.encode(JSON.stringify(jsonObj))
    );
    return `v1:${bufToB64(iv)}:${bufToB64(ct)}`;
  }

  async function decryptForGroup(payload, joinCode) {
    const parts = (payload || "").trim().split(":");
    if (parts.length !== 3 || parts[0] !== "v1") {
      throw new Error("Invalid encrypted payload format.");
    }
    const key = await deriveGroupKey(joinCode);
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(b64ToBuf(parts[1])) },
      key,
      b64ToBuf(parts[2])
    );
    return JSON.parse(dec.decode(pt));
  }

  async function sha256Hex(text) {
    const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  // IndexedDB Private Evidence Vault
  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveBlob(id, blob) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put({ id, blob, savedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getBlob(id) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result ? req.result.blob : null);
      req.onerror = () => reject(req.error);
    });
  }

  async function deleteBlob(id) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function clearAllBlobs() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  return {
    encryptLocal,
    decryptLocal,
    encryptForGroup,
    decryptForGroup,
    sha256Hex,
    b64UrlEncode,
    b64UrlDecode,
    saveBlob,
    getBlob,
    deleteBlob,
    clearAllBlobs,
  };
})();
