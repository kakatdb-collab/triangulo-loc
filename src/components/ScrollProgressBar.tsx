/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { motion, useScroll, useSpring } from "motion/react";

export default function ScrollProgressBar() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 30,
    restDelta: 0.001,
  });

  return (
    <motion.div
      aria-hidden="true"
      style={{ scaleX }}
      className="fixed top-[env(safe-area-inset-top)] left-0 right-0 h-[2.5px] bg-gradient-to-r from-brand-red via-red-500 to-amber-400 origin-left z-[60] pointer-events-none motion-reduce:hidden"
    />
  );
}
