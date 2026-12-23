/**
 * AnchorMarker — Figma Sites Code Component
 *
 * Place one instance inside each target section of a project page.
 * It renders a tiny in-flow DOM marker that SectionScrollRouter finds by query param.
 *
 * Positioning: in-flow (not absolute) so getBoundingClientRect() returns the
 * correct position relative to the document regardless of parent container styles.
 *
 * Props:
 *   sectionId  — unique identifier in the format "{pageSlug}.{sectionKey}"
 *                e.g. "stockvolution.aiworkflow"
 *
 * Usage on the Figma Sites canvas:
 *   1. Add this code component to each section you want to deep-link to.
 *   2. Set the sectionId prop to match the sectionId values in kb/projects.json.
 *   3. Place it at the very top of the section frame.
 */

import React from 'react';

interface Props {
  sectionId: string;
}

export default function AnchorMarker({ sectionId }: Props) {
  if (!sectionId) return null;

  return (
    <div
      id={sectionId}
      data-anchor={sectionId}
      aria-hidden="true"
      style={{
        display: 'block',
        width: '1px',
        height: '1px',
        opacity: 0,
        pointerEvents: 'none',
        userSelect: 'none',
      }}
    />
  );
}
