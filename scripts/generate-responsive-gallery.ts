/**
 * Generates responsive 480w (mobile/thumb) and 960w (tablet/mobile retina) WebP
 * variants for all static studio photos in public/images/gallery/.
 */

import fs from "fs";
import path from "path";
import sharp from "sharp";

const galleryDir = path.join(process.cwd(), "public", "images", "gallery");
const outDir = path.join(galleryDir, "responsive");

async function run() {
  if (!fs.existsSync(galleryDir)) {
    console.log("[MEDIA] Gallery directory not found, skipping.");
    return;
  }

  fs.mkdirSync(outDir, { recursive: true });

  const files = fs
    .readdirSync(galleryDir)
    .filter((f) => /\.(webp|jpe?g|png)$/i.test(f) && !fs.statSync(path.join(galleryDir, f)).isDirectory())
    .sort();

  let totalOriginalBytes = 0;
  let total480Bytes = 0;
  let total960Bytes = 0;

  for (const file of files) {
    const srcPath = path.join(galleryDir, file);
    const stem = path.parse(file).name;
    const origSize = fs.statSync(srcPath).size;
    totalOriginalBytes += origSize;

    const out480 = path.join(outDir, `${stem}-480w.webp`);
    const out960 = path.join(outDir, `${stem}-960w.webp`);

    const [buf480, buf960] = await Promise.all([
      sharp(srcPath).rotate().resize({ width: 480, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer(),
      sharp(srcPath).rotate().resize({ width: 960, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer(),
    ]);

    fs.writeFileSync(out480, buf480);
    fs.writeFileSync(out960, buf960);

    total480Bytes += buf480.length;
    total960Bytes += buf960.length;
  }

  const kb = (b: number) => `${(b / 1024).toFixed(0)} KB`;
  console.log(
    `[MEDIA] Processed ${files.length} gallery photos → Original: ${kb(totalOriginalBytes)} | 960w mobile: ${kb(total960Bytes)} | 480w thumb: ${kb(total480Bytes)}`
  );
}

run().catch((err) => {
  console.error("[MEDIA] Failed to generate responsive gallery:", err);
  process.exit(1);
});
