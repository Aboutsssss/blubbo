import React, { useCallback, useEffect, useRef, useState } from "react";
import PetSprite from "./PetSprite.jsx";

const SIZE_PX = { small: 120, medium: 140, large: 160 };

async function json(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "请求失败");
  return data;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function PetSettings({ settings, bots, primaryBotId, onSaveSettings, onOpenConversation, onChangeTab }) {
  const [pets, setPets] = useState([]);
  const [selectedId, setSelectedId] = useState(settings?.petId || "blubbo-girl");
  const [imageModel, setImageModel] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const enabled = settings?.petEnabled !== false;
  const sizePx = Number(settings?.petSizePx) || SIZE_PX[settings?.petSize] || 140;

  const refresh = useCallback(async () => {
    try {
      const data = await json("/api/pets");
      setPets(data.pets || []);
      setSelectedId(data.selectedId);
      setImageModel(data.imageModel);
      setError("");
    } catch (err) { setError(err.message); }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const select = async (id) => {
    try {
      await json("/api/pets/select", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      setSelectedId(id);
      window.dispatchEvent(new CustomEvent("blubbo-pet-changed"));
      setNotice("已选择桌宠");
    } catch (err) { setError(err.message); }
  };

  const remove = async (pet) => {
    if (!window.confirm("删除桌宠「" + pet.name + "」？")) return;
    try {
      await json("/api/pets/" + encodeURIComponent(pet.id), { method: "DELETE" });
      window.dispatchEvent(new CustomEvent("blubbo-pet-changed"));
      await refresh();
    } catch (err) { setError(err.message); }
  };

  const importZip = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const data = await fileToBase64(file);
      const result = await json("/api/pets/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data, name: file.name.replace(/\.zip$/i, "") }) });
      setNotice("已导入「" + result.name + "」" + (result.sourceFormat === "codex" ? "（按 Codex/Petdex 格式识别）" : ""));
      await refresh();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ""; }
  };

  const createPet = async () => {
    setBusy(true);
    try {
      const result = await json("/api/pets/create-chat", { method: "POST" });
      onOpenConversation?.(result.conversation.id);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };

  const connected = (bots.find((b) => b.id === primaryBotId) || bots[0])?.name || "暂无智能体";

  return (
    <div className="pet-settings">
      <div className="settings-card">
        <div className="pet-settings-head">
          <h3>桌宠</h3>
          <div className="pet-settings-actions">
            <button type="button" className="btn" onClick={refresh}>刷新</button>
            <button type="button" className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>导入</button>
            <input ref={fileRef} type="file" accept=".zip,application/zip" hidden aria-label="导入桌宠 ZIP" onChange={(e) => importZip(e.target.files?.[0])} />
            <button type="button" className="btn btn-primary pet-create-btn" disabled={busy} onClick={createPet}>创建桌宠</button>
          </div>
        </div>
        <p className="pet-settings-hint">选择一个桌宠，或导入 Codex / Petdex 的桌宠文件夹 ZIP（包含 pet.json 和 spritesheet.webp/png）。</p>
        {imageModel && !imageModel.configured && (
          <p className="pet-settings-warn">尚未配置生图模型，创建桌宠需要生图模型。<button type="button" className="link-btn" onClick={() => onChangeTab?.("models")}>前往模型管理</button></p>
        )}
        {error && <p className="pet-settings-error" role="alert">{error}</p>}
        {notice && <p className="pet-settings-notice" role="status">{notice}</p>}
        <div className="pet-grid">
          {pets.map((pet) => (
            <div key={pet.id} className={"pet-card" + (pet.id === selectedId ? " selected" : "")} data-pet-id={pet.id}>
              <div className="pet-card-preview"><PetSprite pet={pet} state="idle" width={96} /></div>
              <div className="pet-card-name" title={pet.name}>{pet.name}</div>
              <div className="pet-card-meta">{pet.builtin ? "内置" : pet.sourceFormat === "codex" ? "导入 · Codex" : "自定义"} · {pet.states.length} 个动作</div>
              <div className="pet-card-actions">
                {pet.id === selectedId
                  ? <span className="pet-card-current">使用中</span>
                  : <button type="button" className="btn" onClick={() => select(pet.id)}>选择</button>}
                <a className="btn" href={"/api/pets/" + encodeURIComponent(pet.id) + "/export"} download>导出</a>
                {!pet.builtin && <button type="button" className="btn" onClick={() => remove(pet)}>删除</button>}
              </div>
            </div>
          ))}
          {!pets.length && <div className="ws-muted">没有桌宠</div>}
        </div>
      </div>

      <div className="settings-card">
        <div className="settings-row">
          <div><div className="settings-row-label">显示桌宠</div><div className="settings-row-hint">在应用窗口右下角显示桌宠。</div></div>
          <button type="button" className="btn" onClick={() => onSaveSettings({ petEnabled: !enabled })}>{enabled ? "已开启" : "已关闭"}</button>
        </div>
        <div className="settings-row">
          <div><div className="settings-row-label">桌宠大小</div><div className="settings-row-hint">{sizePx}px</div></div>
          <input type="range" min="80" max="260" step="4" value={sizePx} aria-label="桌宠大小"
            onChange={(e) => onSaveSettings({ petSizePx: Number(e.target.value) })} />
        </div>
        <div className="settings-row">
          <div><div className="settings-row-label">桌宠连接的 Bot</div><div className="settings-row-hint">桌宠对话跟随主要智能体，切换主要智能体后会自动更换。</div></div>
          <span>{connected}</span>
        </div>
        <div className="settings-row">
          <div><div className="settings-row-label">气泡频率</div></div>
          <select className="select-input" value={settings?.petBubbleFrequency || "normal"} onChange={(e) => onSaveSettings({ petBubbleFrequency: e.target.value })}>
            <option value="off">关闭</option>
            <option value="rare">较少</option>
            <option value="normal">正常</option>
            <option value="often">频繁</option>
          </select>
        </div>
      </div>
    </div>
  );
}
