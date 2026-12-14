/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface ClientCreditItem {
  id: string;
  userEmail: string;
  userName?: string;
  amount: number;
  reason: string;
  sourceBookingId?: string;
  createdAt: string;
  expiresAt: string;
  used: boolean;
  usedAt?: string;
  usedByBookingId?: string;
}

export interface WaitlistEntry {
  id: string;
  name: string;
  email: string;
  phone: string;
  date: string;
  timeSlot: string;
  durationHours: number;
  createdAt: string;
  notified?: boolean;
}

export interface BookingInspection {
  bookingId: string;
  cycloramaClean: boolean;
  flashesTested: boolean;
  propsOk: boolean;
  checkInDone: boolean;
  checkOutDone: boolean;
  notes?: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface StudioAddon {
  id: string;
  name: string;
  price: number;
  description: string;
}

export interface ColoredBackgroundOption {
  id: string;
  name: string;
  hex: string;
  price: number;
  isFree: boolean;
}

export const COLORED_BACKGROUNDS: ColoredBackgroundOption[] = [
  { id: "bg_cinza", name: "Cinza", hex: "#71717a", price: 0, isFree: true },
  { id: "bg_preto", name: "Preto", hex: "#18181b", price: 0, isFree: true },
  { id: "bg_rosa", name: "Rosa", hex: "#ec4899", price: 50, isFree: false },
  { id: "bg_verde", name: "Verde", hex: "#16a34a", price: 50, isFree: false },
  { id: "bg_amarelo", name: "Amarelo", hex: "#eab308", price: 50, isFree: false },
  { id: "bg_marrom", name: "Marrom", hex: "#78350f", price: 50, isFree: false },
];

export const COLORED_BG_DAMAGE_RULE =
  "Regra Adicional de Fundos Coloridos: em caso de sujeira, rasgo ou dano em trecho maior que 1 metro (1m), será cobrado o adicional de R$ 50,00 por metro danificado.";

export const STUDIO_ADDONS: StudioAddon[] = [
  {
    id: "addon_cyclorama_paint",
    name: "Retoque / Pintura do Ciclorama Branco",
    price: 80,
    description: "Pintura fresca do fundo infinito branco em U antes da sua produção comercial.",
  },
  {
    id: "addon_smoke_machine",
    name: "Máquina de Fumaça + Fluido",
    price: 60,
    description: "Atmosfera cinematográfica para videoclipes, retratos dramáticos e feixes de luz.",
  },
  {
    id: "addon_set_assistant",
    name: "Assistente de Luz / Set",
    price: 150,
    description: "Apoio técnico para montagem de modificadores, posicionamento de tochas e agilidade no set.",
  },
];

export const OBJECTIVE_PRESETS = [
  {
    id: "clipe",
    title: "Gravação de Clipe",
    hours: 4,
    priceLabel: "R$ 350",
    badge: "R$ 50 OFF",
    desc: "4h · Blackout total, trilhos aéreos e quarto cênico",
  },
  {
    id: "editorial",
    title: "Ensaio Editorial / Moda",
    hours: 2,
    priceLabel: "R$ 200",
    badge: "Mais Ágil",
    desc: "2h · Fundo infinito em U + 3 tochas Godox inclusas",
  },
  {
    id: "diaria",
    title: "Diária Produtora",
    hours: 8,
    priceLabel: "R$ 700",
    badge: "R$ 100 OFF",
    desc: "8h · 90m² exclusivos o dia todo com copa e varanda",
  },
  {
    id: "conteudo",
    title: "Conteúdo / Reels",
    hours: 1,
    priceLabel: "R$ 100",
    badge: "Rápido",
    desc: "1h · Cenários prontos a passos do Metrô República",
  },
];

export function isCreditActive(credit: ClientCreditItem, nowMs = Date.now()): boolean {
  if (!credit || credit.used || (credit.amount || 0) <= 0) return false;
  const expMs = Date.parse(credit.expiresAt);
  if (Number.isNaN(expMs)) return false;
  return expMs > nowMs;
}

export function getCreditDaysRemaining(credit: ClientCreditItem, nowMs = Date.now()): number {
  const expMs = Date.parse(credit.expiresAt);
  if (Number.isNaN(expMs)) return 0;
  return Math.max(0, Math.ceil((expMs - nowMs) / (1000 * 60 * 60 * 24)));
}

export function getClientActiveCredits(credits: ClientCreditItem[], email?: string | null): ClientCreditItem[] {
  const cleanEmail = (email || "").trim().toLowerCase();
  if (!cleanEmail) return [];
  const now = Date.now();
  return credits
    .filter((c) => (c.userEmail || "").trim().toLowerCase() === cleanEmail && isCreditActive(c, now))
    .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
}

export function create30DayCredit(params: {
  userEmail: string;
  userName?: string;
  amount?: number;
  sourceBookingId?: string;
  reason?: string;
}): ClientCreditItem {
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  return {
    id: `CRED-${Date.now().toString(36).toUpperCase()}`,
    userEmail: params.userEmail.trim().toLowerCase(),
    userName: params.userName || "Cliente",
    amount: params.amount ?? 100,
    reason:
      params.reason ||
      `Saldo de Cancelamento (30 dias)${params.sourceBookingId ? ` — Ref #${params.sourceBookingId}` : ""}`,
    sourceBookingId: params.sourceBookingId,
    createdAt: now.toISOString(),
    expiresAt: expires.toISOString(),
    used: false,
  };
}
