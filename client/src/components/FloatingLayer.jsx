import React, { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

function zoomOf() {
  const z = Number(getComputedStyle(document.documentElement).zoom);
  return z && Number.isFinite(z) ? z : 1;
}

export default function FloatingLayer({ anchorRef, open, placement = "bottom-start", children, className = "", style, role, ariaLabel, layerRef, offset = 8 }) {
  const innerRef = useRef(null);
  const [pos, setPos] = useState({ left: -9999, top: -9999, maxHeight: undefined, visibility: "hidden" });

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const anchor = anchorRef?.current;
      const el = innerRef.current;
      if (!anchor || !el) return;
      const zoom = zoomOf();
      const a = anchor.getBoundingClientRect();
      const margin = 8;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = el.offsetWidth;
      const height = el.scrollHeight;
      const ax = a.left / zoom, ay = a.top / zoom, ar = a.right / zoom, ab = a.bottom / zoom;
      const viewW = vw / zoom, viewH = vh / zoom;
      let left;
      let top;
      const preferTop = placement.startsWith("top");
      const alignEnd = placement.endsWith("end");
      left = alignEnd ? ar - width : ax;
      const spaceBelow = viewH - ab - margin;
      const spaceAbove = ay - margin;
      let placeTop = preferTop;
      if (preferTop && spaceAbove < Math.min(height, 160) && spaceBelow > spaceAbove) placeTop = false;
      if (!preferTop && spaceBelow < Math.min(height, 160) && spaceAbove > spaceBelow) placeTop = true;
      const available = Math.max(80, (placeTop ? spaceAbove : spaceBelow) - offset);
      const used = Math.min(height, available);
      top = placeTop ? ay - offset - used : ab + offset;
      left = Math.min(Math.max(margin, left), Math.max(margin, viewW - width - margin));
      top = Math.min(Math.max(margin, top), Math.max(margin, viewH - used - margin));
      setPos({ left, top, maxHeight: available, visibility: "visible" });
    };
    update();
    const ro = new ResizeObserver(update);
    if (innerRef.current) ro.observe(innerRef.current);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, placement, anchorRef, offset]);

  if (!open) return null;
  return createPortal(
    <div
      ref={(node) => { innerRef.current = node; if (layerRef) layerRef.current = node; }}
      className={"floating-layer " + className}
      role={role}
      aria-label={ariaLabel}
      style={{ ...style, position: "fixed", left: pos.left, top: pos.top, right: "auto", bottom: "auto", maxHeight: pos.maxHeight, visibility: pos.visibility, zIndex: 1000 }}
    >
      {children}
    </div>,
    document.body
  );
}
