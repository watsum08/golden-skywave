import sharp from "sharp";

export const maxProofUploadBytes = 12 * 1024 * 1024;
const supportedFormats = new Set(["jpeg", "png", "webp", "heif"]);

async function normalizePhoto(file: File, size: number, fallback: number, maxStoredBytes: number) {
  if (!file.size || file.size > maxProofUploadBytes) throw new Error("Invalid proof size.");
  const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 30_000_000, failOn: "error" });
  const { format, pages } = await image.metadata();
  if (!format || !supportedFormats.has(format) || (pages ?? 1) > 1)
    throw new Error("Invalid proof image.");
  const jpeg = (size: number, quality: number) => image.clone().rotate()
    .resize({ width: size, height: size, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#fff" }).jpeg({ quality, chromaSubsampling: "4:4:4" }).toBuffer();
  const large = await jpeg(size, 86);
  const result = large.length <= maxStoredBytes ? large : await jpeg(fallback, 80);
  if (result.length > maxStoredBytes) throw new Error("Proof could not be compressed.");
  return new Uint8Array(result);
}

export function normalizeGcashProof(file: File) {
  return normalizePhoto(file, 2400, 1600, 700 * 1024);
}

export function normalizeSignedCheckInForm(file: File) {
  return normalizePhoto(file, 3200, 2400, 1536 * 1024);
}
