import {
  getCurrentSessionId,
  getUserKeyBundlesRest,
  registerCryptoDeviceRest,
  replenishPreKeysRest,
} from "../services/securityService.js";

const DB_NAME = "chatterly-e2ee-v1";
const STORE_NAME = "device_keys";
const INITIAL_OTPK_BATCH = 16;

// In-memory decrypted plaintext cache for client-side search & instant re-render (never persisted to disk)
const decryptedTextCache = new Map();
let activeUserId = null;

export function clearDecryptedCache() {
  decryptedTextCache.clear();
  activeUserId = null;
}

export function getCachedPlaintext(messageId) {
  return decryptedTextCache.get(String(messageId)) ?? null;
}

export function cachePlaintext(messageId, plaintext) {
  if (messageId && typeof plaintext === "string") {
    decryptedTextCache.set(String(messageId), plaintext);
  }
}

export function getAllCachedPlaintexts() {
  return Array.from(decryptedTextCache.entries());
}

function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < arr.byteLength; i += 1) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function openKeyStore() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable in this browser."));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "userId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Failed to open E2EE key store."));
  });
}

async function readLocalRecord(userId) {
  const db = await openKeyStore();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(Number(userId));
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function writeLocalRecord(record) {
  const db = await openKeyStore();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(record);
    req.onsuccess = () => resolve(record);
    req.onerror = () => reject(req.error);
  });
}

async function generateECDHKeyPair() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveKey", "deriveBits"],
  );
  const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { publicJwk, privateJwk };
}

async function generateSigningKeyPair() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { publicJwk, privateJwk };
}

async function signPublicKey(signingPrivateJwk, targetPublicJwk) {
  const privKey = await crypto.subtle.importKey(
    "jwk",
    signingPrivateJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const encoded = new TextEncoder().encode(JSON.stringify(targetPublicJwk));
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privKey,
    encoded,
  );
  return bytesToBase64(new Uint8Array(sig));
}

function detectDeviceDescriptor() {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const platform = ua.includes("Windows")
    ? "Windows"
    : ua.includes("Mac OS")
      ? "macOS"
      : ua.includes("Android")
        ? "Android"
        : ua.includes("iPhone") || ua.includes("iPad")
          ? "iOS"
          : "Web";
  const browser = ua.includes("Edg/")
    ? "Edge"
    : ua.includes("Chrome/")
      ? "Chrome"
      : ua.includes("Firefox/")
        ? "Firefox"
        : ua.includes("Safari/")
          ? "Safari"
          : "Browser";
  return {
    device_name: `${browser} on ${platform}`,
    platform,
    browser,
  };
}

export async function getLocalDeviceState(userId) {
  if (!userId || typeof indexedDB === "undefined") return null;
  try {
    return await readLocalRecord(userId);
  } catch {
    return null;
  }
}

async function deriveSharedAesKey(privateJwk, peerPublicJwk) {
  const privKey = await crypto.subtle.importKey(
    "jwk",
    privateJwk,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
  const pubKey = await crypto.subtle.importKey(
    "jwk",
    peerPublicJwk,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const sharedBits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: pubKey },
    privKey,
    256,
  );
  const hkdfKey = await crypto.subtle.importKey(
    "raw",
    sharedBits,
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(16),
      info: new TextEncoder().encode("chatterly-e2ee-v1"),
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Ensures the current browser has a registered CryptoDevice on the backend
 * with its private keys stored locally in IndexedDB.
 */
export async function ensureLocalCryptoDevice(userId) {
  if (!userId || typeof crypto === "undefined" || !crypto.subtle) return null;

  if (activeUserId !== null && activeUserId !== Number(userId)) {
    clearDecryptedCache();
  }
  activeUserId = Number(userId);

  const existing = await getLocalDeviceState(userId);
  if (existing?.deviceId && existing?.identityPrivateJwk) {
    return existing;
  }

  const identity = await generateECDHKeyPair();
  const signing = await generateSigningKeyPair();
  const spk = await generateECDHKeyPair();
  const spkSig = await signPublicKey(signing.privateJwk, spk.publicJwk);

  const otpks = [];
  const otpkPrivateMap = {};
  for (let i = 1; i !== INITIAL_OTPK_BATCH + 1; i += 1) {
    const kp = await generateECDHKeyPair();
    otpks.push({ key_id: i, public_key: kp.publicJwk });
    otpkPrivateMap[i] = kp.privateJwk;
  }

  const desc = detectDeviceDescriptor();
  const sessionId = getCurrentSessionId() || null;

  const registered = await registerCryptoDeviceRest({
    ...desc,
    session_id: sessionId,
    identity_public_key: identity.publicJwk,
    signing_public_key: signing.publicJwk,
    signed_prekey: {
      key_id: 1,
      public_key: spk.publicJwk,
      signature: spkSig,
    },
    one_time_prekeys: otpks,
  });

  const record = {
    userId: Number(userId),
    deviceId: registered.id,
    fingerprint: registered.fingerprint,
    identityPublicJwk: identity.publicJwk,
    identityPrivateJwk: identity.privateJwk,
    signingPublicJwk: signing.publicJwk,
    signingPrivateJwk: signing.privateJwk,
    signedPreKeys: { 1: spk.privateJwk },
    oneTimePreKeys: otpkPrivateMap,
    nextOtpkId: INITIAL_OTPK_BATCH + 1,
  };
  await writeLocalRecord(record);
  return record;
}

export async function encryptTextForParticipants({
  senderUserId,
  participantUserIds,
  plaintext,
  epoch = 1,
}) {
  const plainBytes = new TextEncoder().encode(plaintext);
  return encryptBytesForParticipants({
    senderUserId,
    participantUserIds,
    plainBytes,
    epoch,
  })
}

export async function encryptBytesForParticipants({
  senderUserId,
  participantUserIds,
  plainBytes,
  epoch = 1,
}) {
  const localDev = await ensureLocalCryptoDevice(senderUserId);
  if (!localDev) {
    throw new Error("Could not initialize local encryption keys.");
  }

  const uniqueUserIds = Array.from(
    new Set([Number(senderUserId), ...participantUserIds.map(Number)]),
  );
  const bundleLists = await Promise.all(
    uniqueUserIds.map((uid) => getUserKeyBundlesRest(uid).catch(() => [])),
  );
  const targetDevices = bundleLists.flat();
  const recipientDevices = targetDevices.filter(
    (d) => Number(d.user_id) !== Number(senderUserId),
  );
  if (recipientDevices.length === 0) {
    return { noRecipientDevices: true };
  }

  const cekRaw = crypto.getRandomValues(new Uint8Array(32));
  const cekKey = await crypto.subtle.importKey(
    "raw",
    cekRaw,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );
  const msgIv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertextBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: msgIv },
    cekKey,
    plainBytes,
  );

  const wrappedKeys = {};
  for (const devBundle of targetDevices) {
    const targetPub =
      devBundle.one_time_prekey?.public_key ||
      devBundle.signed_prekey?.public_key ||
      devBundle.identity_public_key;
    if (!targetPub) continue;

    const ephemeral = await generateECDHKeyPair();
    const wrapKey = await deriveSharedAesKey(ephemeral.privateJwk, targetPub);
    const wrapIv = crypto.getRandomValues(new Uint8Array(12));
    const wrappedCekBuf = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: wrapIv },
      wrapKey,
      cekRaw,
    );

    wrappedKeys[devBundle.device_id] = {
      ephemeral_pub: ephemeral.publicJwk,
      otpk_id: devBundle.one_time_prekey?.key_id || null,
      spk_id: devBundle.signed_prekey?.key_id || 1,
      iv: bytesToBase64(wrapIv),
      wrapped_cek: bytesToBase64(new Uint8Array(wrappedCekBuf)),
    };
  }

  return {
    noRecipientDevices: false,
    senderDeviceId: localDev.deviceId,
    envelope: {
      v: 1,
      epoch,
      iv: bytesToBase64(msgIv),
      ciphertext: bytesToBase64(new Uint8Array(ciphertextBuf)),
      wrapped_keys: wrappedKeys,
    },
  };
}


  
export async function decryptEnvelopeToBytes(userId, envelope) {
  if (!envelope?.ciphertext || !envelope?.iv || !envelope?.wrapped_keys) {
    throw new Error("Malformed encrypted envelope.");
  }
  const localDev = await getLocalDeviceState(userId);

  if (!localDev) {
    throw new Error("No local encryption keys found on this device.");

  }

  const entry = envelope.wrapped_keys[localDev.deviceId];
  if (!entry) {
    throw new Error("This message was not encrypted for this device.");

  }

  let localPrivJwk = localDev.identityPrivateJwk;
  if (entry.otpk_id && localDev.oneTimePreKeys?.[entry.otpk_id]) {
    localPrivJwk = localDev.oneTimePreKeys[entry.otpk_id];

  } else if (entry.spk_id && localDev.signedPreKeys?.[entry.spk_id]) {
    localPrivJwk = localDev.signedPreKeys[entry.spk_id];

  }

  const unwrapKey = await deriveSharedAesKey(localPrivJwk, entry.ephemeral_pub);
  const cekRaw = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(entry.iv) },
    unwrapKey,
    base64ToBytes(entry.wrapped_cek),
  );

  const cekKey = await crypto.subtle.importKey(
    "raw",
    cekRaw,
    { name: "AES-GCM" },
    false,
    ["decrypt"],

  );

  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(envelope.iv) },
    cekKey,
    base64ToBytes(envelope.ciphertext),
  );

  return new Uint8Array(plainBuf);

}
export async function decryptMessageText(userId, message) {

  if (!message?.is_encrypted) return message?.content || "";
  
  const cached = getCachedPlaintext(message.id);
  if (cached !== null) return cached;
  const bytes = await decryptEnvelopeToBytes(userId, message.encrypted_payload);

  const text = new TextDecoder().decode(bytes);
  cachePlaintext(message.id, text);

  return text;

}
export async function replenishLocalPreKeysIfNeeded(userId, availableCount) {
  if (availableCount >= 6) return;
  const localDev = await getLocalDeviceState(userId);

  if (!localDev) return;
  const startId = localDev.nextOtpkId || 100;

  const batch = [];
  const nextMap = { ...(localDev.oneTimePreKeys || {}) };

  for (let i = 0; i < 12; i += 1) {
    const keyId = startId + i;
    const kp = await generateECDHKeyPair();
    batch.push({ key_id: keyId, public_key: kp.publicJwk });
    nextMap[keyId] = kp.privateJwk;
  }

  await replenishPreKeysRest(localDev.deviceId, { one_time_prekeys: batch });
  
  await writeLocalRecord({
    ...localDev,
    oneTimePreKeys: nextMap,
    nextOtpkId: startId + 12,

  });
}

