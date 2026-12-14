/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, lazy, Suspense, useEffect } from "react";
import Navbar from "./components/Navbar";
import Hero from "./components/Hero";
import Concept from "./components/Concept";
import Spaces from "./components/Spaces";
import Pricing from "./components/Pricing";
import Footer from "./components/Footer";
import AnalyticsTracker from "./components/AnalyticsTracker";
import MobileStickyCta from "./components/MobileStickyCta";
import PromotionsShowcase from "./components/PromotionsShowcase";
import ProductionsShowcase from "./components/ProductionsShowcase";
import WhatsAppFloat from "./components/WhatsAppFloat";
import ScrollProgressBar from "./components/ScrollProgressBar";
import InstallAppPrompt from "./components/InstallAppPrompt";
import { Booking } from "./types";

const SEO_LANDING_ROUTES: Record<string, { title: string; description: string; badge: string; headline: string; ctaHref: string; ctaLabel: string }> = {
  "/estudio-para-clipes-centro-sp": {
    title: "Estúdio para Gravação de Clipes no Centro de São Paulo | Triângulo Estúdio (90m²)",
    description: "Estúdio barato e completo para gravação de clipes musicais e produção audiovisual em prédio histórico no Centro de SP. Fundo infinito em U, quarto cênico, varanda, privacidade total e 4h por R$ 350 (-R$ 50).",
    badge: "Gravação de Clipes & Audiovisual • Centro SP",
    headline: "Estúdio de 90m² em prédio histórico pronto para videoclipes: fundo infinito em U, trilhos aéreos, blackout total e privacidade.",
    ctaHref: "#reservar",
    ctaLabel: "Simular Diária de Clipe",
  },
  "/estudio-fotografico-barato-centro-sp": {
    title: "Estúdio Fotográfico Barato e Completo no Centro de São Paulo | Triângulo Estúdio",
    description: "Alugue o estúdio fotográfico mais barato e completo do Centro de SP: 90m² no Largo do Paissandu com fundo infinito, quarto cênico vintage, varanda, banheiro, copa e tochas Godox inclusas. Pacote 4h por R$ 350.",
    badge: "Estúdio Fotográfico Barato • Largo do Paissandu",
    headline: "90m² com fundo infinito, quarto cênico, cenários vintage, varanda, banheiro e copa — R$ 100/h ou 4h por R$ 350 (R$ 50 OFF).",
    ctaHref: "#espacos",
    ctaLabel: "Ver Fotos por Ambiente",
  },
  "/coworking-fotografico-sao-paulo": {
    title: "Coworking Fotográfico no Centro de São Paulo a partir de R$ 35/h | Triângulo Estúdio",
    description: "Planos mensais de estúdio coworking no centro de São Paulo para fotógrafos, videomakers e criadores de conteúdo. 90m² em prédio histórico com equipamentos Godox inclusos.",
    badge: "Coworking Criativo & Fotográfico • SP",
    headline: "Tenha sua sede fixa em prédio histórico no centro de SP com banco de horas a partir de R$ 35/h e estrutura completa.",
    ctaHref: "#planos",
    ctaLabel: "Ver Planos Coworking",
  },
};

// Lazy-load heavy and below-the-fold modules for fast initial paint and small initial bundle
const BookingSystem = lazy(() => import("./components/BookingSystem"));
const Testimonials = lazy(() => import("./components/Testimonials"));
const CustomerPanel = lazy(() => import("./components/CustomerPanel"));

export default function App() {
  const [selectedSpaceId, setSelectedSpaceId] = useState<string>("prisma");
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [bookingToPay, setBookingToPay] = useState<Booking | null>(null);
  const [paymentNotice, setPaymentNotice] = useState<string | null>(null);

  const normalizedPath = typeof window !== "undefined" ? window.location.pathname.replace(/\/+$/, "") || "/" : "/";
  const isAdminAppRoute = normalizedPath === "/admin" || normalizedPath.startsWith("/admin/");
  const initialAdminTab =
    typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("tab") || undefined : undefined;
  const activeLanding = SEO_LANDING_ROUTES[normalizedPath] || null;

  useEffect(() => {
    if (isAdminAppRoute) {
      document.title = "Triângulo Admin • App do Estúdio";
      return;
    }
    if (!activeLanding) return;
    document.title = activeLanding.title;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute("content", activeLanding.description);
    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) canonical.setAttribute("href", `https://trianguloestudio.online${normalizedPath}`);
  }, [activeLanding, normalizedPath, isAdminAppRoute]);

  // Handle InfinitePay redirect notice (actual payment confirmation is validated server-side via webhook)
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const paySuccess = urlParams.get("paySuccess") === "true";
    const bookingId = urlParams.get("bookingId") || urlParams.get("order_nsu");
    const planId = urlParams.get("planId");

    if (paySuccess) {
      window.history.replaceState({}, document.title, window.location.pathname);

      if (bookingId && bookingId.startsWith("TR-")) {
        setPaymentNotice(
          `Retorno de pagamento recebido para a Reserva #${bookingId}. Assim que o InfinitePay confirmar a transação via webhook, o status será atualizado automaticamente no seu painel.`
        );
      } else if (planId) {
        setPaymentNotice(
          `Retorno de pagamento recebido para o Plano ${planId.toUpperCase()}. Assim que o InfinitePay confirmar a transação via webhook, seu benefício será ativado automaticamente.`
        );
      }
    }
  }, []);

  useEffect(() => {
    const handleOpenPanel = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail?.booking) {
        setBookingToPay(customEvent.detail.booking);
      } else {
        setBookingToPay(null);
      }
      setIsPanelOpen(true);
    };

    window.addEventListener("open-customer-panel", handleOpenPanel);
    return () => window.removeEventListener("open-customer-panel", handleOpenPanel);
  }, []);

  const handleSelectSpace = (spaceId: string) => {
    setSelectedSpaceId(spaceId);
    
    // Smooth scroll down to the Booking / Rent Estimator
    const element = document.getElementById("reservar");
    if (element) {
      element.scrollIntoView({ behavior: "smooth" });
    }
  };

  if (isAdminAppRoute) {
    return (
      <div className="bg-stone-950 min-h-[100dvh] text-white">
        <Suspense
          fallback={
            <div className="min-h-[100dvh] flex items-center justify-center bg-stone-950 text-zinc-400 font-mono text-xs uppercase tracking-widest">
              Carregando Triângulo Admin...
            </div>
          }
        >
          <CustomerPanel
            isOpen={true}
            standaloneAppMode={true}
            initialTab={initialAdminTab}
            onClose={() => {
              window.location.href = "/";
            }}
          />
        </Suspense>
        <InstallAppPrompt isAdminRoute={true} />
      </div>
    );
  }

  return (
    <div className="bg-[#181818] min-h-screen text-white overflow-x-hidden selection:bg-brand-red selection:text-white transition-colors duration-300">
      {/* Top Scroll Progress Bar */}
      <ScrollProgressBar />

      {/* Header static/fixed navigation */}
      <Navbar />

      {activeLanding && (
        <div className="bg-stone-950 border-b border-brand-red/30 pt-24 pb-4 px-4">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <span className="inline-block text-[10px] font-mono uppercase tracking-widest text-brand-red font-bold">
                {activeLanding.badge}
              </span>
              <p className="text-xs sm:text-sm text-zinc-200 font-medium">
                {activeLanding.headline}
              </p>
            </div>
            <a
              href={activeLanding.ctaHref}
              className="inline-flex items-center justify-center bg-brand-red hover:bg-red-600 text-white font-mono text-[11px] uppercase tracking-wider font-bold px-4 py-2 rounded-lg shrink-0 transition-colors"
            >
              {activeLanding.ctaLabel}
            </a>
          </div>
        </div>
      )}

      {paymentNotice && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-50 max-w-md bg-stone-900 border border-emerald-500/40 text-zinc-100 p-4 rounded-lg shadow-2xl flex items-start gap-3"
        >
          <p className="text-xs leading-relaxed">{paymentNotice}</p>
          <button
            type="button"
            onClick={() => setPaymentNotice(null)}
            aria-label="Fechar aviso de pagamento"
            className="text-zinc-400 hover:text-white text-xs font-mono shrink-0 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Hero Header Section */}
      <Hero />

      {/* O Conceito / Nossa Base */}
      <Concept />

      {/* Spaces catalog */}
      <Spaces onSelectSpace={handleSelectSpace} />

      {/* Real Productions Showcase */}
      <ProductionsShowcase />

      {/* Promotions & Loyalty Showcase (10h Free + Refer a Friend + 4h Discount) */}
      <PromotionsShowcase />

      {/* Pricing / Coworking Plans Section */}
      <Pricing />

      {/* Booking Calculator System */}
      <Suspense fallback={
        <div className="py-24 bg-stone-950 text-center flex items-center justify-center min-h-[400px]" id="reservar-placeholder">
          <div className="flex flex-col items-center gap-4">
            <div className="w-10 h-10 border-4 border-zinc-800 border-t-brand-red rounded-full animate-spin" />
            <p className="text-zinc-500 font-mono text-[10px] uppercase tracking-widest">Carregando Calculadora...</p>
          </div>
        </div>
      }>
        <BookingSystem 
          selectedSpaceId={selectedSpaceId} 
          setSelectedSpaceId={setSelectedSpaceId} 
        />
      </Suspense>

      {/* Testimonials Carousels */}
      <Suspense fallback={
        <div className="py-24 bg-stone-900 text-center flex items-center justify-center min-h-[300px]">
          <div className="flex flex-col items-center gap-4">
            <div className="w-8 h-8 border-3 border-zinc-850 border-t-brand-red rounded-full animate-spin" />
            <p className="text-zinc-600 font-mono text-[10px] uppercase tracking-widest">Carregando Depoimentos...</p>
          </div>
        </div>
      }>
        <Testimonials />
      </Suspense>

      {/* Footer & Contact */}
      <Footer />

      {/* Global Client & Administrative Management Panel (lazy-loaded only when opened) */}
      {isPanelOpen && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center">
              <div className="flex flex-col items-center gap-3">
                <div className="w-10 h-10 border-4 border-zinc-800 border-t-brand-red rounded-full animate-spin" />
                <p className="text-zinc-300 font-mono text-xs uppercase tracking-widest">Carregando Painel...</p>
              </div>
            </div>
          }
        >
          <CustomerPanel
            isOpen={isPanelOpen}
            onClose={() => {
              setIsPanelOpen(false);
              setBookingToPay(null);
            }}
            initialBookingToPay={bookingToPay}
          />
        </Suspense>
      )}

      {/* Real-time Marketing & Analytics Tracker (GA4, Google Ads, Meta Pixel, Google Business) */}
      <AnalyticsTracker />

      {/* Mobile Sticky Conversion Bar */}
      <MobileStickyCta />

      {/* Smart Floating WhatsApp Button */}
      <WhatsAppFloat />

      {/* Smart Mobile App Install Suggestion (iPhone Safari + Android/Desktop 1-click) */}
      <InstallAppPrompt isAdminRoute={false} />
    </div>
  );
}
