/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type ImageOptimizationProfile =
  | "gallery"
  | "hero"
  | "logo"
  | "contract_logo"
  | "favicon"
  | "avatar";

export interface ProcessedImageResult {
  webpUrl: string;        // Optimized Desktop WebP (or PNG for contract_logo/favicon)
  mobileWebpUrl: string;  // Mobile WebP (max 960px, ~82% quality)
  thumbWebpUrl: string;   // Thumbnail WebP (max 480px, ~78% quality)
  appleTouchUrl?: string; // 180x180 PNG for favicon profile
  filename: string;
  originalSizeKb: number;
  webpSizeKb: number;
  mobileSizeKb: number;
  thumbSizeKb: number;
  profile: ImageOptimizationProfile;
}

/**
 * Converts any image file (JPG, PNG, GIF, TIFF, BMP, WebP) into optimized responsive WebP
 * variants (desktop 1920px, mobile 960px, thumb 480px) or dedicated Logo/Favicon profiles.
 */
export async function processAndOptimizeImageFile(
  file: File,
  profile: ImageOptimizationProfile = "gallery"
): Promise<ProcessedImageResult> {
  const originalSizeKb = Math.round(file.size / 1024);

  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (e) => {
      const img = new Image();

      img.onload = () => {
        try {
          let desktopDataUrl: string;
          let mobileDataUrl: string;
          let thumbDataUrl: string;
          let appleTouchUrl: string | undefined;
          let outExt = ".webp";

          if (profile === "favicon") {
            desktopDataUrl = renderSquareToCanvas(img, 64, "image/png", 1);
            mobileDataUrl = desktopDataUrl;
            thumbDataUrl = desktopDataUrl;
            appleTouchUrl = renderSquareToCanvas(img, 180, "image/png", 1);
            outExt = ".png";
          } else if (profile === "contract_logo") {
            desktopDataUrl = renderToCanvas(img, 600, "image/png", 1);
            mobileDataUrl = desktopDataUrl;
            thumbDataUrl = renderToCanvas(img, 300, "image/png", 1);
            outExt = ".png";
          } else if (profile === "logo") {
            desktopDataUrl = renderToCanvas(img, 480, "image/webp", 0.92);
            mobileDataUrl = renderToCanvas(img, 320, "image/webp", 0.9);
            thumbDataUrl = mobileDataUrl;
          } else if (profile === "avatar") {
            desktopDataUrl = renderSquareToCanvas(img, 256, "image/webp", 0.82);
            mobileDataUrl = renderSquareToCanvas(img, 128, "image/webp", 0.8);
            thumbDataUrl = mobileDataUrl;
          } else {
            // hero / gallery: 3 responsive tiers
            const maxDesktop = profile === "hero" ? 1920 : 1600;
            desktopDataUrl = renderToCanvas(img, maxDesktop, "image/webp", 0.84);
            mobileDataUrl = renderToCanvas(img, 960, "image/webp", 0.82);
            thumbDataUrl = renderToCanvas(img, 480, "image/webp", 0.78);
          }

          const webpSizeKb = Math.round((desktopDataUrl.length * 0.75) / 1024);
          const mobileSizeKb = Math.round((mobileDataUrl.length * 0.75) / 1024);
          const thumbSizeKb = Math.round((thumbDataUrl.length * 0.75) / 1024);

          resolve({
            webpUrl: desktopDataUrl,
            mobileWebpUrl: mobileDataUrl,
            thumbWebpUrl: thumbDataUrl,
            appleTouchUrl,
            filename: file.name.replace(/\.[^/.]+$/, "") + outExt,
            originalSizeKb,
            webpSizeKb,
            mobileSizeKb,
            thumbSizeKb,
            profile,
          });
        } catch (err) {
          console.error("Failed canvas image transformation:", err);
          const fallback = (e.target?.result as string) || "";
          resolve({
            webpUrl: fallback,
            mobileWebpUrl: fallback,
            thumbWebpUrl: fallback,
            filename: file.name,
            originalSizeKb,
            webpSizeKb: originalSizeKb,
            mobileSizeKb: originalSizeKb,
            thumbSizeKb: originalSizeKb,
            profile,
          });
        }
      };

      img.onerror = (err) => {
        console.error("Failed to load image for optimization:", err);
        reject(new Error("Não foi possível carregar a imagem para otimização."));
      };

      img.src = (e.target?.result as string) || "";
    };

    reader.onerror = (err) => reject(err);
    reader.readAsDataURL(file);
  });
}

/**
 * Builds responsive srcSet + sizes attributes automatically for:
 * - Static gallery assets in /images/gallery/<name>.webp (uses /images/gallery/responsive/<name>-480w.webp & -960w.webp)
 * - Server-managed uploads in /api/media/<id> (uses ?w=480 & ?w=960)
 * - Explicit variant objects ({ thumbUrl, mobileUrl, desktopUrl })
 */
export function buildResponsiveImageAttrs(
  url: string,
  variants?: { thumbUrl?: string; mobileUrl?: string; desktopUrl?: string },
  sizes = "(max-width: 640px) 100vw, (max-width: 1024px) 80vw, 960px"
): { src: string; srcSet?: string; sizes?: string } {
  const cleanUrl = (url || "").trim();
  if (!cleanUrl || cleanUrl.startsWith("data:")) {
    return { src: cleanUrl };
  }

  if (variants?.thumbUrl || variants?.mobileUrl) {
    const entries: string[] = [];
    if (variants.thumbUrl) entries.push(`${variants.thumbUrl} 480w`);
    if (variants.mobileUrl) entries.push(`${variants.mobileUrl} 960w`);
    entries.push(`${variants.desktopUrl || cleanUrl} 1600w`);
    return { src: cleanUrl, srcSet: entries.join(", "), sizes };
  }

  // Static studio gallery photos with pre-generated responsive variants
  const galleryMatch = cleanUrl.match(/^\/images\/gallery\/([^/]+)\.webp$/i);
  if (galleryMatch) {
    const base = galleryMatch[1];
    return {
      src: cleanUrl,
      srcSet: `/images/gallery/responsive/${base}-480w.webp 480w, /images/gallery/responsive/${base}-960w.webp 960w, ${cleanUrl} 1600w`,
      sizes,
    };
  }

  // Server-managed /api/media/<id> uploads (sharp generates 480w, 960w, and desktop on upload)
  if (cleanUrl.startsWith("/api/media/") && !cleanUrl.includes("?")) {
    return {
      src: cleanUrl,
      srcSet: `${cleanUrl}?w=480 480w, ${cleanUrl}?w=960 960w, ${cleanUrl} 1920w`,
      sizes,
    };
  }

  return { src: cleanUrl };
}

function renderToCanvas(
  img: HTMLImageElement,
  maxWidth: number,
  mimeType: "image/webp" | "image/png",
  quality: number
): string {
  const canvas = document.createElement("canvas");
  let width = img.width;
  let height = img.height;

  if (width > maxWidth) {
    height = Math.round((height * maxWidth) / width);
    width = maxWidth;
  }

  canvas.width = Math.max(width, 1);
  canvas.height = Math.max(height, 1);

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D Context not available");

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, width, height);

  return canvas.toDataURL(mimeType, quality);
}

function renderSquareToCanvas(
  img: HTMLImageElement,
  size: number,
  mimeType: "image/webp" | "image/png",
  quality: number
): string {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D Context not available");

  const minSide = Math.min(img.width, img.height);
  const sx = Math.floor((img.width - minSide) / 2);
  const sy = Math.floor((img.height - minSide) / 2);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

  return canvas.toDataURL(mimeType, quality);
}
