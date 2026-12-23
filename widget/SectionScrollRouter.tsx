/**
 * SectionScrollRouter — Figma Sites Code Component
 *
 * Place ONE instance per project page (anywhere on the canvas).
 * On mount it reads the `?section=` query param and scrolls to the matching
 * AnchorMarker with a 91px offset to clear the navbar.
 *
 * Deep-link format (query param only — Figma Sites does not support hash anchors):
 *   https://michaelsheinberg.com/stockvolution?section=stockvolution.aiworkflow
 *
 * Timing: Figma Sites renders asynchronously. The component retries finding the
 * marker every 100 ms for up to 2 seconds before giving up silently.
 *
 * Renders nothing visible.
 */

import React, { useEffect } from 'react';

const NAVBAR_OFFSET_PX = 91;
const MAX_ATTEMPTS = 20;      // 20 × 100 ms = 2 s max wait
const ATTEMPT_INTERVAL_MS = 100;

export default function SectionScrollRouter() {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sectionId = params.get('section');
    if (!sectionId) return;

    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;

    function attempt() {
      attempts++;

      // Prefer data-anchor attribute (most stable); fall back to id
      const target: Element | null =
        document.querySelector(`[data-anchor="${CSS.escape(sectionId!)}"]`) ??
        document.getElementById(sectionId!);

      if (!target) {
        if (attempts < MAX_ATTEMPTS) {
          timer = setTimeout(attempt, ATTEMPT_INTERVAL_MS);
        } else {
          console.warn(`[SectionScrollRouter] Marker "${sectionId}" not found after ${MAX_ATTEMPTS} attempts.`);
        }
        return;
      }

      // Scroll with navbar offset
      const rect = target.getBoundingClientRect();
      const absoluteTop = rect.top + window.scrollY - NAVBAR_OFFSET_PX;
      window.scrollTo({ top: Math.max(0, absoluteTop), behavior: 'smooth' });
      // No highlight: AnchorMarker is a 1×1 invisible element — highlighting it
      // would have no visible effect. The scroll itself is the confirmation.
    }

    // Small initial delay lets the first paint complete before the first attempt
    timer = setTimeout(attempt, 150);

    return () => clearTimeout(timer);
  }, []);

  return null;
}
