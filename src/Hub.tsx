import { useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import {
  Search, Plus, X, Minus, StickyNote, Archive, Trash2, Settings as Cog, Hash, Bell, Pin,
  ArchiveRestore, RotateCcw, Eye, EyeOff, Keyboard, FolderOpen,
} from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { RefreshCw, LayoutGrid } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { api, COLORS, Note, Settings, norm, ago, fmtDate, updates } from "./api";

type Tab = "notes" | "archive" | "trash" | "settings";

export default function Hub() {
  const win = getCurrentWindow();
  const [notes, setNotes] = useState<Note[]>([]);
  const [tab, setTab] = useState<Tab>("notes");
  const [q, setQ] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const load = () => api.notes().then(setNotes);
  useEffect(() => {
    load().then(() => requestAnimationFrame(() => { win.show(); win.setFocus(); input.current?.focus(); }));
    const u1 = listen("notes-changed", load);
    const u2 = listen("hub-focus", () => { input.current?.focus(); input.current?.select(); });
    return () => { u1.then((f) => f()); u2.then((f) => f()); };
  }, []);

  const list = useMemo(() => {
    const nq = norm(q.trim());
    return notes
      .filter((n) => (tab === "trash" ? n.trashed : tab === "archive" ? n.archived && !n.trashed : !n.archived && !n.trashed))
      .filter((n) => !tag || n.tags.includes(tag))
      .filter((n) => !nq || norm(n.text).includes(nq))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated - a.updated);
  }, [notes, tab, q, tag]);

  const tags = useMemo(() => {
    const m = new Map<string, number>();
    notes.filter((n) => !n.trashed).forEach((n) => n.tags.forEach((t) => m.set(t, (m.get(t) ?? 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [notes]);

  const count = (t: Tab) => notes.filter((n) => (t === "trash" ? n.trashed : t === "archive" ? n.archived && !n.trashed : !n.archived && !n.trashed)).length;

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") { if (q) setQ(""); else win.hide(); }
      else if (e.ctrlKey && e.key.toLowerCase() === "n") { e.preventDefault(); api.create(); }
      else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "t") { e.preventDefault(); invoke("reopen_last"); }
      else if (e.ctrlKey && e.key.toLowerCase() === "k") { e.preventDefault(); input.current?.focus(); input.current?.select(); }
      else if (e.key === "Enter" && document.activeElement === input.current && list[0]) api.open(list[0].id);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [q, list]);

  const drag = (e: React.MouseEvent) => {
    if (e.button === 0 && !(e.target as HTMLElement).closest("button, input")) win.startDragging();
  };

  return (
    <div className="hub">
      <header className="hub-bar" onMouseDown={drag}>
        <div className="brand"><Logo /> Plume</div>
        <div className="search">
          <Search size={15} />
          <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); if (tab === "settings") setTab("notes"); }}
            placeholder="Rechercher dans toutes les notes…" spellCheck={false} />
          <kbd>Ctrl K</kbd>
        </div>
        <div className="win-btns">
          <button className="primary" onClick={() => api.create()}><Plus size={15} /> Nouvelle note</button>
          <button className="ib" title="Réduire" onClick={() => win.minimize()}><Minus size={15} /></button>
          <button className="ib danger" title="Fermer" onClick={() => win.hide()}><X size={15} /></button>
        </div>
      </header>

      <div className="hub-main">
        <nav className="side">
          <SideItem icon={<StickyNote size={16} />} label="Notes" n={count("notes")} on={tab === "notes" && !tag} click={() => { setTab("notes"); setTag(null); }} />
          <SideItem icon={<Archive size={16} />} label="Archives" n={count("archive")} on={tab === "archive"} click={() => { setTab("archive"); setTag(null); }} />
          <SideItem icon={<Trash2 size={16} />} label="Corbeille" n={count("trash")} on={tab === "trash"} click={() => { setTab("trash"); setTag(null); }} />
          {tags.length > 0 && <div className="side-label">Tags</div>}
          <div className="side-tags">
            {tags.map(([t, n]) => (
              <SideItem key={t} icon={<Hash size={14} />} label={t} n={n} on={tag === t} click={() => { setTab("notes"); setTag(tag === t ? null : t); }} />
            ))}
          </div>
          <div className="side-bottom">
            <SideItem icon={<Eye size={16} />} label="Afficher les notes" click={() => api.showAll()} />
            <SideItem icon={<EyeOff size={16} />} label="Masquer les notes" click={() => api.hideAll()} />
            <SideItem icon={<LayoutGrid size={16} />} label="Ranger les notes" click={() => invoke("arrange_notes")} />
            <SideItem icon={<Cog size={16} />} label="Réglages" on={tab === "settings"} click={() => setTab("settings")} />
          </div>
        </nav>

        <main className="content">
          {tab === "settings" ? <SettingsPane /> : (
            <>
              <div className="content-head">
                <h1>{tag ? `#${tag}` : tab === "notes" ? "Notes" : tab === "archive" ? "Archives" : "Corbeille"}</h1>
                {tab === "trash" && list.length > 0 && <button className="pill ghost" onClick={() => api.emptyTrash()}>Vider la corbeille</button>}
              </div>
              {list.length === 0 ? <Empty tab={tab} q={q} /> : (
                <div className="grid">
                  {list.map((n) => <Card key={n.id} n={n} tab={tab} />)}
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 512 512" aria-hidden>
      <defs>
        <linearGradient id="lg-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#8b7bff" /><stop offset="1" stopColor="#4338ca" /></linearGradient>
        <mask id="lg-m">
          <path d="M404 96C300 98 206 168 186 300l-14 58C262 352 360 300 410 196c18-38 16-74-6-100z" fill="#fff" />
          <path d="M352 296l-58-30M392 222l-48-10M226 176l30 46" stroke="#000" strokeWidth="13" strokeLinecap="round" />
        </mask>
      </defs>
      <rect x="24" y="24" width="464" height="464" rx="112" fill="url(#lg-bg)" />
      <rect width="512" height="512" fill="#fff" mask="url(#lg-m)" />
      <path d="M118 410C200 330 300 220 396 110" stroke="#4f46e5" strokeWidth="15" strokeLinecap="round" fill="none" />
    </svg>
  );
}

function SideItem(p: { icon: React.ReactNode; label: string; n?: number; on?: boolean; click: () => void }) {
  return (
    <button className={`side-item ${p.on ? "on" : ""}`} onClick={p.click}>
      {p.icon}<span className="side-text">{p.label}</span>{p.n !== undefined && <span className="count">{p.n}</span>}
    </button>
  );
}

function Card({ n, tab }: { n: Note; tab: Tab }) {
  const stop = (f: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); f(); };
  return (
    <div className={`card ${n.open ? "is-open" : ""}`} data-color={n.color} onClick={() => tab !== "trash" && api.open(n.id)}>
      <div className="card-body" dangerouslySetInnerHTML={{ __html: n.content || "<p class='muted'>Note vide</p>" }} />
      <div className="card-foot">
        <div className="card-meta">
          {n.pinned && <Pin size={11} />}
          {n.reminder && <span className="chip sm"><Bell size={10} />{fmtDate(n.reminder)}</span>}
          {n.tags.slice(0, 3).map((t) => <span key={t} className="tag">#{t}</span>)}
          <span className="when">{ago(n.updated)}</span>
        </div>
        <div className="card-actions">
          {tab === "notes" && <>
            <button className="ib" title="Archiver" onClick={stop(() => api.setState(n.id, { archived: true }))}><Archive size={14} /></button>
            <button className="ib danger" title="Corbeille" onClick={stop(() => api.setState(n.id, { trashed: true }))}><Trash2 size={14} /></button>
          </>}
          {tab === "archive" && <>
            <button className="ib" title="Désarchiver" onClick={stop(() => api.setState(n.id, { archived: false, open: true }))}><ArchiveRestore size={14} /></button>
            <button className="ib danger" title="Corbeille" onClick={stop(() => api.setState(n.id, { trashed: true }))}><Trash2 size={14} /></button>
          </>}
          {tab === "trash" && <>
            <button className="ib" title="Restaurer" onClick={stop(() => api.setState(n.id, { trashed: false, open: true }))}><RotateCcw size={14} /></button>
            <button className="ib danger" title="Supprimer définitivement" onClick={stop(() => api.remove(n.id))}><X size={14} /></button>
          </>}
        </div>
      </div>
    </div>
  );
}

function Empty({ tab, q }: { tab: Tab; q: string }) {
  const [t, s] = q ? ["Aucun résultat", `Rien ne correspond à « ${q} ».`]
    : tab === "trash" ? ["Corbeille vide", "Les notes supprimées apparaissent ici."]
    : tab === "archive" ? ["Aucune archive", "Archive une note pour la ranger sans la perdre."]
    : ["Aucune note", "Crée ta première note avec Ctrl+Alt+N, où que tu sois."];
  return <div className="empty"><div className="empty-art" /><h3>{t}</h3><p>{s}</p></div>;
}

function SettingsPane() {
  const [s, setS] = useState<Settings | null>(null);
  const [auto, setAuto] = useState(false);
  const [dir, setDir] = useState("");
  useEffect(() => { api.settings().then(setS); api.autostart().then(setAuto); api.dataDir().then(setDir); }, []);
  if (!s) return null;
  const up = (p: Partial<Settings>) => { setS({ ...s, ...p }); api.setSettings(p); };
  return (
    <div className="settings">
      <div className="content-head"><h1>Réglages</h1></div>
      <Row title="Lancer au démarrage de Windows" sub="Tes notes réapparaissent à chaque ouverture de session.">
        <button className={`switch ${auto ? "on" : ""}`} onClick={() => { api.setAutostart(!auto); setAuto(!auto); }}><span /></button>
      </Row>
      <Row title="Thème" sub="Suit Windows par défaut.">
        <div className="seg">
          {(["system", "light", "dark"] as const).map((t) => (
            <button key={t} className={s.theme === t ? "on" : ""} onClick={() => up({ theme: t })}>
              {t === "system" ? "Système" : t === "light" ? "Clair" : "Sombre"}
            </button>
          ))}
        </div>
      </Row>
      <Row title="Couleur des nouvelles notes">
        <div className="swatches">
          {COLORS.map((c) => <button key={c.id} title={c.name} data-color={c.id} className={`sw ${s.defaultColor === c.id ? "sel" : ""}`} onClick={() => up({ defaultColor: c.id })} />)}
        </div>
      </Row>
      <Row title="Taille du texte" sub={`${s.fontSize} px`}>
        <input type="range" min={12} max={20} value={s.fontSize} onChange={(e) => up({ fontSize: +e.target.value })} />
      </Row>
      <div className="side-label"><Keyboard size={13} /> Raccourcis</div>
      <div className="shortcuts">
        {[["Ctrl+Alt+N", "Nouvelle note (partout)"], ["Ctrl+Alt+K", "Ouvrir la recherche (partout)"], ["Ctrl+N", "Nouvelle note"], ["Ctrl+W", "Fermer la note"],
          ["Ctrl+Maj+D", "Épingler au premier plan"], ["Double-clic barre", "Replier la note"], ["Ctrl+1", "Case à cocher"], ["Ctrl+T", "Titre"], ["Ctrl+Maj+T", "Rouvrir la dernière note fermée"], ["Ctrl+Maj+↑ / ↓", "Tout replier / déplier"], ["Ctrl+clic", "Ouvrir un lien"], ["[ ]  ·  #  ·  -", "Checklist · titre · liste"]]
          .map(([k, d]) => <div key={k} className="sc"><kbd>{k}</kbd><span>{d}</span></div>)}
      </div>
      <div className="side-label"><FolderOpen size={13} /> Données</div>
      <p className="muted small">Notes et sauvegardes quotidiennes : <code>{dir}</code></p>
      <div className="side-label"><RefreshCw size={13} /> Mises à jour</div>
      <UpdateRow />
    </div>
  );
}

function UpdateRow() {
  const [v, setV] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "none" | "error">("idle");
  useEffect(() => { getVersion().then(setV); }, []);
  const check = async () => {
    setState("busy");
    try { setState((await updates.check()) ? "idle" : "none"); } catch { setState("error"); }
  };
  const sub = state === "busy" ? "Recherche…" : state === "none" ? "Tu as la dernière version ✓" : state === "error" ? "Impossible de joindre GitHub" : "Vérification automatique au démarrage puis toutes les 6 h";
  return (
    <Row title={`Plume ${v}`} sub={sub}>
      <button className="pill" onClick={check} disabled={state === "busy"}>Rechercher</button>
    </Row>
  );
}

function Row(p: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="row">
      <div><div className="row-title">{p.title}</div>{p.sub && <div className="row-sub">{p.sub}</div>}</div>
      {p.children}
    </div>
  );
}
