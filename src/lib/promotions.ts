/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface ReferralRecord {
  id: string;
  referrerUid: string;
  referrerEmail: string;
  referrerName: string;
  friendEmail: string;
  friendName?: string;
  status: "pending" | "rewarded";
  rewardCouponCode?: string;
  triggeredByBookingId?: string;
  createdAt: string;
  rewardedAt?: string;
}

export interface RewardCouponRecord {
  id: string;
  code: string;
  userId: string;
  userEmail: string;
  userName: string;
  source: "referral" | "loyalty_10h";
  value: number; // R$ 100 = 1h free
  label: string;
  active: boolean;
  used?: boolean;
  milestoneHours?: number; // e.g., 10, 20, 30
  friendEmail?: string;
  createdAt: string;
}

export function generateRewardCode(prefix: "INDICA" | "FID10H"): string {
  const rand = Math.random().toString(36).substring(2, 7).toUpperCase();
  return `${prefix}-${rand}`;
}

export function computeLoyaltyProgress(bookings: Array<{ durationHours?: number; status?: string }>) {
  const totalHours = bookings
    .filter((b) => b.status !== "Cancelada")
    .reduce((sum, b) => sum + (Number(b.durationHours) || 0), 0);

  const earnedCycles = Math.floor(totalHours / 10);
  const currentCycleHours = totalHours % 10;
  const remainingHours = currentCycleHours === 0 && totalHours > 0 ? 10 : 10 - currentCycleHours;
  const progressPercent = Math.min(100, Math.round((currentCycleHours / 10) * 100));

  return {
    totalHours,
    earnedCycles,
    currentCycleHours,
    remainingHours,
    progressPercent,
  };
}
