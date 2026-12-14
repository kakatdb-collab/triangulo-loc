/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface CoworkPlan {
  id: string;
  name: string;
  price: number;
  includedHours: number;
  features: string[];
  featured?: boolean;
  badgeText?: string;
  active?: boolean;
  order?: number;
}

export const DEFAULT_COWORK_PLANS: CoworkPlan[] = [
  {
    id: "standard",
    name: "Standard",
    price: 400,
    includedHours: 12,
    featured: false,
    active: true,
    order: 1,
    features: [
      "12hrs locação",
      "Segunda a Domingo das 9hrs às 22hrs",
      "5% em Workshop",
      "Fundo Colorido",
      "Iluminação pra vídeo",
    ],
  },
  {
    id: "professional",
    name: "Professional",
    price: 600,
    includedHours: 18,
    featured: true,
    badgeText: "Mais Escolhido",
    active: true,
    order: 2,
    features: [
      "18 hrs locação",
      "20 hrs uso de escritório (Horário comercial)",
      "10% em Workshop",
      "Fundo Colorido",
      "Iluminação pra vídeo",
    ],
  },
  {
    id: "elite",
    name: "Elite",
    price: 800,
    includedHours: 22,
    featured: false,
    active: true,
    order: 3,
    features: [
      "22 Hrs. Locação",
      "36hrs escritório (horário comercial)",
      "20% em Workshops",
      "Fundo colorido",
      "Iluminação pra vídeo",
    ],
  },
];

export function inferIncludedHours(plan: Partial<CoworkPlan>): number {
  if (typeof plan.includedHours === "number" && plan.includedHours > 0) {
    return plan.includedHours;
  }
  const features = Array.isArray(plan.features) ? plan.features : [];
  for (const feat of features) {
    const match = String(feat).match(/(\d+)\s*(?:hrs?\.?|horas?|h)\b/i);
    if (match) {
      const parsed = Number(match[1]);
      if (parsed > 0 && parsed <= 200) return parsed;
    }
  }
  return 12;
}

export function normalizeCoworkPlan(raw: any, index = 0): CoworkPlan {
  const features = Array.isArray(raw?.features)
    ? raw.features.map((f: any) => String(f || "").trim()).filter(Boolean)
    : [];
  return {
    id: String(raw?.id || `plan-${index}`),
    name: String(raw?.name || "Plano Cowork"),
    price: Number(raw?.price || 0),
    includedHours: inferIncludedHours({ includedHours: Number(raw?.includedHours || 0), features }),
    features,
    featured: Boolean(raw?.featured),
    badgeText: typeof raw?.badgeText === "string" && raw.badgeText.trim() ? raw.badgeText.trim() : undefined,
    active: raw?.active !== false,
    order: typeof raw?.order === "number" ? raw.order : index + 1,
  };
}

export function sortCoworkPlans(plans: CoworkPlan[]): CoworkPlan[] {
  return [...plans].sort((a, b) => {
    const orderDiff = (a.order ?? 999) - (b.order ?? 999);
    if (orderDiff !== 0) return orderDiff;
    return (a.price || 0) - (b.price || 0);
  });
}
