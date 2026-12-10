import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { Feather, X, ArrowRight, Check } from "lucide-react";
import { updates, UpdateInfo } from "./api";

export default function UpdateView() {
  const win = getCurrentWindow();
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    updates.pending().then((i) => { setInfo(i); requestAnimationFrame(() => { win.show(); win.setFocus(); }); });
    const un = listen<[number, number | null]>("update-progress", (e) => {
      const [done, total] = e.payload;
      setPct(total ? Math.min(100, Math.round((done / total) * 100)) : null);
    });
    return () => { un.then((f) => f()); };
  }, []);

  const install = async () => {
    setPct(0); setErr("");
    try { await updates.install(); } catch (e) { setErr(String(e)); setPct(null); }
  };

  if (!info) return <div className="upd" />;
  const busy = pct !== null;
  return (
    <div className="upd">
      <header className="upd-bar" onMouseDown={(e) => { if (!(e.target as HTMLElement).closest("button")) win.startDragging(); }}>
        <span />
        {!busy && <button className="ib danger" title="Plus tard" onClick={() => win.close()}><X size={15} /></button>}
      </header>
      <div className="upd-hero"><div className="upd-icon"><Feather size={22} /></div></div>
      <h2>Plume {info.version} est disponible</h2>
      <p className="muted">Tu utilises la version {info.current}.</p>
      {info.notes && (
        <ul className="upd-notes">
          {info.notes.split("\n").map((l) => l.replace(/^\s*[-•*]\s*/, "").trim()).filter(Boolean).map((l, i) => (
            <li key={i}><Check size={13} /><span>{l}</span></li>
          ))}
        </ul>
      )}
      {err && <p className="upd-err">{err}</p>}
      <div className="upd-actions">
        {busy ? (
          <div className="upd-progress"><div style={{ width: `${pct ?? 35}%` }} className={pct === null ? "indet" : ""} /><span>{pct !== null ? `Téléchargement… ${pct} %` : "Téléchargement…"}</span></div>
        ) : (
          <>
            <button className="pill ghost" onClick={() => win.close()}>Plus tard</button>
            <button className="primary" onClick={install}>Mettre à jour <ArrowRight size={15} /></button>
          </>
        )}
      </div>
    </div>
  );
}
