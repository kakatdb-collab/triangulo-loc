/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Booking } from "../types";

export interface CouponItem {
  code: string;
  type: "percent" | "fixed";
  value: number;
  label: string;
  active: boolean;
  userId?: string;
  userEmail?: string;
  source?: "promo" | "referral" | "loyalty_10h";
  milestoneHours?: number;
  friendEmail?: string;
}

export const DEFAULT_COUPONS: CouponItem[] = [
  {
    code: "PRIMEIRALOCACAO",
    type: "percent",
    value: 10,
    label: "10% OFF na 1ª Locação",
    active: true,
  },
  {
    code: "CLIPESP",
    type: "fixed",
    value: 30,
    label: "R$ 30,00 OFF para Clipes & Conteúdo",
    active: true,
  },
];

export interface BookedSlotRecord {
  id: string;
  date: string;
  timeSlot: string;
  spaceId?: string;
  status?: string;
}

export function parseSlotIntervalMinutes(timeSlot?: string): [number, number] | null {
  if (!timeSlot) return null;
  const matches = timeSlot.match(/(\d{1,2}):(\d{2})/g);
  if (!matches || matches.length < 2) return null;
  const toMin = (s: string) => {
    const [h, m] = s.split(":").map(Number);
    return h * 60 + m;
  };
  const start = toMin(matches[0]);
  const end = toMin(matches[1]);
  if (isNaN(start) || isNaN(end) || end <= start) return null;
  return [start, end];
}

export function isTimeSlotOccupied(
  date: string,
  startTime: string,
  durationHours: number,
  bookedSlots: BookedSlotRecord[]
): boolean {
  if (!date || !startTime) return false;
  const [h, m] = startTime.split(":").map(Number);
  if (isNaN(h)) return false;
  const reqStart = h * 60 + (isNaN(m) ? 0 : m);
  const reqEnd = reqStart + durationHours * 60;

  return bookedSlots.some((slot) => {
    if (slot.date !== date) return false;
    if (slot.status === "Cancelada") return false;
    const interval = parseSlotIntervalMinutes(slot.timeSlot);
    if (!interval) return false;
    const [sStart, sEnd] = interval;
    return reqStart < sEnd && reqEnd > sStart;
  });
}

export function buildGoogleCalendarUrl(booking: Booking): string {
  const cleanDate = (booking.date || "").trim();
  let y = 2026;
  let m = 1;
  let d = 1;
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    [y, m, d] = cleanDate.split("-").map(Number);
  } else if (/^\d{2}\/\d{2}\/\d{4}$/.test(cleanDate)) {
    [d, m, y] = cleanDate.split("/").map(Number);
  }

  const interval = parseSlotIntervalMinutes(booking.timeSlot) || [9 * 60, 10 * 60];
  const pad = (n: number) => String(n).padStart(2, "0");
  const startStr = `${y}${pad(m)}${pad(d)}T${pad(Math.floor(interval[0] / 60))}${pad(interval[0] % 60)}00`;
  const endStr = `${y}${pad(m)}${pad(d)}T${pad(Math.floor(interval[1] / 60))}${pad(interval[1] % 60)}00`;

  const title = `Locação Triângulo Estúdio • #${booking.id} (${booking.clientName || "Cliente"})`;
  const details = [
    `Reserva #${booking.id}`,
    `Espaço: ${booking.spaceName || "Triângulo Estúdio (90m²)"}`,
    `Cliente: ${booking.clientName || "-"} (${booking.clientPhone || booking.clientEmail || "-"})`,
    `Período: ${booking.timeSlot || "-"} (${booking.durationHours || 1}h)`,
    `Total: R$ ${(booking.totalPrice || 0).toFixed(2).replace(".", ",")}`,
    `Sinal R$ 100: ${booking.depositPaid ? "PAGO" : "PENDENTE"}`,
    ``,
    `⚠️ Atenção: O horário conta rigorosamente a partir do horário agendado. Atrasos não serão descontados.`,
  ].join("\n");

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: title,
    dates: `${startStr}/${endStr}`,
    details,
    location: "Largo do Paissandu, 72 - Conj. 1803, Centro Histórico, São Paulo - SP, 01037-010",
    ctz: "America/Sao_Paulo",
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
