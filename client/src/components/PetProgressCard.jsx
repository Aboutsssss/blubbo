import React, { useState } from "react";

const STAGE_LABEL = {
  analysed: "已分析角色",
  generated: "已生成动作条带",
  processed: "已合成精灵图",
  saved: "已保存到桌宠库",
  "needs-image-model": "缺少生图模型"
};

export default function PetProgressCard({ card }) {
  const [used, setUsed] = useState(false);
  const [error, setError] = useState("");
  if (!card) return null;
  const usePet = async () => {
    try {
      const res = await fetch("/api/pets/select", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: card.petId }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "设置失败");
      setUsed(true);
      window.dispatchEvent(new CustomEvent("blubbo-pet-changed"));
    } catch (err) { setError(err.message); }
  };
  return (
    <div className="pet-progress-card" data-stage={card.stage}>
      <div className="pet-progress-head">
        <strong>桌宠制作{card.name ? " · " + card.name : ""}</strong>
        <span>{STAGE_LABEL[card.stage] || card.stage}</span>
      </div>
      {card.character && card.stage === "analysed" && <div className="pet-progress-character">{card.character}</div>}
      {card.states?.length > 0 ? (
        <div className="pet-progress-states">
          {card.states.map((s) => (
            <figure key={s.id}>
              <img src={s.previewUrl} alt={s.label} />
              <figcaption>{s.label}</figcaption>
            </figure>
          ))}
        </div>
      ) : card.strips?.length > 0 ? (
        <div className="pet-progress-strips">
          {card.strips.map((s) => <img key={s.id} src={s.url} alt={s.id} title={s.id} />)}
        </div>
      ) : null}
      {card.needsImageModel && (
        <div className="pet-progress-foot">
          <span>创建桌宠需要生图模型，当前还没有配置。</span>
          <button type="button" className="btn" onClick={() => window.dispatchEvent(new CustomEvent("blubbo-open-settings", { detail: { tab: "models" } }))}>前往模型管理</button>
        </div>
      )}
      {card.petId && (
        <div className="pet-progress-foot">
          <button type="button" className="btn btn-primary" disabled={used} onClick={usePet}>{used ? "正在使用" : "使用这个桌宠"}</button>
          {error && <span className="pet-settings-error">{error}</span>}
        </div>
      )}
    </div>
  );
}
