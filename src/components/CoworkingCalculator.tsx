/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useMemo } from "react";
import { Calculator, TrendingDown, ArrowRight } from "lucide-react";
import { CoworkPlan, DEFAULT_COWORK_PLANS } from "../lib/coworkPlans";

interface CoworkingCalculatorProps {
  plans?: CoworkPlan[];
  onSelectPlan: (plan: { id: string; name: string; price: number }) => void;
}

export default function CoworkingCalculator({ plans, onSelectPlan }: CoworkingCalculatorProps) {
  const [monthlyHours, setMonthlyHours] = useState<number>(12);

  const activeTiers = useMemo(() => {
    const source = plans && plans.length > 0 ? plans : DEFAULT_COWORK_PLANS;
    return source
      .filter((p) => p.active !== false && p.price > 0)
      .map((p) => ({
        id: p.id,
        name: p.name,
        price: Number(p.price),
        includedHours: Number(p.includedHours) > 0 ? Number(p.includedHours) : 12,
      }));
  }, [plans]);

  const comparison = useMemo(() => {
    const avulsoTotal = monthlyHours * 100;
    const tiers = activeTiers.length > 0 ? activeTiers : DEFAULT_COWORK_PLANS;

    // Evaluate total monthly cost of each cowork plan (including R$ 35/h extra if exceeding package hours)
    const evaluated = tiers.map((tier) => {
      const extraHours = Math.max(0, monthlyHours - tier.includedHours);
      const totalCost = tier.price + extraHours * 35;
      return { ...tier, extraHours, totalCost };
    });

    evaluated.sort((a, b) => a.totalCost - b.totalCost);
    const bestPlan = evaluated[0];
    const savings = Math.max(0, avulsoTotal - bestPlan.totalCost);
    const effectiveHourly = bestPlan.totalCost / monthlyHours;
    const isCoworkBetter = bestPlan.totalCost < avulsoTotal;

    return {
      avulsoTotal,
      bestPlan,
      savings,
      effectiveHourly,
      isCoworkBetter,
    };
  }, [monthlyHours, activeTiers]);

  return (
    <div className="max-w-4xl mx-auto mb-14 bg-stone-900 border border-white/10 rounded-xl p-6 sm:p-8 shadow-xl space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-brand-red/15 border border-brand-red/30 text-brand-red flex items-center justify-center shrink-0">
            <Calculator size={18} strokeWidth={1.75} aria-hidden="true" />
          </div>
          <div>
            <span className="font-mono text-[10px] uppercase tracking-widest text-brand-red font-bold block">
              Simulador de Economia Mensal
            </span>
            <h3 className="font-display font-bold text-lg text-white">
              Vale mais a pena Avulso ou Coworking?
            </h3>
          </div>
        </div>

        <div className="bg-stone-950 border border-white/10 rounded-lg px-4 py-2 text-right font-mono tabular-nums">
          <span className="text-[10px] uppercase text-zinc-400 block">Sua estimativa</span>
          <span className="text-xl font-extrabold text-brand-red">
            {monthlyHours} {monthlyHours === 1 ? "hora" : "horas"}/mês
          </span>
        </div>
      </div>

      {/* Interactive Hours Slider */}
      <div className="space-y-2">
        <label htmlFor="cowork-hours-slider" className="text-xs font-mono text-zinc-400 flex justify-between">
          <span>Arraste para escolher quantas horas você grava/fotografa por mês:</span>
          <span className="text-white font-bold tabular-nums">{monthlyHours}h/mês</span>
        </label>
        <input
          id="cowork-hours-slider"
          type="range"
          min={1}
          max={25}
          step={1}
          value={monthlyHours}
          onChange={(e) => setMonthlyHours(Number(e.target.value))}
          className="w-full accent-brand-red cursor-pointer h-2 rounded-lg bg-stone-950"
        />
        <div className="flex justify-between text-[10px] font-mono text-zinc-500 tabular-nums">
          <span>1h</span>
          <span>5h</span>
          <span>12h (Standard)</span>
          <span>18h (Pro)</span>
          <span>25h</span>
        </div>
      </div>

      {/* Comparison Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
        <div className="bg-stone-950 border border-white/10 rounded-lg p-4 flex flex-col justify-between">
          <span className="text-[10px] font-mono uppercase text-zinc-400">Locação Avulsa (R$ 100/h)</span>
          <div className="mt-2 font-mono tabular-nums">
            <span className="text-2xl font-bold text-zinc-300 line-through decoration-red-500/70">
              R$ {comparison.avulsoTotal.toLocaleString("pt-BR")}
            </span>
            <span className="text-xs text-zinc-500 block mt-0.5">R$ 100,00 / hora</span>
          </div>
        </div>

        <div className="bg-stone-950 border-2 border-emerald-500/40 rounded-lg p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase text-emerald-400 font-bold">
              Melhor Plano: {comparison.bestPlan.name}
            </span>
            <span className="text-[10px] font-mono text-zinc-400 tabular-nums">
              {comparison.bestPlan.includedHours}h inclusas
            </span>
          </div>
          <div className="mt-2 font-mono tabular-nums">
            <span className="text-2xl font-extrabold text-white">
              R$ {comparison.bestPlan.totalCost.toLocaleString("pt-BR")}
            </span>
            <span className="text-xs text-emerald-400 block mt-0.5">
              ≈ R$ {comparison.effectiveHourly.toFixed(0)}/hora
              {comparison.bestPlan.extraHours > 0 ? ` (+${comparison.bestPlan.extraHours}h a R$ 35)` : ""}
            </span>
          </div>
        </div>

        <div className="bg-emerald-500/10 border border-emerald-500/35 rounded-lg p-4 flex flex-col justify-between gap-3">
          {comparison.isCoworkBetter ? (
            <>
              <div>
                <span className="text-[10px] font-mono uppercase text-emerald-300 font-bold inline-flex items-center gap-1">
                  <TrendingDown size={12} strokeWidth={1.75} aria-hidden="true" />
                  Sua Economia Mensal
                </span>
                <div className="font-mono text-2xl font-black text-emerald-400 tabular-nums mt-1">
                  R$ {comparison.savings.toLocaleString("pt-BR")}/mês
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onSelectPlan({
                    id: comparison.bestPlan.id,
                    name: comparison.bestPlan.name,
                    price: comparison.bestPlan.price,
                  })
                }
                className="btn-shimmer w-full bg-brand-red hover:bg-red-700 text-white font-mono text-[11px] font-bold uppercase tracking-wider py-2.5 px-3 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>Assinar {comparison.bestPlan.name}</span>
                <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </>
          ) : (
            <div className="my-auto">
              <span className="text-[10px] font-mono uppercase text-amber-300 font-bold block">
                Para {monthlyHours}h/mês
              </span>
              <p className="text-xs text-zinc-200 mt-1 leading-relaxed">
                A locação avulsa (ou pacote de 4h por <strong>R$ 350</strong>) sai mais em conta! A partir de{" "}
                <strong>5h/mês</strong> o Coworking já compensa.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
