/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";

interface MarqueeProps {
  children: React.ReactNode;
  className?: string;
  reverse?: boolean;
  pauseOnHover?: boolean;
  repeat?: number;
}

export function Marquee({
  children,
  className = "",
  reverse = false,
  pauseOnHover = true,
  repeat = 4,
}: MarqueeProps) {
  return (
    <div
      className={`group flex overflow-hidden p-2 [--marquee-duration:38s] [--marquee-gap:1.25rem] [gap:var(--marquee-gap)] ${className}`}
    >
      {Array.from({ length: repeat }).map((_, idx) => (
        <div
          key={idx}
          aria-hidden={idx > 0 ? "true" : undefined}
          className={[
            "flex shrink-0 justify-around [gap:var(--marquee-gap)] animate-marquee",
            reverse ? "[animation-direction:reverse]" : "",
            pauseOnHover ? "group-hover:[animation-play-state:paused] focus-within:[animation-play-state:paused]" : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {children}
        </div>
      ))}
    </div>
  );
}
