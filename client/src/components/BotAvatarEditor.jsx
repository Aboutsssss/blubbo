import React from "react";
import BotAvatar, { BLOB_COLORS, BLOB_SHAPES, resolveBlob } from "./BotAvatar.jsx";
import AvatarUpload from "./AvatarUpload.jsx";

export default function BotAvatarEditor({ form, setForm, primaryBotId }) {
  const type = form.avatarType || "blob";
  const { color, shape } = resolveBlob(form);
  const isPrimary = form.isPrimary !== undefined ? form.isPrimary : Boolean(form.id && form.id === primaryBotId);
  const emojis = ["🤖", "👁️", "🛍️", "🧠", "✍️", "💻", "📊", "🎨", "🐾", "🚀", "📚", "🔍"];

  return (
    <>
      <div className="form-field full">
        <label>头像</label>
        <div className="avatar-editor">
          <div className="avatar-editor-top">
            <BotAvatar bot={form} size={64} primary={isPrimary} />
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="checkbox-row">
                <button type="button" className={"btn btn-sm " + (type === "blob" ? "btn-primary" : "")}
                  aria-pressed={type === "blob"} onClick={() => setForm((f) => ({ ...f, avatarType: "blob", avatarImage: "", avatarImageData: undefined, removeAvatarImage: true }))}>
                  使用形状
                </button>
                <button type="button" className={"btn btn-sm " + (type === "emoji" ? "btn-primary" : "")}
                  aria-pressed={type === "emoji"} onClick={() => setForm((f) => ({ ...f, avatarType: "emoji", avatarImage: "", avatarImageData: undefined, removeAvatarImage: true }))}>
                  使用 Emoji
                </button>
              </div>
              {type === "blob" && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 12, color: "var(--text-muted)" }}>
                  <span>{form.avatarColor ? "已自定义颜色" : "颜色由智能体 ID 自动生成"}</span>
                  {(form.avatarColor || form.avatarShape) && (
                    <button type="button" className="btn btn-sm"
                      onClick={() => setForm((f) => ({ ...f, avatarColor: "", avatarShape: "" }))}>
                      恢复默认外观
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <AvatarUpload key={form.id || "new"} hasImage={type === "image" && Boolean(form.avatarImageData || form.avatarImage)}
            onChange={(data) => setForm((f) => ({ ...f, avatarType: "image", avatarImageData: data, removeAvatarImage: false }))}
            onRemove={() => setForm((f) => ({ ...f, avatarType: "blob", avatarImage: "", avatarImageData: undefined, removeAvatarImage: true }))} />

          {type !== "emoji" ? (
            <>
              <div>
                <div className="avatar-editor-label">颜色</div>
                <div className="avatar-options">
                  {BLOB_COLORS.map((c) => (
                    <button key={c.value} type="button" title={c.label} aria-label={"颜色：" + c.label}
                      aria-pressed={color.toLowerCase() === c.value}
                      className={"avatar-color " + (color.toLowerCase() === c.value ? "selected" : "")}
                      style={{ background: c.value }}
                      onClick={() => setForm((f) => ({ ...f, avatarColor: c.value }))} />
                  ))}
                  <label className="avatar-custom-color" title="自定义颜色">
                    <input type="color" aria-label="自定义头像颜色" value={color}
                      onChange={(e) => setForm((f) => ({ ...f, avatarColor: e.target.value }))} />
                  </label>
                </div>
              </div>
              <div>
                <div className="avatar-editor-label">形状</div>
                <div className="avatar-options" role="group" aria-label="头像形状">
                  {BLOB_SHAPES.map((s) => (
                    <button key={s.id || "circle"} type="button" title={s.label} aria-label={"形状：" + s.label}
                      aria-pressed={type === "blob" && shape.id === s.id}
                      className={"avatar-shape " + (type === "blob" && shape.id === s.id ? "selected" : "")}
                      onClick={() => setForm((f) => ({
                        ...f,
                        avatarShape: s.id,
                        ...(f.avatarType === "image" ? { avatarType: "blob", avatarImage: "", avatarImageData: undefined, removeAvatarImage: true } : {})
                      }))}>
                      <BotAvatar bot={{ ...form, avatarShape: s.id }} size={34} forceBlob />
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="avatar-options">
              {emojis.map((em) => (
                <button key={em} type="button"
                  className={"btn btn-sm " + (form.avatar === em ? "btn-primary" : "")}
                  onClick={() => setForm((f) => ({ ...f, avatar: em }))}>
                  {em}
                </button>
              ))}
              <input className="text-input" style={{ width: 80 }} aria-label="自定义 Emoji"
                value={form.avatar || ""} onChange={(e) => setForm((f) => ({ ...f, avatar: e.target.value }))} />
            </div>
          )}
        </div>
      </div>
      <div className="form-field full">
        <label className={"checkbox-pill " + (isPrimary ? "checked" : "")} style={{ alignSelf: "flex-start" }}>
          <input type="checkbox" checked={isPrimary}
            onChange={(e) => setForm((f) => ({ ...f, isPrimary: e.target.checked }))} />
          设为主要智能体（显示在侧边栏顶部，带星标）
        </label>
      </div>
    </>
  );
}
