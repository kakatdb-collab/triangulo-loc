/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { MessageCircle } from "lucide-react";
import { trackConversionEvent } from "../lib/analytics";

export default function WhatsAppFloat() {
  const whatsappUrl =
    "https://api.whatsapp.com/send?phone=5511961959349&text=" +
    encodeURIComponent(
      "Olá! Vim pelo site do Triângulo Estúdio (90m² no Largo do Paissandu) e gostaria de consultar disponibilidade para locação."
    );

  return (
    <a
      href={whatsappUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Falar com o Triângulo Estúdio pelo WhatsApp"
      onClick={() => trackConversionEvent("whatsapp_float_click")}
      className="fixed right-4 bottom-20 md:bottom-6 z-40 inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 text-white font-mono text-xs font-bold px-4 py-3 rounded-full shadow-2xl shadow-emerald-950/60 border border-emerald-400/30 transition-all hover:scale-105 active:scale-95"
    >
      <MessageCircle size={18} />
      <span className="hidden sm:inline">Dúvidas no WhatsApp</span>
    </a>
  );
}
