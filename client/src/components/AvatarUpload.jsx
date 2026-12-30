import React, { useEffect, useRef, useState } from "react";
import { Upload, Trash2 } from "lucide-react";

export default function AvatarUpload({ hasImage, onChange, onRemove }) {
  const [source, setSource] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState("");
  const inputRef = useRef(null);
  const canvasRef = useRef(null);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;

  const prevHas = useRef(hasImage);
  useEffect(() => {
    if (prevHas.current && !hasImage) setSource(null);
    prevHas.current = hasImage;
  }, [hasImage]);

  useEffect(() => {
    if (!source || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const img = source.img;
    const side = Math.min(img.naturalWidth, img.naturalHeight) / zoom;
    const sx = (img.naturalWidth - side) / 2;
    const sy = (img.naturalHeight - side) / 2;
    ctx.clearRect(0, 0, 256, 256);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, 256, 256);
    changeRef.current(canvas.toDataURL("image/png"));
  }, [source, zoom]);

  const choose = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) {
      setError("请选择 PNG、JPG、WebP 或 GIF 图片");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError("图片不能超过 2MB");
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      if (!img.naturalWidth || !img.naturalHeight) throw new Error("图片无效");
      setZoom(1);
      setSource({ img, key: Date.now() });
    } catch {
      setError("无法读取这张图片，请换一张试试");
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  return <div className="avatar-upload">
    <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden
      aria-label="选择头像图片" onChange={choose} />
    {source && <div className="avatar-crop">
      <canvas ref={canvasRef} width={256} height={256} aria-label="头像裁剪预览" />
      <label>缩放
        <input type="range" min="1" max="3" step="0.05" value={zoom} aria-label="头像缩放"
          onChange={(e) => setZoom(Number(e.target.value))} />
      </label>
    </div>}
    <div className="avatar-upload-actions">
      <button type="button" className="btn btn-sm" onClick={() => inputRef.current?.click()}>
        <Upload size={14} />{hasImage ? "更换图片" : "上传图片"}
      </button>
      {hasImage && <button type="button" className="btn btn-sm" onClick={() => { setSource(null); setError(""); onRemove(); }}>
        <Trash2 size={14} />移除图片
      </button>}
      <span className="ws-muted">PNG、JPG、WebP、GIF，最大 2MB；动图将使用第一帧。</span>
    </div>
    {error && <div role="alert" style={{ color: "#c2413a", fontSize: 12 }}>{error}</div>}
  </div>;
}

export function ProfileAvatarUpload() {
  const [hasImage, setHasImage] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState("");
  const seq = useRef(0);
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    fetch("/api/avatars/__profile__").then((r) => { if (!cancelled) setHasImage(r.ok); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const save = (data) => {
    const n = ++seq.current;
    setPreview(data);
    setHasImage(true);
    queue.current = queue.current.then(async () => {
      const r = await fetch("/api/profile/avatar", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ avatarImageData: data })
      });
      if (!r.ok) throw new Error((await r.json()).error || "保存头像失败");
      window.dispatchEvent(new Event("blubbo-profile-avatar"));
      if (n === seq.current) setError("");
    }).catch((e) => setError(e.message));
  };

  const remove = () => {
    queue.current = queue.current.then(async () => {
      const r = await fetch("/api/profile/avatar", { method: "DELETE" });
      if (!r.ok) throw new Error("移除头像失败");
      setHasImage(false); setPreview(""); setError("");
      window.dispatchEvent(new Event("blubbo-profile-avatar"));
    }).catch((e) => setError(e.message));
  };

  return <div>
    <AvatarUpload hasImage={hasImage} onChange={save} onRemove={remove} />
    {error && <div role="alert" style={{ color: "#c2413a" }}>{error}</div>}
  </div>;
}
