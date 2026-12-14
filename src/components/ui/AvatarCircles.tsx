/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Star } from "lucide-react";

interface CreatorAvatar {
  initials: string;
  imageUrl?: string;
  accent: string;
}

const DEFAULT_CREATORS: CreatorAvatar[] = [
  {
    initials: "AS",
    imageUrl: "/images/gallery/01-escritorio.webp",
    accent: "from-red-600 to-amber-600",
  },
  {
    initials: "VM",
    imageUrl: "/images/gallery/11-quarto-vintage.webp",
    accent: "from-amber-600 to-stone-700",
  },
  {
    initials: "JC",
    imageUrl: "/images/gallery/03-fundo-infinito.webp",
    accent: "from-zinc-700 to-stone-900",
  },
  {
    initials: "KL",
    imageUrl: "/images/gallery/24-varanda-centro.webp",
    accent: "from-brand-red to-rose-800",
  },
];

interface AvatarCirclesProps {
  countLabel?: string;
  ratingLabel?: string;
  className?: string;
}

export function AvatarCircles({
  countLabel = "+180 criadores",
  ratingLabel = "4.9 no Google",
  className = "",
}: AvatarCirclesProps) {
  return (
    <div
      className={`inline-flex flex-wrap items-center justify-center gap-3 rounded-full bg-black/45 border border-white/12 px-3.5 py-1.5 backdrop-blur-md ${className}`}
    >
      <div className="flex -space-x-2.5" aria-hidden="true">
        {DEFAULT_CREATORS.map((creator) => (
          <div
            key={creator.initials}
            className={`relative w-7 h-7 rounded-full border-2 border-[#181818] bg-gradient-to-br ${creator.accent} overflow-hidden flex items-center justify-center shadow-sm`}
          >
            {creator.imageUrl ? (
              <img
                src={creator.imageUrl}
                alt=""
                loading="lazy"
                decoding="async"
                className="w-full h-full object-cover opacity-90"
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                }}
              />
            ) : null}
            <span className="absolute text-[9px] font-mono font-bold text-white drop-shadow">
              {creator.initials}
            </span>
          </div>
        ))}
        <div className="w-7 h-7 rounded-full border-2 border-[#181818] bg-brand-red text-white text-[9px] font-mono font-bold tabular-nums flex items-center justify-center shadow-sm">
          +180
        </div>
      </div>

      <div className="flex items-center gap-2 text-xs text-zinc-200 font-sans">
        <span className="font-medium tabular-nums">{countLabel}</span>
        <span className="text-white/25" aria-hidden="true">•</span>
        <span className="inline-flex items-center gap-1 text-amber-400 font-mono text-[11px] font-semibold tabular-nums">
          <Star size={12} strokeWidth={1.75} className="fill-amber-400 text-amber-400 shrink-0" aria-hidden="true" />
          {ratingLabel}
        </span>
      </div>
    </div>
  );
}
