/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { X, Download, Share, PlusSquare, ArrowDown } from "lucide-react";
import {
  isIOSDevice,
  isStandalonePwa,
  isPwaInstallable,
  promptPwaInstall,
} from "../lib/pwa";

const DISMISS_KEY = "triangulo_install_prompt_dismissed_until";

interface InstallAppPromptProps {
  isAdminRoute?: boolean;
}

export default function InstallAppPrompt({ isAdminRoute = false }: InstallAppPromptProps) {
  const [visible, setVisible] = useState(false);
  const [mode, setMode] = useState<"ios" | "native" | null>(null);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (isStandalonePwa()) return;

    try {
      const dismissedUntil = Number(window.localStorage.getItem(DISMISS_KEY) || "0");
      if (dismissedUntil > Date.now()) return;
    } catch {}

    const ios = isIOSDevice();
    if (ios) {
      const timer = window.setTimeout(() => {
        setMode("ios");
        setVisible(true);
      }, 1400);
      return () => window.clearTimeout(timer);
    }

    const activateNative = () => {
      setMode("native");
      setVisible(true);
    };

    if (isPwaInstallable()) {
      activateNative();
    }

    window.addEventListener("pwa-installable", activateNative);
    return () => window.removeEventListener("pwa-installable", activateNative);
  }, []);

  const handleDismiss = () => {
    setVisible(false);
    try {
      // Hide for 7 days if user explicitly dismisses
      window.localStorage.setItem(DISMISS_KEY, String(Date.now() + 7 * 24 * 60 * 60 * 1000));
    } catch {}
  };

  const handleNativeInstall = async () => {
    setInstalling(true);
    try {
      const accepted = await promptPwaInstall();
      if (accepted) {
        setVisible(false);
      }
    } finally {
      setInstalling(false);
    }
  };

  const appTitle = isAdminRoute ? "Instalar Triângulo Admin" : "Instalar App Triângulo";
  const appSubtitle = isAdminRoute
    ? "Acesse o painel em tela cheia sem abrir o Safari e receba notificações Push na tela bloqueada."
    : "Tenha o estúdio na sua tela inicial para reservar mais rápido e acompanhar suas sessões.";

  return (
    <AnimatePresence>
      {visible && mode && (
        <motion.div
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 40 }}
          transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
          role="dialog"
          aria-label={appTitle}
          className="fixed inset-x-3 bottom-3 sm:left-auto sm:right-5 sm:bottom-5 sm:max-w-sm z-[70] bg-stone-950/95 backdrop-blur-xl border border-brand-red/50 rounded-2xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl shadow-black/80 text-left"
        >
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Fechar sugestão de instalação"
            className="absolute right-3 top-3 text-zinc-400 hover:text-white p-1 rounded-lg hover:bg-white/5 cursor-pointer"
          >
            <X size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>

          <div className="flex items-start gap-3 pr-6">
            <img
              src="/icons/icon-192.png"
              alt="Ícone Triângulo Estúdio"
              className="w-12 h-12 rounded-xl border border-white/10 shadow-md shrink-0"
            />
            <div className="space-y-1">
              <h4 className="font-display font-bold text-sm text-white leading-tight">
                {appTitle}
              </h4>
              <p className="text-[11px] text-zinc-300 leading-relaxed">
                {appSubtitle}
              </p>
            </div>
          </div>

          {mode === "ios" ? (
            <div className="mt-3.5 pt-3 border-t border-white/10 space-y-2.5">
              <div className="flex items-center gap-2 text-xs text-zinc-200 bg-stone-900 border border-white/10 rounded-lg px-3 py-2">
                <span className="w-5 h-5 rounded-full bg-brand-red/20 text-brand-red font-mono text-[10px] font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <span className="flex items-center gap-1.5 flex-wrap">
                  Toque em <strong className="text-white inline-flex items-center gap-1"><Share size={13} className="text-sky-400" /> Compartilhar</strong> na barra do Safari
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs text-zinc-200 bg-stone-900 border border-white/10 rounded-lg px-3 py-2">
                <span className="w-5 h-5 rounded-full bg-brand-red/20 text-brand-red font-mono text-[10px] font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <span className="flex items-center gap-1.5 flex-wrap">
                  Escolha <strong className="text-white inline-flex items-center gap-1"><PlusSquare size={13} className="text-emerald-400" /> Adicionar à Tela de Início</strong>
                </span>
              </div>

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={handleDismiss}
                  className="text-[11px] text-zinc-400 hover:text-white cursor-pointer"
                >
                  Agora não
                </button>
                <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase text-brand-red font-bold">
                  <span>Botão abaixo</span>
                  <ArrowDown size={13} className="animate-bounce" aria-hidden="true" />
                </span>
              </div>
            </div>
          ) : (
            <div className="mt-3.5 flex items-center gap-2">
              <button
                type="button"
                disabled={installing}
                onClick={handleNativeInstall}
                className="btn-shimmer flex-1 bg-brand-red hover:bg-red-600 text-white font-mono text-xs font-bold uppercase tracking-wider py-2.5 px-4 rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
              >
                <Download size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>{installing ? "Instalando..." : "Instalar App Agora"}</span>
              </button>
              <button
                type="button"
                onClick={handleDismiss}
                className="px-3 py-2.5 text-xs text-zinc-400 hover:text-white cursor-pointer"
              >
                Depois
              </button>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
