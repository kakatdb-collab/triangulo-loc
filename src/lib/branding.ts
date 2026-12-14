/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from "react";
import { db, doc, onSnapshot } from "./firebase";

export interface BrandingSettings {
  logoUrl: string;
  contractLogoUrl: string;
  faviconUrl: string;
  appleTouchIconUrl?: string;
}

export const FALLBACK_LOGO_URL = "/logo-oficial.png";

export const DEFAULT_BRANDING: BrandingSettings = {
  logoUrl: "/logo-oficial.png",
  contractLogoUrl: "/logo-oficial.png",
  faviconUrl: "/icons/favicon-64.png?v=2",
  appleTouchIconUrl: "/icons/apple-touch-icon-180.png?v=2",
};

export function applyFaviconToDocument(faviconUrl: string, appleTouchIconUrl?: string) {
  if (typeof document === "undefined" || !faviconUrl) return;
  const href = faviconUrl.trim() || DEFAULT_BRANDING.faviconUrl;
  let link = document.querySelector<HTMLLinkElement>("link[rel='icon']");
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  link.type = href.endsWith(".svg") ? "image/svg+xml" : href.startsWith("data:image/webp") ? "image/webp" : "image/png";
  link.href = href;

  const touchHref = (appleTouchIconUrl || "").trim() || href;
  if (touchHref) {
    let appleLink = document.querySelector<HTMLLinkElement>("link[rel='apple-touch-icon']");
    if (!appleLink) {
      appleLink = document.createElement("link");
      appleLink.rel = "apple-touch-icon";
      document.head.appendChild(appleLink);
    }
    appleLink.href = touchHref;
  }
}

export function useBrandingSettings(): BrandingSettings {
  const [branding, setBranding] = useState<BrandingSettings>(DEFAULT_BRANDING);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, "site_settings", "branding"),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<BrandingSettings>;
          const next: BrandingSettings = {
            logoUrl: data.logoUrl?.trim() || DEFAULT_BRANDING.logoUrl,
            contractLogoUrl: data.contractLogoUrl?.trim() || data.logoUrl?.trim() || DEFAULT_BRANDING.contractLogoUrl,
            faviconUrl: data.faviconUrl?.trim() || DEFAULT_BRANDING.faviconUrl,
            appleTouchIconUrl: data.appleTouchIconUrl?.trim() || undefined,
          };
          setBranding(next);
          applyFaviconToDocument(next.faviconUrl, next.appleTouchIconUrl);
        } else {
          applyFaviconToDocument(DEFAULT_BRANDING.faviconUrl);
        }
      },
      () => {
        applyFaviconToDocument(DEFAULT_BRANDING.faviconUrl);
      }
    );

    return () => unsub();
  }, []);

  return branding;
}
