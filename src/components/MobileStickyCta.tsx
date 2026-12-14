/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from "react";
import { Calendar } from "lucide-react";

export default function MobileStickyCta() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setVisible(window.scrollY > 420);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  if (!visible) return null;

  return (
    <div className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-stone-950/95 backdrop-blur-md border-t border-white/10 px-4 py-3 shadow-2xl">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-400 font-bold block truncate">
            4h: R$ 350 (-R$ 50 OFF)
          </span>
          <span className="text-xs font-mono text-white font-bold block truncate">
            Avulso R$ 100/h • 90m² SP
          </span>
        </div>
        <a
          href="#reservar"
          className="inline-flex items-center gap-1.5 bg-brand-red hover:bg-red-600 text-white font-mono text-[11px] uppercase tracking-wider font-bold px-4 py-2.5 rounded-lg shrink-0 shadow-lg active:scale-95 transition-transform"
        >
          <Calendar size={14} />
          <span>Reservar</span>
        </a>
      </div>
    </div>
  );
}
