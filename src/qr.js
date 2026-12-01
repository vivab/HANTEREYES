const sharp = require("sharp");
const jsQR = require("jsqr");

async function decodeQr(imageBuffer) {
  const { data, info } = await sharp(imageBuffer).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const decoded = jsQR(new Uint8ClampedArray(data), info.width, info.height, { inversionAttempts: "attemptBoth" });
  if (!decoded) return { found: false };
  const value = decoded.data;
  const valid = /^\d+@[^\s]{8,}$/i.test(value) || /^https?:\/\/(web\.whatsapp\.com|whatsapp\.com)\//i.test(value) || /^2@[^\s]{8,}$/i.test(value);
  // The credential itself is deliberately never returned or stored.
  return { found: true, validForWhatsApp: valid };
}
module.exports = { decodeQr };
