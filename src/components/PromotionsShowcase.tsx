/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Award, Users, Sparkles, ArrowRight, Gift } from "lucide-react";
import { MagicCard } from "./ui/MagicCard";
import { Reveal } from "./ui/Reveal";

export default function PromotionsShowcase() {
  const openPanelForSignup = () => {
    window.dispatchEvent(new CustomEvent("open-customer-panel", { detail: { mode: "register" } }));
  };

  return (
    <section id="promocoes" className="py-20 bg-stone-950 text-white relative border-y border-white/5 scroll-mt-24">
      <div className="max-w-7xl mx-auto px-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
          <div>
            <div className="flex items-center gap-3 mb-3">
              <span className="w-8 h-[2px] bg-brand-red block" />
              <span className="text-brand-red font-mono text-xs uppercase tracking-widest font-semibold">
                Vantagens Exclusivas
              </span>
            </div>
            <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight">
              Ganhe Horas Grátis & Descontos Reais
            </h2>
          </div>
          <p className="text-zinc-400 text-sm max-w-md leading-relaxed">
            Crie sua conta gratuita — mesmo sem reservar agora — para acompanhar seu saldo de horas, indicar amigos e baixar fotos e vídeos do estúdio.
          </p>
        </div>

        <Reveal className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {/* Card 1: Fidelidade 10h */}
          <MagicCard
            spotlightColor="rgba(245, 158, 11, 0.14)"
            className="bg-stone-900/90 border border-white/10 hover:border-amber-500/40 hover:-translate-y-1 rounded-xl p-6 transition-all duration-300"
          >
            <div className="flex flex-col justify-between gap-5 h-full">
              <div className="space-y-3">
                <div className="w-11 h-11 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center">
                  <Award size={20} strokeWidth={1.75} aria-hidden="true" />
                </div>
                <span className="inline-block text-[10px] font-mono uppercase tracking-widest text-amber-400 font-bold">
                  Programa de Fidelidade
                </span>
                <h3 className="font-display text-xl font-bold text-white">
                  1 Hora Grátis a cada 10h Locadas
                </h3>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Cada locação soma horas na barra de progresso do seu painel. Ao completar <strong>10 horas acumuladas</strong>, você recebe automaticamente um cupom de <strong>1h grátis (R$ 100 OFF)</strong> por e-mail e no painel.
                </p>
              </div>
              <button
                type="button"
                onClick={openPanelForSignup}
                className="w-full inline-flex items-center justify-center gap-2 bg-stone-800 hover:bg-amber-500 hover:text-stone-950 text-white text-xs font-mono uppercase tracking-wider font-bold py-3 rounded-lg transition-colors cursor-pointer"
              >
                <span>Ver Meu Progresso</span>
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            </div>
          </MagicCard>

          {/* Card 2: Indique e Ganhe */}
          <MagicCard
            spotlightColor="rgba(217, 56, 56, 0.18)"
            className="bg-stone-900/90 border border-brand-red/40 hover:border-brand-red hover:-translate-y-1 rounded-xl p-6 transition-all duration-300 shadow-lg shadow-brand-red/5"
          >
            <div className="absolute -top-6 -right-6 bg-brand-red text-white text-[9px] font-mono uppercase font-bold px-3 py-1 rounded-bl-lg tracking-wider">
              Mais Popular
            </div>
            <div className="flex flex-col justify-between gap-5 h-full">
              <div className="space-y-3">
                <div className="w-11 h-11 rounded-lg bg-brand-red/15 border border-brand-red/30 text-brand-red flex items-center justify-center">
                  <Users size={20} strokeWidth={1.75} aria-hidden="true" />
                </div>
                <span className="inline-block text-[10px] font-mono uppercase tracking-widest text-brand-red font-bold">
                  Indique e Ganhe
                </span>
                <h3 className="font-display text-xl font-bold text-white">
                  Indique um Amigo e Ganhe 1h Grátis
                </h3>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Cadastre o e-mail do seu amigo no seu painel. Assim que ele fizer a <strong>primeira reserva</strong> no Triângulo Estúdio, você ganha um cupom de <strong>1 hora grátis (R$ 100 OFF)</strong> na hora!
                </p>
              </div>
              <button
                type="button"
                onClick={openPanelForSignup}
                className="btn-shimmer w-full inline-flex items-center justify-center gap-2 bg-brand-red hover:bg-red-600 text-white text-xs font-mono uppercase tracking-wider font-bold py-3 rounded-lg transition-colors cursor-pointer shadow"
              >
                <Gift size={14} aria-hidden="true" />
                <span>Indicar Agora</span>
              </button>
            </div>
          </MagicCard>

          {/* Card 3: Pacote 4h com Desconto */}
          <MagicCard
            spotlightColor="rgba(16, 185, 129, 0.14)"
            className="bg-stone-900/90 border border-white/10 hover:border-emerald-500/40 hover:-translate-y-1 rounded-xl p-6 transition-all duration-300"
          >
            <div className="flex flex-col justify-between gap-5 h-full">
              <div className="space-y-3">
                <div className="w-11 h-11 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center">
                  <Sparkles size={20} strokeWidth={1.75} aria-hidden="true" />
                </div>
                <span className="inline-block text-[10px] font-mono uppercase tracking-widest text-emerald-400 font-bold">
                  Desconto Automático + Cupom
                </span>
                <h3 className="font-display text-xl font-bold text-white">
                  Pacote 4h por R$ 350 (-R$ 50 OFF)
                </h3>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Em vez de R$ 400, pague <strong>R$ 350</strong> no pacote de 4h (e <strong>R$ 700</strong> em 8h com R$ 100 OFF). Na 1ª locação, use o cupom <code className="text-emerald-300 bg-emerald-500/10 px-1.5 py-0.5 rounded font-mono">PRIMEIRALOCACAO</code> para +10% OFF!
                </p>
              </div>
              <a
                href="#reservar"
                className="btn-shimmer w-full inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-mono uppercase tracking-wider font-bold py-3 rounded-lg transition-colors"
              >
                <span>Simular com Desconto</span>
                <ArrowRight size={14} aria-hidden="true" />
              </a>
            </div>
          </MagicCard>
        </Reveal>
      </div>
    </section>
  );
}
