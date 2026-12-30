import React, { useEffect, useRef, useState } from "react";

const imageCache = new Map();
export function loadSpriteImage(url) {
  if (!imageCache.has(url)) {
    imageCache.set(url, new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    }));
  }
  return imageCache.get(url);
}

export function findState(pet, id) {
  return pet?.states?.find((s) => s.id === id) || null;
}

/** Pick the first available state from a preference list. */
export function resolveState(pet, wanted) {
  const list = Array.isArray(wanted) ? wanted : [wanted];
  for (const id of list) if (findState(pet, id)) return id;
  return pet?.states?.[0]?.id || "idle";
}

export default function PetSprite({ pet, state = "idle", width = 140, playing = true, className = "", ...rest }) {
  const canvasRef = useRef(null);
  const [img, setImg] = useState(null);
  const frameRef = useRef({ state: null, index: 0 });

  useEffect(() => {
    let alive = true;
    if (!pet?.spritesheetUrl) return;
    loadSpriteImage(pet.spritesheetUrl).then((i) => { if (alive) setImg(i); }).catch(() => {});
    return () => { alive = false; };
  }, [pet?.spritesheetUrl]);

  const cw = pet?.cellWidth || 192;
  const ch = pet?.cellHeight || 208;
  const height = Math.round(width * ch / cw);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !img || !pet) return;
    const st = findState(pet, resolveState(pet, state));
    if (!st) return;
    const ctx = canvas.getContext("2d");
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    let timer = null;
    let index = frameRef.current.state === st.id ? frameRef.current.index : 0;
    if (index >= st.frames) index = 0;
    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, index * cw, st.row * ch, cw, ch, 0, 0, canvas.width, canvas.height);
      canvas.dataset.frame = String(index);
    };
    const tick = () => {
      draw();
      frameRef.current = { state: st.id, index };
      if (!playing || reduced || st.frames <= 1) return;
      const delay = st.durations?.[index] || 150;
      timer = setTimeout(() => {
        if (index + 1 < st.frames) index++;
        else if (st.loop !== false) index = 0;
        else return;
        tick();
      }, delay);
    };
    tick();
    return () => clearTimeout(timer);
  }, [img, pet, state, playing, cw, ch, width]);

  return (
    <canvas
      ref={canvasRef}
      width={cw * 2}
      height={ch * 2}
      className={"pet-sprite " + className}
      style={{ width, height }}
      data-state={state}
      {...rest}
    />
  );
}
