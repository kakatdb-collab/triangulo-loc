/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import { 
  Users, 
  Maximize, 
  CheckCircle2, 
  ChevronRight, 
  ChevronLeft,
  Sparkles, 
  Camera, 
  Image as ImageIcon,
  FileDown
} from "lucide-react";
import { STUDIO_SPACES, ASSETS } from "../data";
import { db, collection, doc, onSnapshot } from "../lib/firebase";
import { buildResponsiveImageAttrs } from "../lib/imageOptimizer";

interface SpacesProps {
  onSelectSpace: (spaceId: string) => void;
}

export const DEFAULT_PRISMA_PHOTOS = [
  {
    url: "/images/gallery/01-escritorio.webp",
    caption: "Escritório elegante e versátil, multiuso para reunião e trabalho.",
  },
  {
    url: "/images/gallery/02-escritorio.webp",
    caption: "Escritório elegante e versátil, multiuso para reunião e trabalho.",
  },
  {
    url: "/images/gallery/03-fundo-infinito.webp",
    caption: "Fundo Infinito No Formato U todo em madeira",
  },
  {
    url: "/images/gallery/04-fundo-infinito-sofa.webp",
    caption: "Fundo Infinito No Formato U todo em madeira (Sofa Capitone)",
  },
  {
    url: "/images/gallery/05-cenario-estudio.webp",
    caption: "Cenário moderno com poltrona Capitone.",
  },
  {
    url: "/images/gallery/06-cenario-estudio.webp",
    caption: "Cenário moderno.",
  },
  {
    url: "/images/gallery/07-acessorios.webp",
    caption: "Acessórios",
  },
  {
    url: "/images/gallery/08-grua.webp",
    caption: "Girafa e Octabox",
  },
  {
    url: "/images/gallery/09-tochas-godox.webp",
    caption: "3 Tochas Godox SK 400, com radio Flash universal.",
  },
  {
    url: "/images/gallery/10-fundos-coloridos.webp",
    caption: "Opções de Fundo Colorido",
  },
  {
    url: "/images/gallery/11-quarto-vintage.webp",
    caption: "Quarto Cênico Decoração Vintage com um toque industrial.",
  },
  {
    url: "/images/gallery/12-sofa-poltrona.webp",
    caption: "Sofa e Poltrona Capitone",
  },
  {
    url: "/images/gallery/13-quarto-vintage-3.webp",
    caption: "Quarto Cênico Decoração Vintage com um toque industrial.",
  },
  {
    url: "/images/gallery/14-cama-vintage.webp",
    caption: "Cama com cabeceira vintage",
  },
  {
    url: "/images/gallery/15-quarto-vintage-5.webp",
    caption: "Quarto Cênico Decoração Vintage com um toque industrial.",
  },
  {
    url: "/images/gallery/16-quarto-vintage-6.webp",
    caption: "Quarto Cênico Decoração Vintage com um toque industrial.",
  },
  {
    url: "/images/gallery/17-banheira-espelho.webp",
    caption: "Banheira e espelho",
  },
  {
    url: "/images/gallery/18-banheira-espelho-2.webp",
    caption: "Banheira e espelho",
  },
  {
    url: "/images/gallery/19-banheira.webp",
    caption: "Banheira",
  },
  {
    url: "/images/gallery/20-cantinho-verde.webp",
    caption: "Cantinho Verde",
  },
  {
    url: "/images/gallery/21-balanco-acrilico.webp",
    caption: "Balanço Acrilico",
  },
  {
    url: "/images/gallery/22-penteadeira-vintage.webp",
    caption: "Penteadeira Vintage, Poltrona Capitone",
  },
  {
    url: "/images/gallery/23-poltrona-capitone.webp",
    caption: "Poltrona Capitone",
  },
  {
    url: "/images/gallery/24-varanda-centro.webp",
    caption: "Varanda com linda Vista pro Centro Velho de - SP",
  },
  {
    url: "/images/gallery/25-banheira-ferro.webp",
    caption: "Banheira vintage de Ferro Fundido",
  },
  {
    url: "/images/gallery/26-varanda-viaduto.webp",
    caption: "Varanda Com linda Vista para o Viaduto Santa Efigenia.",
  },
  {
    url: "/images/gallery/27-varanda-viaduto-2.webp",
    caption: "Varanda Com linda Vista para o Viaduto Santa Efigenia.",
  },
  {
    url: "/images/gallery/28-varanda-rede.webp",
    caption: "Varanda com Rede",
  }
];

export default function Spaces({ onSelectSpace }: SpacesProps) {
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [activeEnvFilter, setActiveEnvFilter] = useState<string>("Todos");

  const [spaceInfo, setSpaceInfo] = useState({
    headerBadge: "Nosso Espaço",
    headerDesc: "Um estúdio completo, flexível e totalmente equipado no coração de São Paulo. Conheça cada detalhe através da nossa galeria exclusiva.",
    id: "prisma",
    name: "Triângulo Estúdio",
    subtitle: "90m² em prédio histórico • Fundo infinito e quarto cênico",
    description: "Estúdio completo de 90m² em prédio histórico no centro de São Paulo, com privacidade total para fotos, gravação de clipes e produção de conteúdo. Equipado com ciclorama (fundo infinito) de madeira branco em 'U' (pé direito 3m, largura 3m, profundidade 3m e 3m de recuo), trilhos aéreos para iluminação, quarto cênico vintage, varanda, banheiro e copa.",
    hourlyRate: 100,
    halfDayRate: 350,
    fullDayRate: 700,
    capacity: 15,
    area: "90m²",
    features: [
      "Trilhos aéreos pantográficos",
      "3 Tochas de estúdio Godox com modificadores",
      "Fundo infinito em U + Cortinas Blackout",
      "Quarto cênico, cenários vintage e varanda",
      "Banheiro privativo, copa e privacidade total nas sessões",
    ],
    manualUrl: "https://triangulofotoclub.com.br/locacao/estudio/pdf%20locac%CC%A7a%CC%83o.pdf",
    manualTitle: "Baixe nosso Manual",
    manualDesc: "Confira todas as especificações técnicas, regras do estúdio e informações detalhadas sobre as salas do Triângulo.",
    assistanceTitle: "Precisa de assistência técnica em seu ensaio?",
    assistanceDesc: "Nossos estúdios contam com assistência presencial de setup e auxílio básico de briefing. Você também pode alugar assistentes fotográficos avançados diretamente no nosso formulário abaixo."
  });

  const [photos, setPhotos] = useState<Array<{ url: string; caption: string }>>(DEFAULT_PRISMA_PHOTOS);

  useEffect(() => {
    // 1. Subscribe to Space info settings
    const unsubInfo = onSnapshot(doc(db, "site_settings", "spaces"), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setSpaceInfo((prev) => ({
          ...prev,
          headerBadge: data.headerBadge || prev.headerBadge,
          headerDesc: data.headerDesc || prev.headerDesc,
          name: data.name || prev.name,
          subtitle: data.subtitle || prev.subtitle,
          description: data.description || prev.description,
          hourlyRate: typeof data.hourlyRate === "number" ? data.hourlyRate : prev.hourlyRate,
          halfDayRate: typeof data.halfDayRate === "number" ? data.halfDayRate : prev.halfDayRate,
          fullDayRate: typeof data.fullDayRate === "number" ? data.fullDayRate : prev.fullDayRate,
          capacity: typeof data.capacity === "number" ? data.capacity : prev.capacity,
          area: data.area || prev.area,
          features: Array.isArray(data.features) && data.features.length > 0 ? data.features : prev.features,
          manualUrl: data.manualUrl || prev.manualUrl,
          manualTitle: data.manualTitle || prev.manualTitle,
          manualDesc: data.manualDesc || prev.manualDesc,
          assistanceTitle: data.assistanceTitle || prev.assistanceTitle,
          assistanceDesc: data.assistanceDesc || prev.assistanceDesc
        }));
      }
    });

    // 2. Subscribe to Photos Gallery
    const unsubGallery = onSnapshot(doc(db, "site_settings", "spaces_gallery"), (snap) => {
      if (snap.exists()) {
        const gData = snap.data();
        if (Array.isArray(gData.photos) && gData.photos.length > 0) {
          const validPhotos = gData.photos.filter((p: any) => p && typeof p.url === "string" && p.url.trim().length > 0);
          if (validPhotos.length > 0) {
            setPhotos(validPhotos);
          }
        }
      }
    });

    return () => {
      unsubInfo();
      unsubGallery();
    };
  }, []);

  const classifyPhoto = (photo: { url: string; caption: string }): string => {
    const text = `${photo.caption || ""} ${photo.url || ""}`.toLowerCase();
    if (text.includes("fundo") || text.includes("ciclorama") || text.includes("infinito")) return "Fundo Infinito";
    if (text.includes("quarto") || text.includes("cama") || text.includes("penteadeira")) return "Quarto Cênico";
    if (text.includes("varanda") || text.includes("viaduto") || text.includes("rede")) return "Varanda & Vista";
    if (text.includes("tocha") || text.includes("godox") || text.includes("grua") || text.includes("acessorio") || text.includes("acessório")) return "Equipamentos";
    if (text.includes("escritorio") || text.includes("escritório")) return "Escritório";
    return "Cenários Vintage";
  };

  const envCategories = ["Todos", "Fundo Infinito", "Quarto Cênico", "Cenários Vintage", "Varanda & Vista", "Equipamentos", "Escritório"];
  const filteredPhotos = activeEnvFilter === "Todos"
    ? photos
    : photos.filter((p) => classifyPhoto(p) === activeEnvFilter);
  const displayPhotos = filteredPhotos.length > 0 ? filteredPhotos : photos;

  const totalPhotos = displayPhotos.length > 0 ? displayPhotos.length : 1;
  const currentPhotoIdx = activePhotoIdx < displayPhotos.length ? activePhotoIdx : 0;
  const currentPhoto = displayPhotos[currentPhotoIdx] || DEFAULT_PRISMA_PHOTOS[0];

  return (
    <section id="espacos" className="py-24 bg-stone-900 text-white relative scroll-mt-24">
      <div className="max-w-7xl mx-auto px-6">
        
        {/* Section Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between mb-8">
          <div>
            <div className="flex items-center gap-3 mb-4">
              <span className="w-8 h-[2px] bg-brand-red block" />
              <span className="text-brand-red font-mono text-xs uppercase tracking-widest font-semibold">
                {spaceInfo.headerBadge}
              </span>
            </div>
            <h2 className="font-display text-3xl sm:text-4xl md:text-5xl font-extrabold tracking-tight">
              {spaceInfo.name}
            </h2>
          </div>
          <p className="text-zinc-400 font-light max-w-md mt-4 md:mt-0 leading-relaxed text-sm">
            {spaceInfo.headerDesc}
          </p>
        </div>

        {/* Visual Floorplan / Technical Dimensions Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 mb-8">
          {[
            { label: "Área Exclusiva", value: "90m² • Prédio Histórico" },
            { label: "Ciclorama em U", value: "3m × 3m + 3m recuo" },
            { label: "Pé Direito", value: "3 metros + Trilhos" },
            { label: "Ambientes", value: "Quarto Cênico & Varanda" },
            { label: "Conforto", value: "Privacidade, Banheiro e Copa" },
          ].map((spec) => (
            <div key={spec.label} className="bg-stone-950/90 border border-white/10 rounded-lg px-3.5 py-2.5">
              <span className="text-[9px] font-mono uppercase tracking-wider text-zinc-500 block">{spec.label}</span>
              <span className="text-xs font-semibold text-zinc-100 block mt-0.5">{spec.value}</span>
            </div>
          ))}
        </div>

        {/* Environment Filter Pills */}
        <div className="flex items-center gap-2 overflow-x-auto pb-3 mb-6 scrollbar-none">
          {envCategories.map((cat) => {
            const count = cat === "Todos" ? photos.length : photos.filter((p) => classifyPhoto(p) === cat).length;
            if (cat !== "Todos" && count === 0) return null;
            const active = activeEnvFilter === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setActiveEnvFilter(cat);
                  setActivePhotoIdx(0);
                }}
                className={`px-3.5 py-1.5 rounded-full text-xs font-mono whitespace-nowrap shrink-0 transition-all cursor-pointer border ${
                  active
                    ? "bg-brand-red text-white border-brand-red font-bold shadow-sm"
                    : "bg-stone-950 text-zinc-400 border-white/10 hover:text-white hover:border-white/25"
                }`}
              >
                {cat} <span className="opacity-75">({count})</span>
              </button>
            );
          })}
        </div>

        {/* Studio Content Grid: Split Screen */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch" id="prisma-studio-layout">
          
          {/* Left/Side: High-End Photo Gallery (lg:col-span-7) */}
          <div className="lg:col-span-7 flex flex-col justify-between space-y-4" id="studio-gallery-panel">
            
            {/* Main Active Image View Box */}
            <div className="relative aspect-[3/2] sm:aspect-[16/10] bg-stone-950 rounded border border-white/5 overflow-hidden group shadow-2xl flex-grow">
              <AnimatePresence mode="wait">
                {(() => {
                  const mainImgAttrs = buildResponsiveImageAttrs(
                    currentPhoto.url,
                    undefined,
                    "(max-width: 768px) 100vw, (max-width: 1280px) 60vw, 760px"
                  );
                  return (
                    <motion.img
                      key={currentPhotoIdx}
                      src={mainImgAttrs.src}
                      srcSet={mainImgAttrs.srcSet}
                      sizes={mainImgAttrs.sizes}
                      alt={currentPhoto.caption || "Foto do estúdio"}
                      initial={{ opacity: 0, scale: 1.02 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.4 }}
                      referrerPolicy="no-referrer"
                      decoding="async"
                      className="w-full h-full object-cover"
                      onError={(e) => {
                        const target = e.currentTarget;
                        const fallback = DEFAULT_PRISMA_PHOTOS[currentPhotoIdx]?.url || "/images/gallery/01-escritorio.webp";
                        target.removeAttribute("srcset");
                        if (target.src !== fallback) {
                          target.src = fallback;
                        }
                      }}
                    />
                  );
                })()}
              </AnimatePresence>
              
              {/* Left and Right Navigation Chevrons */}
              {totalPhotos > 1 && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActivePhotoIdx((prev) => (prev === 0 ? totalPhotos - 1 : prev - 1));
                    }}
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-8 sm:w-10 h-8 sm:h-10 rounded-full bg-black/70 hover:bg-[#d93838] text-white flex items-center justify-center transition-all duration-300 border border-white/10 active:scale-90 md:opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer z-10"
                    aria-label="Foto anterior"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActivePhotoIdx((prev) => (prev === totalPhotos - 1 ? 0 : prev + 1));
                    }}
                    className="absolute right-3 top-1/2 -translate-y-1/2 w-8 sm:w-10 h-8 sm:h-10 rounded-full bg-black/70 hover:bg-[#d93838] text-white flex items-center justify-center transition-all duration-300 border border-white/10 active:scale-90 md:opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer z-10"
                    aria-label="Próxima foto"
                  >
                    <ChevronRight size={16} />
                  </button>
                </>
              )}

              {/* Overlay Top Bar indicator */}
              <div className="absolute top-4 left-4 bg-black/85 backdrop-blur-md px-3 py-1.5 text-[9px] font-mono uppercase tracking-wider text-white border border-white/10 rounded flex items-center gap-1.5">
                <Camera size={10} className="text-[#d93838]" />
                <span>Foto {currentPhotoIdx + 1} de {totalPhotos}</span>
              </div>

              {/* Status Ribbon overlay */}
              <div className="absolute top-4 right-4 bg-[#d93838] px-3 py-1 text-[10px] font-mono uppercase tracking-widest font-bold rounded shadow-md text-white">
                Ciclorama Ativo
              </div>

              {/* Cover Bottom Gradient & Caption */}
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/45 to-transparent p-6 pt-12">
                <span className="text-xs font-mono uppercase text-[#d93838] block mb-1 tracking-wider">
                  {spaceInfo.name} • Diferenciais
                </span>
                <p className="text-sm text-zinc-200 font-light tracking-wide drop-shadow-sm pr-12">
                  {currentPhoto.caption}
                </p>
              </div>

              {/* Subtle Tech Overlay Borders */}
              <div className="absolute inset-0 border border-white/5 pointer-events-none group-hover:border-[#d93838]/15 transition-all duration-500" />
            </div>

            {/* Thumbnail Navigation Row - Horizontal snap scroll with scrollbar customization */}
            <div className="flex gap-2 sm:gap-2.5 overflow-x-auto pb-3 pt-1 scrollbar-thin scrollbar-thumb-zinc-700 scrollbar-track-stone-900 scrollbar-thumb-rounded-full snap-x" id="gallery-navigation-thumbnails">
              {displayPhotos.map((photo, index) => (
                <button
                  key={index}
                  onClick={() => setActivePhotoIdx(index)}
                  className={`relative shrink-0 w-16 sm:w-20 aspect-[4/3] rounded overflow-hidden border transition-all duration-300 snap-start cursor-pointer ${
                    currentPhotoIdx === index 
                      ? "border-[#d93838] scale-95 shadow-md shadow-[#d93838]/10" 
                      : "border-white/5 hover:border-white/20 filter brightness-75 hover:brightness-100"
                  }`}
                >
                  {(() => {
                    const thumbAttrs = buildResponsiveImageAttrs(photo.url, undefined, "80px");
                    return (
                      <img
                        src={thumbAttrs.src}
                        srcSet={thumbAttrs.srcSet}
                        sizes={thumbAttrs.sizes}
                        alt={photo.caption || `Thumbnail ${index + 1}`}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          const target = e.currentTarget;
                          const fallback = DEFAULT_PRISMA_PHOTOS[index]?.url || "/images/gallery/01-escritorio.webp";
                          target.removeAttribute("srcset");
                          if (target.src !== fallback) {
                            target.src = fallback;
                          }
                        }}
                      />
                    );
                  })()}
                  {currentPhotoIdx === index && (
                    <div className="absolute inset-0 bg-[#d93838]/10 flex items-center justify-center">
                      <div className="w-1.5 h-1.5 rounded-full bg-[#d93838]" />
                    </div>
                  )}
                </button>
              ))}
            </div>

          </div>

          {/* Right/Side: Space Details Card Panel (lg:col-span-5) */}
          <div className="lg:col-span-5 flex flex-col" id="studio-details-panel">
            <div className="bg-stone-950 p-6 sm:p-8 rounded border border-white/10 hover:border-[#d93838]/20 transition-colors duration-500 h-full flex flex-col justify-between shadow-2xl relative overflow-hidden group">
              
              {/* Highlight subtle corner red bar */}
              <div className="absolute top-0 right-0 w-16 h-[2px] bg-[#d93838]" />
              
              <div>
                <div className="flex items-center justify-between gap-4 mb-4">
                  <span className="text-[10px] font-mono uppercase tracking-widest text-[#d93838] font-bold">
                    {spaceInfo.subtitle}
                  </span>
                  <div className="bg-[#d93838]/5 border border-[#d93838]/30 px-2 py-0.5 rounded text-[10px] font-mono text-zinc-300">
                    Estúdio Único
                  </div>
                </div>

                <h3 className="font-display font-black text-2xl sm:text-3xl text-white mb-4 group-hover:text-[#d93838] transition-colors">
                  {spaceInfo.name}
                </h3>

                <p className="text-xs sm:text-sm text-zinc-400 font-light leading-relaxed mb-6">
                  {spaceInfo.description}
                </p>

                {/* Specific Space Specs Grid */}
                <div className="grid grid-cols-2 gap-4 border-y border-white/10 py-4 mb-6 text-zinc-300">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded bg-white/5 flex items-center justify-center text-[#d93838] shrink-0 border border-white/5">
                      <Users size={14} />
                    </div>
                    <div>
                      <span className="text-[9px] font-mono text-zinc-500 uppercase block">Capacidade</span>
                      <span className="text-xs font-mono font-bold text-white">Até {spaceInfo.capacity} pessoas</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded bg-white/5 flex items-center justify-center text-[#d93838] shrink-0 border border-white/5">
                      <Maximize size={14} />
                    </div>
                    <div>
                      <span className="text-[9px] font-mono text-zinc-500 uppercase block">Área Útil</span>
                      <span className="text-xs font-mono font-bold text-white">{spaceInfo.area}</span>
                    </div>
                  </div>
                </div>

                {/* Included features block */}
                <div className="space-y-2.5 mb-8">
                  <span className="text-[10px] font-mono uppercase tracking-widest text-zinc-500 block mb-2">
                    Incluso em todas as locações:
                  </span>
                  {spaceInfo.features.map((perk, pIdx) => (
                    <div key={pIdx} className="flex items-start gap-2.5 text-xs text-zinc-400 font-light">
                      <CheckCircle2 size={13} className="mt-0.5 text-[#d93838] shrink-0" />
                      <span>{perk}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Action layout */}
              <div className="pt-6 border-t border-white/10 mt-auto">
                <div className="flex flex-col sm:flex-row items-center sm:items-stretch justify-between gap-4">
                  <div className="text-center sm:text-left">
                    <span className="text-[9px] font-mono uppercase text-zinc-500 block">
                      Valores Especiais com Desconto
                    </span>
                    <span className="text-[11px] text-zinc-300 font-medium font-mono block">
                      4h: <span className="line-through text-zinc-500">R$ 400</span>{" "}
                      <span className="text-emerald-400 font-bold">R$ {spaceInfo.halfDayRate}</span>{" "}
                      <span className="text-[10px] text-emerald-400">(-R$ 50)</span> | 8h: R$ {spaceInfo.fullDayRate}
                    </span>
                    <div className="text-lg font-bold text-white mt-1">
                      R$ {spaceInfo.hourlyRate} <span className="text-xs font-mono text-zinc-500">/ hora</span>
                    </div>
                  </div>

                  <button
                    onClick={() => onSelectSpace(spaceInfo.id)}
                    className="w-full sm:w-auto flex items-center justify-center gap-1.5 bg-[#d93838] hover:bg-neutral-800 text-white hover:text-white font-mono text-xs uppercase tracking-wider px-6 py-4 rounded transition-all duration-300 active:scale-95 whitespace-nowrap border border-transparent hover:border-[#d93838]/40 cursor-pointer shadow-lg shadow-[#d93838]/10"
                  >
                    Reservar Estúdio
                    <ChevronRight size={13} />
                  </button>
                </div>
              </div>

            </div>
          </div>

        </div>

        {/* Dynamic Concept Info Block */}
        <div className="mt-16 bg-stone-950 p-6 sm:p-8 rounded border border-white/5 flex flex-col md:flex-row justify-between items-center gap-6">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded bg-brand-red/10 flex items-center justify-center border border-brand-red/20 text-brand-red shrink-0">
              <Sparkles size={24} />
            </div>
            <div>
              <h4 className="font-display font-bold text-lg text-white mb-1">
                {spaceInfo.assistanceTitle}
              </h4>
              <p className="text-xs text-zinc-400 font-light max-w-xl leading-relaxed">
                {spaceInfo.assistanceDesc}
              </p>
            </div>
          </div>
          <a
            href="#reservar"
            className="w-full md:w-auto bg-brand-red hover:bg-red-700 text-white font-mono text-xs uppercase tracking-wider py-3 px-6 rounded text-center transition-all duration-300 cursor-pointer active:scale-95 shadow-md shadow-brand-red/10 shrink-0"
          >
            Faça um Orçamento Direto
          </a>
        </div>

        {/* Manual Download Info Block */}
        <div className="mt-6 bg-stone-950 p-6 sm:p-8 rounded border border-white/5 flex flex-col md:flex-row justify-between items-center gap-6">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded bg-brand-red/10 flex items-center justify-center border border-brand-red/20 text-brand-red shrink-0">
              <FileDown size={24} />
            </div>
            <div>
              <h4 className="font-display font-bold text-lg text-white mb-1">
                <a 
                  href={spaceInfo.manualUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-brand-red hover:underline transition-colors duration-300"
                >
                  {spaceInfo.manualTitle}
                </a>
              </h4>
              <p className="text-xs text-zinc-400 font-light max-w-xl leading-relaxed">
                {spaceInfo.manualDesc}
              </p>
            </div>
          </div>
          <a
            href={spaceInfo.manualUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full md:w-auto bg-brand-red hover:bg-red-700 text-white font-mono text-xs uppercase tracking-wider py-3 px-6 rounded text-center transition-all duration-300 cursor-pointer active:scale-95 shadow-md shadow-brand-red/10 shrink-0 flex items-center justify-center gap-2"
          >
            {spaceInfo.manualTitle}
          </a>
        </div>

      </div>
    </section>
  );
}

