/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from "react";
import { X, CreditCard, RefreshCw, Check, Sparkles } from "lucide-react";
import { db, collection, onSnapshot } from "../lib/firebase";
import CoworkingCalculator from "./CoworkingCalculator";
import {
  CoworkPlan,
  DEFAULT_COWORK_PLANS,
  normalizeCoworkPlan,
  sortCoworkPlans,
} from "../lib/coworkPlans";

export default function Pricing() {
  const [plans, setPlans] = useState<CoworkPlan[]>(DEFAULT_COWORK_PLANS);
  const [selectedPlan, setSelectedPlan] = useState<{ id: string; name: string; price: number } | null>(null);
  const [cycle, setCycle] = useState<"3" | "6">("3");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const unsub = onSnapshot(collection(db, "cowork_plans"), (snap) => {
      if (!snap.empty) {
        const list: CoworkPlan[] = [];
        let idx = 0;
        snap.forEach((d) => {
          list.push(normalizeCoworkPlan({ id: d.id, ...d.data() }, idx++));
        });
        const visible = sortCoworkPlans(list).filter((p) => p.active !== false);
        setPlans(visible.length > 0 ? visible : DEFAULT_COWORK_PLANS);
      } else {
        setPlans(DEFAULT_COWORK_PLANS);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    try {
      const stored = localStorage.getItem("triangulo_user");
      if (stored) {
        const u = JSON.parse(stored);
        if (u.name) setName(u.name);
        if (u.email) setEmail(u.email);
        if (u.phone) setPhone(u.phone);
      }
    } catch (e) {
      console.error("Could not load user from storage inside Pricing", e);
    }
  }, [selectedPlan]);

  const handlePlanCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlan) return;
    setLoading(true);

    try {
      const res = await fetch("/api/payment/infinitepay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: selectedPlan.id,
          cycleMonths: cycle,
          amount: selectedPlan.price,
          clientName: name,
          clientEmail: email,
          clientPhone: phone,
        }),
      });

      const data = await res.json();
      if (data.success && data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
      } else {
        alert("Erro ao processar assinatura InfinitePay: " + (data.error || "Tente novamente."));
      }
    } catch (err) {
      console.error("Error during plan checkout:", err);
      alert("Erro de conexão ao processar checkout.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <section id="planos" className="py-24 px-6 bg-stone-950 text-white scroll-mt-24">
      <div className="max-w-7xl mx-auto">
        {/* Section Header */}
        <div className="text-center max-w-3xl mx-auto mb-10">
          <div className="flex items-center justify-center gap-3 mb-4">
            <span className="w-6 h-[2px] bg-brand-red block" aria-hidden="true" />
            <span className="text-brand-red font-mono text-xs uppercase tracking-widest font-semibold">
              Assinaturas Mensais
            </span>
            <span className="w-6 h-[2px] bg-brand-red block" aria-hidden="true" />
          </div>
          <h2 className="font-display text-3xl sm:text-4xl font-extrabold uppercase tracking-tight text-white mb-3">
            Planos de Coworking
          </h2>
          <p className="font-mono text-xs sm:text-sm uppercase tracking-wider text-zinc-400">
            O estúdio de locação mais barato do Centro de SP com infraestrutura premium, a passos do metrô
          </p>
        </div>

        {/* Highlight Info Box */}
        <div className="max-w-3xl mx-auto mb-14 bg-stone-900 border border-white/10 border-l-4 border-l-brand-red rounded-lg p-6 shadow-lg text-left">
          <p className="text-sm sm:text-base leading-relaxed text-zinc-300 font-sans">
            Uma das vantagens mais interessantes em ser assinante do Cowork é pagar a partir de{" "}
            <strong className="text-brand-red font-mono font-bold tabular-nums">R$ 35,00</strong> por hora — e, se
            ultrapassar o limite do seu pacote, adquirir horas adicionais também por{" "}
            <strong className="text-brand-red font-mono font-bold tabular-nums">R$ 35,00/h</strong>. Todos os pacotes
            possuem carência de <strong className="text-brand-red font-mono font-bold tabular-nums">3 meses</strong> e
            as horas não são cumulativas.
          </p>
        </div>

        {/* Interactive Avulso vs. Coworking Savings Calculator */}
        <CoworkingCalculator plans={plans} onSelectPlan={(plan) => setSelectedPlan(plan)} />

        {/* Cards Grid */}
        <div
          className={[
            "grid grid-cols-1 gap-7",
            plans.length === 1
              ? "md:grid-cols-1 max-w-md mx-auto"
              : plans.length === 2
              ? "md:grid-cols-2 max-w-4xl mx-auto"
              : "md:grid-cols-3",
          ].join(" ")}
        >
          {plans.map((p, idx) => {
            const hasExplicitFeatured = plans.some((item) => item.featured);
            const isPopular = hasExplicitFeatured ? Boolean(p.featured) : p.id === "professional" || idx === 1;
            return (
              <div
                key={p.id}
                id={`pricing-card-${p.id}`}
                className={[
                  "relative bg-stone-900 rounded-xl p-8 flex flex-col justify-between transition-all duration-300 hover:-translate-y-1.5 shadow-xl",
                  isPopular
                    ? "border-2 border-brand-red/70 ring-1 ring-brand-red/20"
                    : "border border-white/10 hover:border-brand-red/40",
                ].join(" ")}
              >
                {isPopular && (
                  <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 bg-brand-red text-white text-[10px] font-mono font-bold uppercase tracking-widest px-3.5 py-1 rounded-full inline-flex items-center gap-1 shadow-md whitespace-nowrap">
                    <Sparkles size={11} strokeWidth={1.75} aria-hidden="true" />
                    {p.badgeText || "Mais Escolhido"}
                  </div>
                )}

                <div>
                  <div className="text-center pb-6 mb-6 border-b border-white/10">
                    <h3 className="font-display text-lg font-bold uppercase tracking-widest text-brand-red mb-3">
                      {p.name}
                    </h3>
                    <div className="flex items-baseline justify-center gap-1 font-mono tabular-nums">
                      <span className="text-base font-medium text-zinc-400">R$</span>
                      <span className="text-5xl font-extrabold text-white tracking-tight">{p.price}</span>
                      <span className="text-xs text-zinc-400">/mês</span>
                    </div>
                  </div>

                  <ul className="space-y-3 mb-8 text-left">
                    {p.features?.map((feat: string, fIdx: number) => (
                      <li
                        key={fIdx}
                        className="flex items-start gap-2.5 text-sm text-zinc-300 pb-2.5 border-b border-white/5 last:border-b-0"
                      >
                        <Check
                          size={15}
                          strokeWidth={1.75}
                          aria-hidden="true"
                          className="text-brand-red shrink-0 mt-0.5"
                        />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedPlan({ id: p.id, name: p.name, price: p.price })}
                  className="btn-shimmer w-full bg-brand-red hover:bg-red-700 text-white font-mono text-xs font-bold uppercase tracking-[0.2em] py-3.5 px-6 rounded-lg transition-all duration-200 cursor-pointer active:scale-[0.99] shadow-md"
                >
                  Assinar Plano
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Subscription Checkout Modal */}
      {selectedPlan && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-stone-900 border border-white/10 w-full max-w-md p-6 rounded-xl space-y-5 shadow-2xl relative text-left">
            <button
              type="button"
              onClick={() => setSelectedPlan(null)}
              aria-label="Fechar checkout do plano"
              className="absolute right-4 top-4 text-zinc-400 hover:text-white transition-colors cursor-pointer"
            >
              <X size={18} strokeWidth={1.75} aria-hidden="true" />
            </button>

            <div className="border-b border-white/10 pb-3">
              <span className="font-mono text-[10px] text-brand-red uppercase tracking-widest font-bold">
                Assinatura de Plano Coworking
              </span>
              <h4 className="font-display font-extrabold text-lg text-white uppercase mt-0.5">
                Plano {selectedPlan.name}
              </h4>
            </div>

            <form onSubmit={handlePlanCheckout} className="space-y-4">
              <div className="space-y-2.5">
                <span className="font-mono text-[10px] uppercase tracking-widest text-zinc-400 block">
                  Escolha a Recorrência
                </span>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setCycle("3")}
                    className={`py-3 rounded-lg border font-mono text-[11px] font-bold uppercase transition-all cursor-pointer ${
                      cycle === "3"
                        ? "bg-brand-red/15 border-brand-red text-white"
                        : "bg-stone-950 border-white/10 text-zinc-400 hover:text-white"
                    }`}
                  >
                    3 Meses (Carência)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCycle("6")}
                    className={`py-3 rounded-lg border font-mono text-[11px] font-bold uppercase transition-all cursor-pointer ${
                      cycle === "6"
                        ? "bg-brand-red/15 border-brand-red text-white"
                        : "bg-stone-950 border-white/10 text-zinc-400 hover:text-white"
                    }`}
                  >
                    6 Meses (Fidelidade)
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                <span className="font-mono text-[10px] uppercase tracking-widest text-zinc-400 block">
                  Seus Dados Pessoais
                </span>

                <div className="space-y-1">
                  <label className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 block">
                    Nome Completo
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Seu nome aqui"
                    className="w-full bg-stone-950 border border-white/10 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-red"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 block">
                    E-mail de Contato
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="exemplo@email.com"
                    className="w-full bg-stone-950 border border-white/10 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-red"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 block">
                    WhatsApp / Telefone
                  </label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="(11) 99999-9999"
                    className="w-full bg-stone-950 border border-white/10 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-red"
                  />
                </div>
              </div>

              <div className="bg-stone-950 p-3.5 rounded-lg border border-white/10 space-y-1.5 text-xs font-mono tabular-nums">
                <div className="flex justify-between">
                  <span className="text-zinc-400 text-[10px] uppercase">Custo Mensal</span>
                  <span className="text-white font-bold">R$ {selectedPlan.price.toFixed(2).replace(".", ",")} / mês</span>
                </div>
                <div className="flex justify-between border-t border-white/10 pt-1.5">
                  <span className="text-brand-red text-[10px] uppercase font-bold">Primeira mensalidade agora</span>
                  <span className="text-brand-red font-bold text-sm">
                    R$ {selectedPlan.price.toFixed(2).replace(".", ",")}
                  </span>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="btn-shimmer w-full bg-brand-red hover:bg-red-700 disabled:opacity-50 text-white font-mono text-[11px] py-3.5 rounded-lg font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer shadow-lg"
              >
                {loading ? (
                  <>
                    <RefreshCw className="animate-spin shrink-0" size={14} strokeWidth={1.75} aria-hidden="true" />
                    Iniciando Checkout...
                  </>
                ) : (
                  <>
                    <CreditCard size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
                    Confirmar Assinatura via InfinitePay
                  </>
                )}
              </button>

              <p className="text-[10px] text-zinc-400 text-center font-mono uppercase tracking-wider">
                Parcele ou pague à vista com segurança via checkout oficial InfinitePay
              </p>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
