/**
 * Secure password hashing and verification using Web Crypto API.
 * Uses PBKDF2 with SHA-256, 100,000 iterations, and a 128-bit cryptographically secure salt.
 */

function toHex(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Constant-time string comparison to prevent timing attacks
 */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Hash a password using PBKDF2-SHA256 with 100,000 iterations and 16-byte salt.
 * Formatted as: pbkdf2:100000:<saltHex>:<hashHex>
 */
export async function hashPassword(password: string): Promise<string> {
  const cryptoObj = typeof window !== "undefined" ? window.crypto : globalThis.crypto;
  const enc = new TextEncoder();
  const salt = cryptoObj.getRandomValues(new Uint8Array(16));

  const keyMaterial = await cryptoObj.subtle.importKey(
    "raw",
    enc.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );

  const derived = await cryptoObj.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: 100000,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );

  return `pbkdf2:100000:${toHex(salt)}:${toHex(derived)}`;
}

/**
 * Verify a password against a stored hash or plain-text legacy value.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (!stored) return false;

  // Support backwards compatibility for plain text while upgrading
  if (!stored.startsWith("pbkdf2:")) {
    return constantTimeEqual(password, stored);
  }

  const parts = stored.split(":");
  if (parts.length !== 4) return false;

  const iterations = parseInt(parts[1], 10);
  const salt = fromHex(parts[2]);
  const expectedHash = parts[3];

  const cryptoObj = typeof window !== "undefined" ? window.crypto : globalThis.crypto;
  const enc = new TextEncoder();

  try {
    const keyMaterial = await cryptoObj.subtle.importKey(
      "raw",
      enc.encode(password),
      { name: "PBKDF2" },
      false,
      ["deriveBits"]
    );

    const derived = await cryptoObj.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt,
        iterations,
        hash: "SHA-256",
      },
      keyMaterial,
      256
    );

    const actualHash = toHex(derived);
    return constantTimeEqual(actualHash, expectedHash);
  } catch (err) {
    console.error("Password verification error:", err);
    return false;
  }
}

/**
 * Checks if a password string is already in the PBKDF2 hashed format.
 */
export function isPasswordHashed(stored: string): boolean {
  return typeof stored === "string" && stored.startsWith("pbkdf2:");
}
