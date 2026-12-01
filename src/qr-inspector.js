const sharp = require("sharp");
const jsQR = require("jsqr");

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
  const segments = value.split(",");
  const isUrl = /^https?:\/\//i.test(value);
  const isJson = /^[\[{]/.test(value.trim());

  return {
    found: true,
    payloadLength: value.length,
    shape: isUrl ? "url" : isJson ? "json-like" : segments.length > 1 ? "delimited" : "opaque",
    segmentCount: segments.length > 1 ? segments.length : 1,
    image: { width: info.width, height: info.height }
  };
}

module.exports = { inspectQr };
