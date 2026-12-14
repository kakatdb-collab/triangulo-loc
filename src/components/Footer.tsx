/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect } from "react";
import { Mail, Phone, MapPin, Clock, ArrowUp, Instagram, Youtube, Compass, Star } from "lucide-react";
import StudioMap from "./StudioMap";
import SEOFAQ from "./SEOFAQ";
import { db, doc, onSnapshot } from "../lib/firebase";
import { DEFAULT_MARKETING_SETTINGS, trackConversionEvent } from "../lib/analytics";
import { useBrandingSettings, FALLBACK_LOGO_URL } from "../lib/branding";

export default function Footer() {
  const branding = useBrandingSettings();
  const [reviewUrl, setReviewUrl] = useState<string>(DEFAULT_MARKETING_SETTINGS.googleBusinessReviewUrl!);

  useEffect(() => {
    const unsub = onSnapshot(doc(db, "site_settings", "integrations"), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        const url = data.googleBusinessReviewUrl;
        if (url && !url.includes("ChIJ31y92A1YzpQRx94iO2qP_mI")) {
          setReviewUrl(url);
        } else {
          setReviewUrl(DEFAULT_MARKETING_SETTINGS.googleBusinessReviewUrl!);
        }
      }
    });
    return () => unsub();
  }, []);

  const handleScrollToTop = () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <footer id="contato" className="bg-[#111] text-white pt-20 pb-10 border-t border-white/5 relative">
      <div className="absolute inset-x-0 top-0 h-[1px] bg-gradient-to-r from-transparent via-[#d93838]/50 to-transparent" />
      
      <div className="max-w-7xl mx-auto px-6">
        
        {/* Expandable FAQ Component integrated from SEO Schema.org */}
        <SEOFAQ />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 mb-16">
          
          {/* Col 1: Brand & Bio (4 cols) */}
          <div className="lg:col-span-4 space-y-6">
            <div className="flex items-center gap-3">
              <img
                src={branding.logoUrl}
                alt="Logo Triângulo"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  const img = e.currentTarget;
                  if (!img.src.endsWith(FALLBACK_LOGO_URL)) {
                    img.src = FALLBACK_LOGO_URL;
                  }
                }}
                className="h-9 w-auto object-contain"
              />
              <div className="flex flex-col">
                <span className="font-display text-white tracking-[0.2em] font-bold text-lg leading-none uppercase">
                  TRIÂNGULO
                </span>
                <span className="font-mono text-[9px] text-zinc-500 tracking-[0.15em] font-medium uppercase mt-1">
                  Estúdio Fotoclub
                </span>
              </div>
            </div>

            <p className="text-zinc-400 font-sans text-xs sm:text-sm font-light leading-relaxed max-w-sm">
              O Triângulo é o <strong className="text-white hover:text-[#d93838] transition-colors font-medium">estúdio mais barato e completo no centro de São Paulo</strong> — 90m² em prédio histórico no Largo do Paissandu com fundo infinito em U, quarto cênico, cenários, varanda, banheiro, copa e privacidade total para fotos, gravação de clipes e produção de conteúdo.
            </p>

            <div className="flex gap-4">
              <a 
                href="https://www.instagram.com/triangulofotoclub/" 
                target="_blank" 
                rel="noopener noreferrer"
                aria-label="Instagram oficial do Triângulo Estúdio"
                className="w-9 h-9 rounded-sm bg-stone-900 border border-white/5 flex items-center justify-center text-zinc-400 hover:text-white hover:border-[#d93838] hover:bg-[#d93838]/5 transition-all duration-300"
              >
                <Instagram size={14} />
              </a>
              <a 
                href="https://www.youtube.com/@Daluz_jef" 
                target="_blank" 
                rel="noopener noreferrer"
                aria-label="YouTube oficial do Triângulo Estúdio (@Daluz_jef)"
                className="w-9 h-9 rounded-sm bg-stone-900 border border-white/5 flex items-center justify-center text-zinc-400 hover:text-white hover:border-[#d93838] hover:bg-[#d93838]/5 transition-all duration-300"
              >
                <Youtube size={14} />
              </a>
              <a 
                href="https://trianguloestudio.online/" 
                target="_blank" 
                rel="noopener noreferrer"
                aria-label="Site oficial Triângulo Estúdio"
                className="w-9 h-9 rounded-sm bg-stone-900 border border-white/5 flex items-center justify-center text-zinc-400 hover:text-white hover:border-[#d93838] hover:bg-[#d93838]/5 transition-all duration-300"
              >
                <Compass size={14} />
              </a>
            </div>

            {/* Google Meu Negócio Badge */}
            <div className="pt-2">
              <a
                href={reviewUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => trackConversionEvent("google_review_footer_click")}
                className="inline-flex items-center gap-2 bg-stone-900 hover:bg-stone-800 border border-amber-500/30 hover:border-amber-500/60 p-2.5 rounded text-xs transition-all group cursor-pointer"
              >
                <div className="flex text-amber-400">
                  <Star size={13} className="fill-amber-400" />
                  <Star size={13} className="fill-amber-400" />
                  <Star size={13} className="fill-amber-400" />
                  <Star size={13} className="fill-amber-400" />
                  <Star size={13} className="fill-amber-400" />
                </div>
                <span className="font-mono text-[10px] uppercase font-bold text-zinc-300 group-hover:text-amber-400 transition-colors">
                  Google Meu Negócio • 5.0 Estrelas
                </span>
              </a>
            </div>
          </div>

          {/* Col 2: Useful info contact (4 cols) */}
          <div className="lg:col-span-4 space-y-6">
            <h4 className="font-display font-bold text-sm tracking-widest text-[#d93838] uppercase border-b border-white/5 pb-2">
              Localização & Contato
            </h4>

            <ul className="space-y-4 font-sans text-xs sm:text-sm font-light text-zinc-300">
              <li className="flex items-start gap-3">
                <MapPin size={16} className="text-[#d93838] shrink-0 mt-0.5" />
                <div>
                   <span className="block font-semibold text-white">Nosso Endereço:</span>
                   <span className="text-zinc-400 text-xs block">Largo do Paissandu, 72 - Conj. 1803 • Centro, São Paulo - SP</span>
                   <span className="text-zinc-500 text-xs block mt-1">Estúdio próximo ao metrô (Estações República, São Bento e Anhangabaú)</span>
                </div>
              </li>

              <li className="flex items-start gap-3">
                <Clock size={16} className="text-[#d93838] shrink-0 mt-0.5" />
                <div>
                  <span className="block font-semibold text-white">Horário de Funcionamento:</span>
                  <span className="text-zinc-400 text-xs block">Segunda a Sexta: 08h às 22h</span>
                  <span className="text-zinc-400 text-xs block">Sábados e Domingos: 09h às 18h</span>
                </div>
              </li>

              <li className="flex items-start gap-3">
                <Phone size={16} className="text-[#d93838] shrink-0 mt-0.5" />
                <div>
                  <span className="block font-semibold text-white">WhatsApp Direct:</span>
                  <a 
                    href="https://api.whatsapp.com/send?phone=5511961959349&text=Ol%C3%A1%2C%20gostaria%20de%20fazer%20um%20or%C3%A7amento%20loca%C3%A7%C3%A3o%20do%20estudio.%20" 
                    target="_blank" 
                    rel="noopener noreferrer" 
                    className="text-zinc-400 text-xs hover:text-[#d93838] transition-colors font-mono"
                  >
                    +55 (11) 96195-9349
                  </a>
                </div>
              </li>

              <li className="flex items-start gap-3">
                <Mail size={16} className="text-[#d93838] shrink-0 mt-0.5" />
                <div>
                  <span className="block font-semibold text-white">E-mail Corporativo:</span>
                  <a 
                    href="mailto:contato@triangulofotoclub.com.br" 
                    className="text-zinc-400 text-xs hover:text-[#d93838] transition-colors font-mono"
                  >
                    contato@triangulofotoclub.com.br
                  </a>
                </div>
              </li>
            </ul>
          </div>

          {/* Col 3: Google Maps Platform Component (4 cols) */}
          <div className="lg:col-span-4 space-y-4">
            <h4 className="font-display font-bold text-sm tracking-widest text-[#d93838] uppercase border-b border-white/5 pb-2">
              Sede no Mapa
            </h4>

            <StudioMap />
          </div>

        </div>

        {/* Bottom Rights Bar */}
        <div className="border-t border-white/5 pt-8 flex flex-col sm:flex-row items-center justify-between gap-4 font-mono text-[11px] text-zinc-500">
          <div>
            <p>© {new Date().getFullYear()} Triângulo Estúdio Fotoclub. Todos os direitos reservados.</p>
          </div>

          <div className="flex flex-wrap items-center gap-4 sm:gap-6">
            <a href="/estudio-fotografico-barato-centro-sp" className="hover:text-zinc-300 transition-colors">
              Estúdio Barato Centro SP
            </a>
            <a href="/estudio-para-clipes-centro-sp" className="hover:text-zinc-300 transition-colors">
              Estúdio para Clipes
            </a>
            <a href="/coworking-fotografico-sao-paulo" className="hover:text-zinc-300 transition-colors">
              Coworking SP
            </a>
            <a
              href="https://triangulofotoclub.com.br/locacao/estudio/pdf%20locac%CC%A7a%CC%83o.pdf"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-zinc-300 transition-colors"
            >
              Regras & Termos
            </a>
            <button
              type="button"
              onClick={handleScrollToTop}
              aria-label="Voltar ao topo da página"
              className="flex items-center gap-1 bg-stone-900 border border-white/5 text-zinc-400 hover:text-white px-3 py-1.5 rounded transition-transform cursor-pointer hover:-translate-y-0.5 active:translate-y-0"
            >
              Topo
              <ArrowUp size={12} />
            </button>
          </div>
        </div>

      </div>
    </footer>
  );
}
