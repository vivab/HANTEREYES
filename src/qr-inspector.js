const sharp = require("sharp");
const jsQR = require("jsqr");

function isBase64Key(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) return false;
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    return Buffer.from(normalized, "base64").length === 32;
  } catch {
    return false;
  }
}

function inspectWhatsAppLinkPayload(value) {
  try {
    const url = new URL(value);
    const allowed =
      (url.protocol === "https:" && url.hostname === "wa.me" && url.pathname === "/settings/linked_devices") ||
      (url.protocol === "whatsapp:" && url.hostname === "settings" && url.pathname === "/linked_devices");

    if (!allowed || !url.hash || url.hash.length < 2) {
      return { valid: false, reason: "not_link_device_url" };
    }

    const parts = decodeURIComponent(url.hash.slice(1)).split(",");
    if (parts.length !== 4 && parts.length !== 5) {
      return { valid: false, reason: "unexpected_part_count" };
    }

    const [ref, noiseKey, identityKey, advSecret, platform] = parts;
    if (!ref || ref.length < 8 || /\\s/.test(ref)) {
      return { valid: false, reason: "invalid_reference" };
    }
    if (!isBase64Key(noiseKey) || !isBase64Key(identityKey) || !isBase64Key(advSecret)) {
      return { valid: false, reason: "invalid_key_lengths" };
    }
    if (parts.length === 5 && (!platform || platform.length !== 1 || !/^[a-z0-9]$/i.test(platform))) {
      return { valid: false, reason: "invalid_platform" };
    }

    return { valid: true, partCount: parts.length };
  } catch {
    return { valid: false, reason: "invalid_url" };
  }
}

// Decodes an image for diagnostics only. The QR payload is never returned,
// logged, persisted, or included in errors.
async function inspectQr(imageBuffer) {
  if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0) {
    throw new TypeError("A non-empty image buffer is required");
  }
  if (imageBuffer.length > 8 * 1024 * 1024) {
    throw new Error("Image exceeds 8 MB");
  }

  const { data, info } = await sharp(imageBuffer)
    .rotate()
    .resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const decoded = jsQR(
    new Uint8ClampedArray(data),
    info.width,
    info.height,
    { inversionAttempts: "attemptBoth" }
  );

  if (!decoded || typeof decoded.data !== "string" || decoded.data.length === 0) {
    return { found: false };
  }

  const value = decoded.data;
  const whatsapp = inspectWhatsAppLinkPayload(value);
  const segments = value.split(",");
  const isUrl = /^https?:\\/\\//i.test(value);
  const isJson = /^[\\[{]/.test(value.trim());

  return {
    found: true,
    payloadLength: value.length,
    shape: whatsapp.valid ? "whatsapp-link" : isUrl ? "url" : isJson ? "json-like" : segments.length > 1 ? "delimited" : "opaque",
    segmentCount: whatsapp.valid ? whatsapp.partCount : segments.length > 1 ? segments.length : 1,
    whatsappLinkQr: whatsapp.valid,
    whatsappReason: whatsapp.valid ? "valid_structure" : whatsapp.reason,
    image: { width: info.width, height: info.height }
  };
}

module.exports = { inspectQr };
