/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Film, Camera, Mic, Sparkles, ExternalLink } from "lucide-react";
import { Reveal } from "./ui/Reveal";

const PRODUCTION_HIGHLIGHTS = [
  {
    tag: "Videoclipes & Música",
    title: "Gravação de Clipes no Fundo Infinito em U",
    desc: "Pé direito de 3m, cortinas blackout completas e trilhos aéreos pantográficos que deixam o chão 100% livre para gruas, gimbals e coreografias.",
    image: "/images/gallery/03-fundo-infinito.webp",
    icon: Film,
  },
  {
    tag: "Editorial & Retratos",
    title: "Ensaios com Privacidade no Quarto Cênico",
    desc: "Estética vintage/industrial em prédio histórico no Largo do Paissandu — ideal para ensaios autorais, moda, boudoir e campanhas intimistas.",
    image: "/images/gallery/11-quarto-vintage.webp",
    icon: Camera,
  },
  {
    tag: "Conteúdo & Reels",
    title: "Cenários Urbanos, Varanda e Banheira Cenográfica",
    desc: "Múltiplos cenários no mesmo espaço de 90m² com vista icônica do centro de SP para multiplicar entregas de foto e vídeo em uma única diária.",
    image: "/images/gallery/24-varanda-centro.webp",
    icon: Sparkles,
  },
  {
    tag: "Audiovisual & Cursos",
    title: "Estrutura Completa com Tochas Godox & Copa",
    desc: "3 tochas Godox inclusas, escritório criativo, banheiro privativo, copa equipada e Wi-Fi fibra para gravações de cursos, entrevistas e publicidade.",
    image: "/images/gallery/09-tochas-godox.webp",
    icon: Mic,
  },
];

export default function ProductionsShowcase() {
  return (
    <section id="producoes" className="py-20 bg-stone-900 text-white relative scroll-mt-24">
      <div className="max-w-7xl mx-auto px-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-12">
          <div>
            <div className="flex items-center gap-3 mb-3">
              <span className="w-8 h-[2px] bg-brand-red block" />
              <span className="text-brand-red font-mono text-xs uppercase tracking-widest font-semibold">
                Produções Feitas Aqui
              </span>
            </div>
            <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight">
              O Que Criadores Produzem no Triângulo
            </h2>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <a
              href="https://www.instagram.com/triangulofotoclub/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-zinc-300 hover:text-white bg-stone-950 border border-white/10 hover:border-brand-red/50 px-3.5 py-2 rounded-lg transition-colors"
            >
              <span>Bastidores no Instagram</span>
              <ExternalLink size={12} />
            </a>
            <a
              href="https://www.youtube.com/@Daluz_jef"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-zinc-300 hover:text-white bg-stone-950 border border-white/10 hover:border-brand-red/50 px-3.5 py-2 rounded-lg transition-colors"
            >
              <span>Vídeos no YouTube</span>
              <ExternalLink size={12} />
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {PRODUCTION_HIGHLIGHTS.map((item, idx) => {
            const Icon = item.icon;
            return (
              <Reveal key={item.title} delay={idx * 0.08}>
                <article
                  className="bg-stone-950 border border-white/10 hover:border-brand-red/40 hover:-translate-y-1 rounded-xl overflow-hidden flex flex-col h-full group transition-all duration-300"
                >
                  <div className="aspect-[4/3] overflow-hidden relative bg-stone-900">
                    <img
                      src={item.image}
                      alt={item.title}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                    <div className="absolute top-3 left-3 bg-black/75 backdrop-blur-sm border border-white/10 px-2.5 py-1 rounded-full flex items-center gap-1.5">
                      <Icon size={12} className="text-brand-red" aria-hidden="true" />
                      <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-100 font-semibold">
                        {item.tag}
                      </span>
                    </div>
                  </div>
                  <div className="p-4 space-y-2 flex-1 flex flex-col">
                    <h3 className="font-display font-bold text-sm text-white group-hover:text-brand-red transition-colors">
                      {item.title}
                    </h3>
                    <p className="text-xs text-zinc-400 leading-relaxed flex-1">
                      {item.desc}
                    </p>
                  </div>
                </article>
              </Reveal>
            );
          })}
        </div>
      </div>
    </section>
  );
}
