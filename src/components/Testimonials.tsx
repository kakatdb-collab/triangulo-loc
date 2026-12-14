/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect } from "react";
import { Star, Quote, CheckCircle2 } from "lucide-react";
import { TESTIMONIALS } from "../data";
import { db, collection, onSnapshot } from "../lib/firebase";
import { Testimonial } from "../types";
import { Marquee } from "./ui/Marquee";

const EXTRA_DEFAULT_REVIEWS: Testimonial[] = [
  {
    id: "t4",
    name: "Camila Rocha",
    role: "Produtora de Moda & Lookbooks",
    quote:
      "Alugamos o pacote de 4h por R$ 350 e rendeu a coleção inteira. Ter fundo infinito em U, quarto cênico, copa e banheiro privativo num prédio histórico ao lado do metrô não tem igual em SP.",
    rating: 5,
    avatarUrl: "/images/gallery/11-quarto-vintage.webp",
  },
  {
    id: "t5",
    name: "Rafael Mendes",
    role: "Diretor de Videoclipes Independentes",
    quote:
      "Gravamos clipe usando blackout total, as tochas Godox nos trilhos aéreos e ainda fizemos takes na varanda com vista pro Centro. Privacidade absoluta do início ao fim da sessão.",
    rating: 5,
    avatarUrl: "/images/gallery/24-varanda-centro.webp",
  },
];

function getInitials(name: string): string {
  const parts = (name || "Cliente").trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ""}${parts[parts.length - 1][0] || ""}`.toUpperCase();
}

export default function Testimonials() {
  const [items, setItems] = useState<Testimonial[]>([
    ...TESTIMONIALS,
    ...EXTRA_DEFAULT_REVIEWS,
  ]);

  useEffect(() => {
    const unsub = onSnapshot(collection(db, "testimonials"), (snap) => {
      if (!snap.empty) {
        const list: Testimonial[] = [];
        snap.forEach((d) => {
          list.push({ id: d.id, ...(d.data() as Omit<Testimonial, "id">) });
        });
        if (list.length > 0) {
          setItems(list);
        }
      }
    });
    return () => unsub();
  }, []);

  return (
    <section
      id="depoimentos"
      className="py-24 bg-stone-900 text-white relative overflow-hidden scroll-mt-24"
    >
      {/* Decorative quotes background graphic */}
      <div className="absolute right-12 top-12 opacity-[0.03] text-white pointer-events-none" aria-hidden="true">
        <Quote size={260} strokeWidth={1} />
      </div>

      <div className="max-w-6xl mx-auto px-6 relative z-10 mb-12">
        {/* Section Header */}
        <div className="text-center">
          <div className="flex items-center justify-center gap-3 mb-4">
            <span className="w-6 h-[2px] bg-brand-red block" aria-hidden="true" />
            <span className="text-brand-red font-mono text-xs uppercase tracking-widest font-semibold">
              Depoimentos Verificados
            </span>
            <span className="w-6 h-[2px] bg-brand-red block" aria-hidden="true" />
          </div>
          <h2 className="font-display text-2xl sm:text-3xl md:text-4xl font-extrabold uppercase tracking-tight mb-4">
            Quem Faz Acontecer Conosco
          </h2>
          <div className="inline-flex flex-wrap items-center justify-center gap-2.5 px-4 py-1.5 rounded-full bg-stone-950 border border-white/10 text-xs text-zinc-300">
            <span className="inline-flex items-center gap-1 text-amber-400 font-mono font-bold tabular-nums">
              <Star size={13} strokeWidth={1.75} className="fill-amber-400 text-amber-400 shrink-0" aria-hidden="true" />
              4.9 / 5.0
            </span>
            <span className="text-zinc-600" aria-hidden="true">•</span>
            <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
              +180 sessões de fotos, clipes e conteúdo no Centro de SP
            </span>
          </div>
        </div>
      </div>

      {/* Magic UI Infinite Marquee Rail (pauses on hover) */}
      <div className="relative w-full">
        <Marquee pauseOnHover repeat={items.length >= 4 ? 3 : 4}>
          {items.map((review, idx) => {
            const ratingCount = Math.max(1, Math.min(5, Number(review.rating) || 5));
            return (
              <article
                key={`${review.id || idx}-${review.name}`}
                className="w-[310px] sm:w-[370px] shrink-0 bg-stone-950 border border-white/10 hover:border-brand-red/50 rounded-xl p-6 flex flex-col justify-between transition-colors duration-300 shadow-lg"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-4">
                    <div className="flex items-center gap-1" aria-label={`Nota ${ratingCount} de 5 estrelas`}>
                      {Array.from({ length: ratingCount }).map((_, sIdx) => (
                        <Star
                          key={sIdx}
                          size={13}
                          strokeWidth={1.75}
                          aria-hidden="true"
                          className="fill-brand-red text-brand-red shrink-0"
                        />
                      ))}
                    </div>
                    <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase tracking-wider text-emerald-400">
                      <CheckCircle2 size={12} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
                      Locação Real
                    </span>
                  </div>

                  <p className="text-sm text-zinc-300 font-sans leading-relaxed mb-6">
                    &ldquo;{review.quote}&rdquo;
                  </p>
                </div>

                <div className="flex items-center gap-3 pt-4 border-t border-white/5">
                  <div className="relative w-10 h-10 rounded-full bg-stone-800 border border-white/10 overflow-hidden flex items-center justify-center shrink-0">
                    {review.avatarUrl ? (
                      <img
                        src={review.avatarUrl}
                        alt={review.name || "Cliente"}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover relative z-10"
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                      />
                    ) : null}
                    <span className="text-xs font-mono font-bold text-zinc-300">
                      {getInitials(review.name || "Cliente")}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display font-bold text-sm text-white truncate">
                      {review.name || "Cliente"}
                    </h3>
                    <p className="text-[11px] font-mono text-zinc-500 uppercase tracking-wider truncate">
                      {review.role || "Criador Visual"}
                    </p>
                  </div>
                </div>
              </article>
            );
          })}
        </Marquee>
      </div>
    </section>
  );
}
