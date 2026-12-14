/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect } from "react";
import { Camera, Calendar, Layers, Menu, X, User, Download, Sun, Moon } from "lucide-react";
import { auth, onAuthStateChanged, doc, getDoc, db } from "../lib/firebase";
import { promptPwaInstall } from "../lib/pwa";
import { useBrandingSettings, FALLBACK_LOGO_URL } from "../lib/branding";
import { useSiteTheme } from "../lib/theme";

export default function Navbar() {
  const branding = useBrandingSettings();
  const { theme, toggleTheme } = useSiteTheme();
  const [isScrolled, setIsScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeSection, setActiveSection] = useState("hero");
  const [loggedInUser, setLoggedInUser] = useState<any>(null);
  const [canInstallPwa, setCanInstallPwa] = useState(false);

  useEffect(() => {
    const handlePwaInstallable = () => setCanInstallPwa(true);
    window.addEventListener("pwa-installable", handlePwaInstallable);
    return () => window.removeEventListener("pwa-installable", handlePwaInstallable);
  }, []);

  const handleInstallClick = async () => {
    const installed = await promptPwaInstall();
    if (installed) setCanInstallPwa(false);
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (user) {
        try {
          const docRef = doc(db, "users", user.uid);
          const snap = await getDoc(docRef);
          if (snap.exists()) {
            setLoggedInUser({ ...user, ...snap.data() });
          } else {
            setLoggedInUser(user);
          }
        } catch {
          setLoggedInUser(user);
        }
      } else {
        setLoggedInUser(null);
      }
    });

    return () => {
      unsub();
    };
  }, []);

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 50);

      // Simple active link determination
      const sections = ["hero", "conceito", "espacos", "planos", "reservar", "contato"];
      const scrollPosition = window.scrollY + 200;

      for (const section of sections) {
        const el = document.getElementById(section);
        if (el) {
          const top = el.offsetTop;
          const height = el.offsetHeight;
          if (scrollPosition >= top && scrollPosition < top + height) {
            setActiveSection(section);
            break;
          }
        }
      }
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const menuItems = [
    { label: "Início", href: "#hero", id: "hero" },
    { label: "O Conceito", href: "#conceito", id: "conceito" },
    { label: "O Espaço", href: "#espacos", id: "espacos" },
    { label: "Planos", href: "#planos", id: "planos" },
    { label: "Manual", href: "https://triangulofotoclub.com.br/locacao/estudio/pdf%20locac%CC%A7a%CC%83o.pdf", id: "manual", external: true },
    { label: "Reservas", href: "#reservar", id: "reservar" },
    { label: "Contato", href: "#contato", id: "contato" },
  ];

  return (
    <nav
      className={`fixed top-0 left-0 w-full z-50 transition-all duration-300 ${
        isScrolled
          ? "nav-scrolled bg-stone-900/95 backdrop-blur-md border-b border-white/5 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-3.5 shadow-lg shadow-black/20"
          : "bg-gradient-to-b from-stone-950/95 via-black/75 to-transparent pt-[calc(env(safe-area-inset-top)+1rem)] pb-4"
      }`}
    >
      <div className="max-w-7xl mx-auto px-4 lg:px-6 flex items-center justify-between gap-4">
        {/* Logo */}
        <a href="#hero" className="flex items-center gap-2.5 group shrink-0">
          <img
            src={branding.logoUrl}
            alt="Logo Triângulo Estúdio"
            referrerPolicy="no-referrer"
            onError={(e) => {
              const img = e.currentTarget;
              if (!img.src.endsWith(FALLBACK_LOGO_URL)) {
                img.src = FALLBACK_LOGO_URL;
              }
            }}
            className="h-8 lg:h-9 w-auto object-contain transition-transform duration-300 group-hover:scale-105 shrink-0"
          />
          <div className="flex flex-col shrink-0">
            <span className="nav-brand-title font-display text-white tracking-[0.18em] font-bold text-base lg:text-lg leading-none whitespace-nowrap">
              TRIÂNGULO
            </span>
            <span className="font-mono text-[9px] text-zinc-400 tracking-[0.14em] font-medium uppercase mt-1 whitespace-nowrap">
              Estúdio Fotoclub
            </span>
          </div>
        </a>

        {/* Desktop Menu */}
        <div className="hidden lg:flex items-center gap-3 xl:gap-5 min-w-0">
          <ul className="flex items-center gap-3 xl:gap-5">
            {menuItems.map((item) => (
              <li key={item.id} className="shrink-0">
                <a
                  href={item.href}
                  target={item.external ? "_blank" : undefined}
                  rel={item.external ? "noopener noreferrer" : undefined}
                  className={`nav-link-item relative text-[11px] xl:text-xs font-mono uppercase tracking-wider transition-colors py-2 whitespace-nowrap ${
                    activeSection === item.id
                      ? "text-brand-red"
                      : "text-zinc-300 hover:text-white"
                  }`}
                >
                  {item.label}
                  {activeSection === item.id && (
                    <span className="absolute bottom-0 left-0 w-full h-[2px] bg-brand-red rounded-full" />
                  )}
                </a>
              </li>
            ))}
          </ul>

          {canInstallPwa && (
            <button
              type="button"
              onClick={handleInstallClick}
              className="flex items-center gap-1.5 bg-emerald-950 hover:bg-emerald-900 text-emerald-400 border border-emerald-500/30 font-mono text-[11px] xl:text-xs uppercase tracking-wider px-3 py-2 rounded-sm transition-all duration-300 active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
              title="Instalar App Triângulo"
            >
              <Download size={14} className="animate-bounce" />
              Instalar App
            </button>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Ativar tema claro" : "Ativar tema escuro"}
            title={theme === "dark" ? "Mudar para tema claro" : "Mudar para tema escuro"}
            className="nav-action-outline flex items-center justify-center w-9 h-9 rounded-sm border border-white/10 hover:border-brand-red text-zinc-200 hover:text-brand-red transition-all duration-300 cursor-pointer shrink-0 active:scale-95"
          >
            {theme === "dark" ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
          </button>

          <a
            href="#reservar"
            className="btn-shimmer flex items-center gap-1.5 bg-brand-red hover:bg-red-700 text-white font-mono text-[11px] xl:text-xs uppercase tracking-wider px-3.5 xl:px-4 py-2 rounded-sm transition-all duration-300 shadow-md shadow-brand-red/20 active:scale-95 whitespace-nowrap shrink-0"
          >
            <Calendar size={14} className="animate-pulse" aria-hidden="true" />
            Agendar
          </a>

          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent("open-customer-panel"))}
            className="nav-action-outline flex items-center gap-1.5 border border-white/10 hover:border-brand-red text-white hover:bg-brand-red/10 font-mono text-[11px] xl:text-xs uppercase tracking-wider px-3 xl:px-4 py-2 rounded-sm transition-all duration-300 active:scale-95 cursor-pointer whitespace-nowrap shrink-0 max-w-[200px]"
          >
            <User size={14} className="shrink-0" />
            <span className="truncate">{loggedInUser ? (loggedInUser.name || "Painel") : "Login / Painel"}</span>
          </button>
        </div>

        {/* Mobile Controls (Painel + Theme Toggle + Menu — 44px Apple HIG tap targets) */}
        <div className="flex lg:hidden items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent("open-customer-panel"))}
            aria-label={loggedInUser ? "Abrir painel da conta" : "Entrar ou abrir painel"}
            className="nav-action-outline flex items-center justify-center min-w-[42px] min-h-[42px] px-2.5 gap-1.5 bg-stone-900/80 text-white hover:text-brand-red border border-white/15 rounded-md transition-colors cursor-pointer active:scale-95"
          >
            <User size={17} aria-hidden="true" />
            <span className="font-mono text-[10px] uppercase tracking-wider hidden xs:inline">Painel</span>
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Ativar tema claro" : "Ativar tema escuro"}
            className="nav-action-outline flex items-center justify-center min-w-[42px] min-h-[42px] bg-stone-900/80 text-white hover:text-brand-red border border-white/15 rounded-md transition-colors cursor-pointer active:scale-95"
          >
            {theme === "dark" ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            aria-label={mobileMenuOpen ? "Fechar menu de navegação" : "Abrir menu de navegação"}
            aria-expanded={mobileMenuOpen}
            className="nav-brand-title flex items-center justify-center min-w-[44px] min-h-[44px] bg-stone-900/85 text-white hover:text-brand-red border border-white/20 rounded-md transition-colors focus:outline-none cursor-pointer active:scale-95"
          >
            {mobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>
      </div>

      {/* Mobile Menu Dropdown */}
      {mobileMenuOpen && (
        <div className="lg:hidden absolute top-full left-0 w-full max-h-[calc(100dvh-5rem-env(safe-area-inset-top))] overflow-y-auto bg-stone-900/98 backdrop-blur-md border-b border-white/10 shadow-2xl pt-5 pb-[max(1.75rem,env(safe-area-inset-bottom))] animate-fade-in">
          <ul className="flex flex-col gap-4 px-6 mb-6">
            {menuItems.map((item) => (
              <li key={item.id}>
                <a
                  href={item.href}
                  target={item.external ? "_blank" : undefined}
                  rel={item.external ? "noopener noreferrer" : undefined}
                  onClick={() => setMobileMenuOpen(false)}
                  className={`block text-sm font-mono uppercase tracking-widest py-2 ${
                    activeSection === item.id ? "text-brand-red font-bold" : "text-zinc-300"
                  }`}
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
          <div className="px-6 flex flex-col gap-3">
            {canInstallPwa && (
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  handleInstallClick();
                }}
                className="flex justify-center items-center gap-2 w-full bg-emerald-950 text-emerald-400 border border-emerald-500/30 font-mono text-xs uppercase tracking-widest py-3 rounded-sm transition-all duration-300"
              >
                <Download size={14} className="animate-bounce" />
                Instalar Aplicativo (PWA)
              </button>
            )}
            <a
              href="#reservar"
              onClick={() => setMobileMenuOpen(false)}
              className="flex justify-center items-center gap-2 w-full bg-brand-red hover:bg-red-700 text-white font-mono text-xs uppercase tracking-widest py-3 rounded-sm transition-all duration-300"
            >
              <Calendar size={14} />
              Reservar Horário
            </a>
            <button
              onClick={() => {
                setMobileMenuOpen(false);
                window.dispatchEvent(new CustomEvent("open-customer-panel"));
              }}
              className="flex justify-center items-center gap-2 w-full border border-white/10 text-white font-mono text-xs uppercase tracking-widest py-3 rounded-sm transition-all duration-300 hover:bg-white/5"
            >
              <User size={14} />
              {loggedInUser ? `Painel (${loggedInUser.name || "Cliente"})` : "Área do Cliente / Login"}
            </button>
          </div>
        </div>
      )}
    </nav>
  );
}
