import { useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import {
  Search, Plus, X, Minus, StickyNote, Archive, Trash2, Settings as Cog, Hash, Bell, Pin,
  ArchiveRestore, RotateCcw, Eye, EyeOff, Keyboard, FolderOpen, ArrowUpDown,
} from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { RefreshCw, LayoutGrid, Square, Copy, Pencil } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { api, COLORS, Note, Settings, norm, ago, fmtDate, updates, projects as projApi, Project, PROJECT_COLORS, ai, AiStatus, backups, BackupInfo, setPlumo, sync, SyncInfo, isLate, lateBy, taskCounts, searchWords, snippet } from "./api";
import { emit } from "@tauri-apps/api/event";
import { FolderKanban, Monitor } from "lucide-react";
import { PlumoIcon, AiSetup } from "./Ai";
import { Pick, PickOption } from "./Pick";
import { save as saveDialog, open as openDialog, ask } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Download, Upload, Save, Cloud, CloudOff } from "lucide-react";
import Mascot, { Mood, AvatarArt, KINDS, HUES, Kind } from "./Mascot";
import Tour from "./Tour";

const openTasks = (n: Note) => taskCounts(n.content).open;
const doneTasks = (n: Note) => taskCounts(n.content).done;
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Bonne nuit" : h < 12 ? "Bonjour" : h < 18 ? "Bon après-midi" : "Bonsoir";
}

type Tab = "notes" | "archive" | "trash" | "settings";

export default function Hub() {
  const win = getCurrentWindow();
  const [notes, setNotes] = useState<Note[]>([]);
  const [tab, setTab] = useState<Tab>("notes");
  const [q, setQ] = useState("");
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [tour, setTour] = useState(false);
  useEffect(() => { api.settings().then((st) => { if (!st.tourDone) setTour(true); }); const u = listen("show-tour", () => setTour(true)); return () => { u.then((f) => f()); }; }, []);
  const endTour = (create: boolean) => { setTour(false); api.setSettings({ tourDone: true }); if (create) api.create(); };
  const moveTo = async (id: string, patch: Partial<Note>, state?: { archived?: boolean; trashed?: boolean }) => {
    if (state) await api.setState(id, state);
    if (Object.keys(patch).length) await api.update(id, patch);
    load();
  };
  const [sort, setSortS] = useState<Sort>(() => (localStorage.getItem("plume.sort") as Sort) || "updated");
  const setSort = (s: Sort) => { setSortS(s); localStorage.setItem("plume.sort", s); };
  const [tag, setTag] = useState<string | null>(null);
  const [projs, setProjs] = useState<Project[]>([]);
  const [proj, setProj] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const load = () => { projApi.list().then(setProjs); return api.notes().then(setNotes); };
  const pick = (t: Tab, tg: string | null = null, p: string | null = null) => { setTab(t); setTag(tg); setProj(p); };
  const newNote = async () => {
    const n = await api.create();
    if (proj) { await api.update(n.id, { project: proj }); emit("note-external"); }
  };
  const focusProject = (id: string | null) => { projApi.focus(id); setFocused(id); };
  useEffect(() => {
    load().then(() => requestAnimationFrame(() => { win.show(); win.setFocus(); input.current?.focus(); }));
    const u1 = listen("notes-changed", load);
    const u2 = listen("hub-focus", () => { input.current?.focus(); input.current?.select(); });
    return () => { u1.then((f) => f()); u2.then((f) => f()); };
  }, []);

  const list = useMemo(() => {
    const words = searchWords(q);
    return notes
      .filter((n) => (tab === "trash" ? n.trashed : tab === "archive" ? n.archived && !n.trashed : !n.archived && !n.trashed))
      .filter((n) => !tag || n.tags.includes(tag))
      .filter((n) => !proj || n.project === proj)
      .filter((n) => { if (!words.length) return true; const t = norm(n.text); return words.every((w) => t.includes(w)); })
      .sort(SORTS[sort].cmp);
  }, [notes, tab, q, tag, proj, sort]);
  const groups = useMemo(() => groupByDate(list, sort), [list, sort]);
  const words = useMemo(() => searchWords(q), [q]);
  // résultat choisi au clavier (flèches + Entrée depuis la recherche)
  const [sel, setSel] = useState(0);
  useEffect(() => setSel(0), [q, tab, tag, proj]);
  // « Annuler » après un archivage ou une mise à la corbeille
  const [toast, setToast] = useState<{ msg: string; undo: () => void; k: number } | null>(null);
  useEffect(() => {
    undoToast = (msg, undo) => setToast({ msg, undo, k: Date.now() });
    return () => { undoToast = () => {}; };
  }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t); }, [toast]);
  const openCount = list.filter((n) => n.open).length;

  const active = notes.filter((n) => !n.archived && !n.trashed);
  const todo = active.reduce((s, n) => s + openTasks(n), 0);
  const late = active.filter(isLate).length;
  const done = active.reduce((s, n) => s + doneTasks(n), 0);
  const hour = new Date().getHours();
  const mood: Mood = hour >= 23 || hour < 6 ? "sleepy" : done > 0 && todo === 0 ? "happy" : "idle";
  const projName = projs.find((p) => p.id === proj);

  const tags = useMemo(() => {
    const m = new Map<string, number>();
    notes.filter((n) => !n.trashed).forEach((n) => n.tags.forEach((t) => m.set(t, (m.get(t) ?? 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [notes]);

  const count = (t: Tab) => notes.filter((n) => (t === "trash" ? n.trashed : t === "archive" ? n.archived && !n.trashed : !n.archived && !n.trashed)).length;

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") { if (q) setQ(""); else win.hide(); }
      else if (e.ctrlKey && e.key.toLowerCase() === "n") { e.preventDefault(); newNote(); }
      else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "t") { e.preventDefault(); invoke("reopen_last"); }
      else if (e.ctrlKey && e.key.toLowerCase() === "k") { e.preventDefault(); input.current?.focus(); input.current?.select(); }
      else if (document.activeElement === input.current && (e.key === "ArrowDown" || e.key === "ArrowUp") && list.length) {
        e.preventDefault();
        setSel((s) => Math.max(0, Math.min(list.length - 1, s + (e.key === "ArrowDown" ? 1 : -1))));
      }
      else if (e.key === "Enter" && document.activeElement === input.current && list[sel] && tab !== "trash") api.open(list[sel].id);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [q, list, proj, sel, tab]);

  const drag = (e: React.MouseEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button, input")) return;
    if (e.detail === 2) win.toggleMaximize();
    else win.startDragging();
  };
  const [maxed, setMaxed] = useState(false);
  useEffect(() => {
    win.isMaximized().then(setMaxed);
    const u = win.onResized(() => win.isMaximized().then(setMaxed));
    return () => { u.then((f) => f()); };
  }, []);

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
          <button className="primary" onClick={newNote}><Plus size={15} /> Nouvelle note</button>
          <button className="ib" title="Réduire" onClick={() => win.minimize()}><Minus size={15} /></button>
          <button className="ib" title={maxed ? "Restaurer" : "Agrandir"} onClick={() => win.toggleMaximize()}>{maxed ? <Copy size={13} /> : <Square size={13} />}</button>
          <button className="ib danger" title="Fermer" onClick={() => win.hide()}><X size={15} /></button>
        </div>
      </header>

      <div className="hub-main">
        <nav className={`side ${dragging ? "dragging" : ""}`}>
          <SideItem icon={<StickyNote size={16} />} label="Notes" n={count("notes")} on={tab === "notes" && !tag && !proj} click={() => pick("notes")} drop={dropTarget("notes", over, setOver, (id) => moveTo(id, { project: null }, { archived: false, trashed: false }))} />
          <SideItem icon={<Archive size={16} />} label="Archives" n={count("archive")} on={tab === "archive"} click={() => pick("archive")} drop={dropTarget("archive", over, setOver, (id) => moveTo(id, {}, { archived: true }))} />
          <SideItem icon={<Trash2 size={16} />} label="Corbeille" n={count("trash")} on={tab === "trash"} click={() => pick("trash")} drop={dropTarget("trash", over, setOver, (id) => moveTo(id, {}, { trashed: true }))} />
          <div className="side-tags">
            <div className="side-label with-act">
              <span><FolderKanban size={13} /> Projets</span>
              <button className="ib xs" title="Nouveau projet" onClick={() => setAdding(true)}><Plus size={13} /></button>
            </div>
            {projs.map((p) => (
              <div key={p.id} className={`proj-row ${proj === p.id ? "on" : ""}`}>
                <button className="side-item" onClick={() => pick("notes", null, proj === p.id ? null : p.id)} {...dropTarget(p.id, over, setOver, (id) => moveTo(id, { project: p.id }))}>
                  <span className="proj-dot" style={{ background: p.color }} />
                  <span className="side-text">{p.name}</span>
                  <span className="count">{active.filter((n) => n.project === p.id).length}</span>
                </button>
                <button className={`ib xs proj-act ${focused === p.id ? "on" : ""}`} title={focused === p.id ? "Réafficher toutes les notes" : "N'afficher que ce projet sur le bureau"}
                  onClick={() => focusProject(focused === p.id ? null : p.id)}><Monitor size={13} /></button>
              </div>
            ))}
            {adding && <NewProject n={projs.length} done={(p) => { setAdding(false); if (p) load(); }} />}
            {!adding && projs.length === 0 && <button className="side-hint" onClick={() => setAdding(true)}>+ Créer un projet</button>}
            {tags.length > 0 && <div className="side-label">Tags</div>}
            {tags.map(([t, n]) => (
              <SideItem key={t} icon={<Hash size={14} />} label={t} n={n} on={tag === t} click={() => pick("notes", tag === t ? null : t)} />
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
              {tab === "notes" && !tag && !proj && !q ? (
                <div className="hero">
                  <Mascot mood={mood} />
                  <div>
                    <h1>{greeting()} 👋</h1>
                    <p>{late > 0 && <b className="hero-late"><Bell size={13} /> {late} rappel{late > 1 ? "s" : ""} en retard · </b>}{todo > 0 ? `${todo} tâche${todo > 1 ? "s" : ""} à faire` : done > 0 ? "Tout est coché, bravo !" : "Rien d'urgent pour l'instant"} · {active.length} note{active.length > 1 ? "s" : ""}</p>
                  </div>
                </div>
              ) : (
                <div className="content-head">
                  <h1>{projName ? <><span className="proj-dot big" style={{ background: projName.color }} />{projName.name}</> : tag ? `#${tag}` : tab === "notes" ? "Notes" : tab === "archive" ? "Archives" : "Corbeille"}</h1>
                  {projName && <ProjectActions p={projName} onDeleted={() => { setProj(null); load(); }} />}
                  {tab === "trash" && list.length > 0 && <button className="pill ghost" onClick={async () => { if (await ask(`Supprimer définitivement ${list.length > 1 ? `les ${list.length} notes de la corbeille` : "la note de la corbeille"} ? C'est sans retour.`, { title: "Vider la corbeille", kind: "warning", okLabel: "Supprimer", cancelLabel: "Annuler" })) api.emptyTrash(); }}>Vider la corbeille</button>}
                </div>
              )}
              {list.length === 0 ? <Empty tab={tab} q={q} /> : (
                <>
                  <div className="list-bar">
                    <span className="muted small">
                      {list.length} note{list.length > 1 ? "s" : ""}
                      {tab === "notes" && <> · <span className="open-dot" /> {openCount} ouverte{openCount > 1 ? "s" : ""} sur le bureau</>}
                    </span>
                    <Pick title="Trier les notes" icon={<ArrowUpDown size={13} />} value={sort} onChange={(v) => setSort(v as Sort)}
                      options={(Object.keys(SORTS) as Sort[]).map((k) => ({ value: k, label: SORTS[k].label }))} />
                  </div>
                  {groups.map((g, gi) => (
                    <section key={g.label || gi}>
                      {g.label && <div className="grp-label">{g.label}<span>{g.items.length}</span></div>}
                      <div className="grid">
                        {g.items.map((n) => <Card key={n.id} n={n} tab={tab} i={list.indexOf(n)} sel={!!q && list[sel]?.id === n.id} words={words} sort={sort} project={projs.find((p) => p.id === n.project)} onDrag={(on) => { setDragging(on); if (!on) setOver(null); }} />)}
                      </div>
                    </section>
                  ))}
                </>
              )}
            </>
          )}
        </main>
      </div>
      {toast && (
        <div key={toast.k} className="undo-toast" role="status">
          <span>{toast.msg}</span>
          <button onClick={() => { toast.undo(); setToast(null); }}>Annuler</button>
          <button className="ib xs" title="Fermer" onClick={() => setToast(null)}><X size={13} /></button>
        </div>
      )}
      {tour && <Tour onClose={endTour} />}
    </div>
  );
}

function NewProject({ n, done }: { n: number; done: (p: Project | null) => void }) {
  const [name, setName] = useState("");
  const color = PROJECT_COLORS[n % PROJECT_COLORS.length];
  const save = async () => { done(name.trim() ? await projApi.save({ id: "", name: name.trim(), color }) : null); };
  return (
    <div className="proj-new">
      <span className="proj-dot" style={{ background: color }} />
      <input autoFocus value={name} placeholder="Nom du projet" onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { e.stopPropagation(); done(null); } }} onBlur={save} />
    </div>
  );
}

function ProjectActions({ p, onDeleted }: { p: Project; onDeleted: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [name, setName] = useState(p.name);
  useEffect(() => setName(p.name), [p.id, p.name]);
  const rename = () => { const v = name.trim(); if (!v) setName(p.name); else if (v !== p.name) projApi.save({ ...p, name: v }); };
  return (
    <div className="proj-actions">
      <label className="proj-rename" title="Renommer le projet">
        <Pencil size={12} />
        <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onBlur={rename}
          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { setName(p.name); e.stopPropagation(); } }} />
      </label>
      {PROJECT_COLORS.map((c) => (
        <button key={c} className={`proj-sw ${p.color === c ? "sel" : ""}`} style={{ background: c }} title="Couleur du projet"
          onClick={() => projApi.save({ ...p, color: c })} />
      ))}
      <button className={`pill ghost ${confirm ? "danger" : ""}`} onClick={() => (confirm ? projApi.remove(p.id).then(onDeleted) : setConfirm(true))}>
        {confirm ? "Confirmer la suppression" : "Supprimer le projet"}
      </button>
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

/* ---------- glisser-déposer des cartes ---------- */
const DND = "application/x-plume-note";
let dragId: string | null = null;
let undoToast: (msg: string, undo: () => void) => void = () => {};
function dropTarget(key: string, over: string | null, setOver: (k: string | null) => void, onDrop: (id: string) => void) {
  return {
    "data-drop": over === key ? "over" : undefined,
    onDragOver: (e: React.DragEvent) => { if (dragId) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (over !== key) setOver(key); } },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData(DND) || dragId; if (id) onDrop(id); },
  };
}

function SideItem(p: { icon: React.ReactNode; label: string; n?: number; on?: boolean; click: () => void; drop?: object }) {
  return (
    <button className={`side-item ${p.on ? "on" : ""}`} onClick={p.click} {...p.drop}>
      {p.icon}<span className="side-text">{p.label}</span>{p.n !== undefined && <span className="count">{p.n}</span>}
    </button>
  );
}

type Sort = "updated" | "created" | "open" | "alpha";
const titleOf = (n: Note) => (n.text.split("\n").find((l) => l.trim()) || "").trim().toLocaleLowerCase("fr");
const SORTS: Record<Sort, { label: string; cmp: (a: Note, b: Note) => number }> = {
  updated: { label: "Dernière modification", cmp: (a, b) => b.updated - a.updated },
  created: { label: "Date de création", cmp: (a, b) => b.created - a.created },
  open: { label: "Ouvertes d'abord", cmp: (a, b) => Number(b.open) - Number(a.open) || b.updated - a.updated },
  alpha: { label: "Titre (A → Z)", cmp: (a, b) => titleOf(a).localeCompare(titleOf(b), "fr") || b.updated - a.updated },
};

/** Date sorts are split into readable buckets: Aujourd'hui, Hier, Cette semaine… */
function groupByDate(list: Note[], sort: Sort): { label: string | null; items: Note[] }[] {
  if (sort !== "updated" && sort !== "created") return [{ label: null, items: list }];
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const t0 = day.getTime(), D = 86400000;
  const buckets: [string, number][] = [["Aujourd'hui", t0], ["Hier", t0 - D], ["Cette semaine", t0 - 6 * D], ["Ce mois-ci", t0 - 29 * D], ["Plus ancien", -Infinity]];
  const out: { label: string; items: Note[] }[] = [];
  for (const n of list) {
    const t = sort === "created" ? n.created : n.updated;
    const label = buckets.find(([, from]) => t >= from)![0];
    const last = out[out.length - 1];
    if (last && last.label === label) last.items.push(n); else out.push({ label, items: [n] });
  }
  return out;
}

function Card({ n, tab, i, sel, words, sort, project, onDrag }: { n: Note; tab: Tab; i: number; sel: boolean; words: string[]; sort: Sort; project?: Project; onDrag: (on: boolean) => void }) {
  const stop = (f: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); f(); };
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (sel) ref.current?.scrollIntoView({ block: "nearest" }); }, [sel]);
  // une seule lettre surlignerait tout : l'extrait n'apparaît qu'à partir de 2 lettres
  const hit = useMemo(() => (words.some((w) => w.length > 1) ? snippet(n.text, words.filter((w) => w.length > 1)) : []), [n.text, words]);
  const archive = () => { const was = n.open; api.setState(n.id, { archived: true }); undoToast("Note archivée", () => api.setState(n.id, { archived: false, open: was })); };
  const trash = () => { const was = n.open; api.setState(n.id, { trashed: true }); undoToast("Note mise à la corbeille", () => api.setState(n.id, { trashed: false, open: was })); };
  return (
    <div ref={ref} className={`card ${n.open && tab === "notes" ? "is-open" : tab === "notes" ? "is-closed" : ""} ${sel ? "kb-sel" : ""}`} data-color={n.color} style={{ animationDelay: `${Math.min(i, 12) * 35}ms` }}
      onClick={() => tab !== "trash" && api.open(n.id)} draggable
      onDragStart={(e) => { dragId = n.id; e.dataTransfer.setData(DND, n.id); e.dataTransfer.effectAllowed = "move"; onDrag(true); }}
      onDragEnd={() => { dragId = null; onDrag(false); }}>
      <div className="card-body" dangerouslySetInnerHTML={{ __html: n.content || "<p class='muted'>Note vide</p>" }} />
      {hit.length > 0 && <div className="card-hit">{hit.map((p, k) => p.hit ? <mark key={k}>{p.t}</mark> : <span key={k}>{p.t}</span>)}</div>}
      <div className="card-foot">
        <div className="card-meta">
          {n.open && tab === "notes" && <span className="open-badge" title="Cette note est affichée sur le bureau"><span className="open-dot" />Ouverte</span>}
          {project && <span className="proj-chip"><span className="proj-dot" style={{ background: project.color }} />{project.name}</span>}
          {n.pinned && <Pin size={11} />}
          {n.reminder && <span className={`chip sm ${isLate(n) ? "late" : ""}`}><Bell size={10} />{isLate(n) ? lateBy(n.reminder) : fmtDate(n.reminder)}</span>}
          {n.tags.slice(0, 3).map((t) => <span key={t} className="tag">#{t}</span>)}
          <span className="when" title={`Créée ${fmtDate(n.created)} · modifiée ${fmtDate(n.updated)}`}>{sort === "created" ? `créée ${ago(n.created)}` : ago(n.updated)}</span>
        </div>
        <div className="card-actions">
          {tab === "notes" && <>
            <button className="ib" title={n.open ? "Fermer (retirer du bureau)" : "Ouvrir sur le bureau"} onClick={stop(() => n.open ? api.setState(n.id, { open: false }) : api.open(n.id))}>{n.open ? <EyeOff size={14} /> : <Eye size={14} />}</button>
            <button className="ib" title="Archiver" onClick={stop(archive)}><Archive size={14} /></button>
            <button className="ib danger" title="Corbeille" onClick={stop(trash)}><Trash2 size={14} /></button>
          </>}
          {tab === "archive" && <>
            <button className="ib" title="Désarchiver" onClick={stop(() => api.setState(n.id, { archived: false, open: true }))}><ArchiveRestore size={14} /></button>
            <button className="ib danger" title="Corbeille" onClick={stop(trash)}><Trash2 size={14} /></button>
          </>}
          {tab === "trash" && <>
            <button className="ib" title="Restaurer" onClick={stop(() => api.setState(n.id, { trashed: false, open: true }))}><RotateCcw size={14} /></button>
            <button className="ib danger" title="Supprimer définitivement" onClick={stop(async () => { if (await ask("Supprimer cette note définitivement ? C'est sans retour.", { title: "Supprimer la note", kind: "warning", okLabel: "Supprimer", cancelLabel: "Annuler" })) api.remove(n.id); })}><X size={14} /></button>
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


function AvatarPicker({ s, up }: { s: Settings; up: (p: Partial<Settings>) => void }) {
  const kind = (KINDS.some((k) => k.id === s.avatar) ? s.avatar : "plumo") as Kind;
  const hue = s.avatarColor && HUES[s.avatarColor] ? s.avatarColor : "violet";
  const [name, setName] = useState(s.avatarName || "");
  const saveName = () => { if ((s.avatarName || "") !== name.trim()) up({ avatarName: name.trim() }); };
  const shown = name.trim() || "Plumo";
  return (
    <div className="avatar-pick">
      <div className="av-preview"><AvatarArt mood="happy" size={84} avatar={{ kind, hue, name: shown }} /></div>
      <div className="av-opts">
        <div className="muted small">Visible sur le bureau, dans le hub et la visite guidée.</div>
        <div className="av-kinds">
          {KINDS.map((k) => (
            <button key={k.id} className={`av-kind ${k.id === kind ? "on" : ""}`} title={k.label} onClick={() => up({ avatar: k.id })}>
              <AvatarArt size={40} avatar={{ kind: k.id, hue, name: shown }} />
              <span>{k.label}</span>
            </button>
          ))}
        </div>
        <div className="av-hues">
          {Object.entries(HUES).map(([id, h]) => (
            <button key={id} className={`av-hue ${id === hue ? "on" : ""}`} title={h.label} style={{ background: `linear-gradient(135deg, ${h.c[0]}, ${h.c[1]})` }} onClick={() => up({ avatarColor: id })} />
          ))}
        </div>
        <label className="av-name">
          <span>Son prénom</span>
          <input value={name} maxLength={18} placeholder="Plumo" onChange={(e) => setName(e.target.value)} onBlur={saveName} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
        </label>
        <div className="av-name">
          <span>Taille</span>
          <div className="seg">
            {([["s", "Petit"], ["m", "Moyen"], ["l", "Grand"]] as const).map(([k, l]) => (
              <button key={k} className={(s.plumoSize || "m") === k ? "on" : ""} onClick={() => up({ plumoSize: k })}>{l}</button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
type SetTab = "general" | "plumo" | "ai" | "data" | "keys";
const SET_TABS: [SetTab, string][] = [["general", "Général"], ["plumo", "Compagnon"], ["ai", "IA"], ["data", "Synchro & sauvegarde"], ["keys", "Raccourcis"]];
function SettingsPane() {
  const [s, setS] = useState<Settings | null>(null);
  const [auto, setAuto] = useState(false);
  const [dir, setDir] = useState("");
  const [tab, setTab] = useState<SetTab>("general");
  useEffect(() => { api.settings().then(setS); api.autostart().then(setAuto); api.dataDir().then(setDir); }, []);
  if (!s) return null;
  const up = (p: Partial<Settings>) => { setS({ ...s, ...p }); api.setSettings(p); };
  const T = (k: SetTab) => tab === k;
  return (
    <div className="settings">
      <div className="content-head"><h1>Réglages</h1></div>
      <div className="set-tabs" role="tablist">
        {SET_TABS.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      <div className={`settings-grid tab-${tab}`}>
        {T("general") && (
        <section className="set-sec">
          <div className="side-label"><Cog size={13} /> Général</div>
          <Row title="Lancer au démarrage de Windows" sub="Tes notes réapparaissent à chaque ouverture de session.">
            <button className={`switch ${auto ? "on" : ""}`} onClick={() => { api.setAutostart(!auto); setAuto(!auto); }}><span /></button>
          </Row>
          <Row title="Visite guidée" sub="Les bases de Plume en 7 petites étapes.">
            <button className="pill" onClick={() => emit("show-tour")}>Revoir le tuto</button>
          </Row>
          <Row title="Aimanter les notes" sub="Deux notes rapprochées s'accrochent et bougent ensemble. Désactiver sépare toutes les notes aimantées.">
            <button className={`switch ${s.magnets !== false ? "on" : ""}`} onClick={() => up({ magnets: s.magnets === false })}><span /></button>
          </Row>
        </section>
        )}
        {T("plumo") && (
        <section className="set-sec">
          <div className="side-label"><PlumoIcon size={13} /> Ton compagnon</div>
          <AvatarPicker s={s} up={up} />
          <Row title={`${s.avatarName?.trim() || "Plumo"} sur le bureau`} sub="Ton compagnon reste près de tes notes : nouvelle note, recherche, rangement en un clic.">
            <button className={`switch ${s.showPlumo !== false ? "on" : ""}`} onClick={() => { const on = s.showPlumo === false; setS({ ...s, showPlumo: on }); setPlumo(on); }}><span /></button>
          </Row>
        </section>
        )}
        {T("general") && (
        <section className="set-sec">
          <div className="side-label"><Monitor size={13} /> Apparence</div>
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
        </section>
        )}
        {T("ai") && (
        <section className="set-sec">
          <div className="side-label"><PlumoIcon size={13} /> Intelligence artificielle</div>
          <AiRow />
        </section>
        )}
        {T("data") && (
        <section className="set-sec">
          <div className="side-label"><Cloud size={13} /> Synchroniser entre plusieurs PC</div>
          <SyncPane />
        </section>
        )}
        {T("data") && (
        <section className="set-sec">
          <div className="side-label"><FolderOpen size={13} /> Sauvegarde de mes notes</div>
          <BackupPane dir={dir} />
        </section>
        )}
        {T("general") && (
        <section className="set-sec">
          <div className="side-label"><RefreshCw size={13} /> Mises à jour</div>
          <UpdateRow />
        </section>
        )}
        {T("keys") && (
        <section className="set-sec">
          <div className="side-label"><Keyboard size={13} /> Raccourcis</div>
          <div className="shortcuts">
            {[["Ctrl+Alt+N", "Nouvelle note (partout)"], ["Ctrl+Alt+K", "Ouvrir la recherche (partout)"], ["Ctrl+N", "Nouvelle note"], ["Ctrl+W", "Fermer la note"],
              ["Ctrl+Maj+D", "Épingler au premier plan"], ["Double-clic barre", "Replier la note"], ["Ctrl+1", "Case à cocher"], ["Ctrl+T", "Titre"], ["Ctrl+Maj+T", "Rouvrir la dernière note fermée"], ["Ctrl+Maj+↑ / ↓", "Tout replier / déplier"], ["Ctrl+clic", "Ouvrir un lien"], ["[ ]  ·  #  ·  -", "Checklist · titre · liste"]]
              .map(([k, d]) => <div key={k} className="sc"><kbd>{k}</kbd><span>{d}</span></div>)}
          </div>
        </section>
        )}
      </div>
    </div>
  );
}




function SyncPane() {
  const [info, setInfo] = useState<SyncInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const load = () => sync.info().then(setInfo);
    load();
    const t = setInterval(load, 5000);
    const u = listen("sync-changed", load);
    return () => { clearInterval(t); u.then((f) => f()); };
  }, []);
  const use = async (dir: string) => {
    setBusy(true); setErr(null);
    try { setInfo(await sync.setDir(dir)); } catch (e) { setErr(String(e)); } finally { setBusy(false); }
  };
  const choose = async () => {
    const d = await openDialog({ title: "Dossier partagé pour Plume (OneDrive, Dropbox…)", directory: true, multiple: false, defaultPath: info?.onedrive || undefined });
    if (d && !Array.isArray(d)) use(d);
  };
  if (!info) return null;
  const sep = (p: string) => (p.endsWith("\\") ? p : p + "\\");
  const odPlume = info.onedrive ? sep(info.onedrive) + "Plume" : null;
  const shown = info.onedrive && info.dir.startsWith(info.onedrive) ? "OneDrive" + info.dir.slice(info.onedrive.length) : info.dir;

  return (
    <div className="backup">
      {info.dir ? (
        <>
          {(info.cloud === "signed_out" || info.cloud === "stopped") && (
            <div className="sync-warn">
              <b>{info.cloud === "signed_out" ? "OneDrive n'est pas connecté" : "OneDrive est arrêté"}</b>
              <span>{info.cloud === "signed_out"
                ? "Tes notes sont bien copiées dans le dossier OneDrive de ce PC, mais rien ne part dans le cloud tant que tu n'es pas connecté à ton compte Microsoft. Connecte-toi : l'envoi démarre tout seul."
                : "Tes notes attendent sur ce PC : relance OneDrive pour qu'elles partent dans le cloud."}</span>
              <button className="pill primary" onClick={() => sync.openOneDrive().catch((e) => setErr(String(e)))}>
                <Cloud size={13} /> {info.cloud === "signed_out" ? "Se connecter à OneDrive" : "Lancer OneDrive"}
              </button>
            </div>
          )}
          <p className="muted small">
            <b className={info.error ? "sync-bad" : info.cloud === "signed_out" || info.cloud === "stopped" ? "sync-wait" : "sync-ok"}>{info.error ? "Synchronisation en pause" : info.cloud === "signed_out" || info.cloud === "stopped" ? "En attente de OneDrive" : "Synchronisation active"}</b>
            {" · "}dossier <code>{shown}</code>
            {info.error ? <> · {info.error}</> : info.last ? <> · dernière mise à jour {ago(info.last)}</> : null}
          </p>
          <p className="muted small">Sur ton autre PC : installe Plume, puis choisis le même dossier ici. Les notes se mettent à jour toutes seules en quelques secondes ; la place des notes sur l'écran reste propre à chaque PC.</p>
          <div className="backup-acts">
            <button className="pill" disabled={busy} onClick={choose}><FolderOpen size={13} /> Changer de dossier…</button>
            <button className="pill" disabled={busy} onClick={() => use("")}><CloudOff size={13} /> Arrêter la synchronisation</button>
          </div>
        </>
      ) : (
        <>
          <p className="muted small">Retrouve les mêmes notes sur ton PC du bureau et ton PC portable. Plume range une copie dans ton OneDrive (ou tout autre dossier partagé) et la tient à jour : rien ne passe par un serveur à nous.</p>
          <div className="backup-acts">
            {odPlume && <button className="pill primary" disabled={busy} onClick={() => use(odPlume)}><Cloud size={13} /> Synchroniser avec OneDrive</button>}
            <button className={odPlume ? "pill" : "pill primary"} disabled={busy} onClick={choose}><FolderOpen size={13} /> {odPlume ? "Autre dossier…" : "Choisir un dossier partagé…"}</button>
          </div>
        </>
      )}
      {err && <p className="small sync-bad">{err}</p>}
    </div>
  );
}
function BackupPane({ dir }: { dir: string }) {
  const [list, setList] = useState<BackupInfo[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const refresh = () => backups.list().then(setList);
  useEffect(() => { refresh(); }, []);
  const say = (ok: boolean, text: string) => setMsg({ ok, text });
  const today = new Date().toISOString().slice(0, 10);

  const doExport = async () => {
    const path = await saveDialog({ title: "Exporter mes notes", defaultPath: `Plume-notes-${today}.json`, filters: [{ name: "Sauvegarde Plume", extensions: ["json"] }] });
    if (!path) return;
    try { const n = await backups.exportTo(path); say(true, `${n} notes exportées dans ${path}`); } catch (e) { say(false, String(e)); }
  };
  const doImport = async () => {
    const path = await openDialog({ title: "Importer des notes", multiple: false, filters: [{ name: "Sauvegarde Plume", extensions: ["json"] }] });
    if (!path || Array.isArray(path)) return;
    try {
      const [added, updated] = await backups.importFrom(path);
      say(true, added + updated === 0 ? "Rien de nouveau : toutes ces notes sont déjà là." : `${added} note${added > 1 ? "s" : ""} ajoutée${added > 1 ? "s" : ""}, ${updated} mise${updated > 1 ? "s" : ""} à jour. Elles sont dans le hub (fermées).`);
    } catch (e) { say(false, String(e)); }
  };
  const doNow = async () => { try { await backups.now(); say(true, "Copie de sécurité créée."); refresh(); } catch (e) { say(false, String(e)); } };
  const doRestore = async (b: BackupInfo) => {
    const ok = await ask(`Remplacer toutes tes notes actuelles par la sauvegarde du ${fmtDate(b.date)} (${b.notes} notes) ?\n\nTes notes actuelles sont d'abord mises de côté dans une copie de sécurité.`, { title: "Restaurer une sauvegarde", kind: "warning", okLabel: "Restaurer", cancelLabel: "Annuler" });
    if (!ok) return;
    try { const n = await backups.restore(b.name); say(true, `Sauvegarde restaurée : ${n} notes.`); refresh(); } catch (e) { say(false, String(e)); }
  };
  const label = (b: BackupInfo) => b.name.startsWith("manuelle") ? "Manuelle" : b.name.startsWith("avant-restauration") ? "Avant restauration" : "Automatique";

  return (
    <div className="backup">
      <p className="muted small">
        Tout est enregistré automatiquement, à chaque frappe, dans <code>{dir}</code>.
        Une copie de sécurité est faite chaque jour (les 10 dernières sont gardées). Pour changer de PC ou garder une copie ailleurs (clé USB, OneDrive…), exporte tes notes puis importe le fichier sur l'autre PC.
      </p>
      <div className="backup-acts">
        <button className="pill primary" onClick={doExport}><Download size={13} /> Exporter mes notes…</button>
        <button className="pill" onClick={doImport}><Upload size={13} /> Importer…</button>
        <button className="pill" onClick={doNow}><Save size={13} /> Copie de sécurité maintenant</button>
        <button className="pill ghost" onClick={() => revealItemInDir(dir + "\\notes.json")}><FolderOpen size={13} /> Ouvrir le dossier</button>
      </div>
      {msg && <div className={`backup-msg ${msg.ok ? "ok" : "ko"}`}>{msg.text}</div>}
      {list.length > 0 && (
        <div className="backup-list">
          {list.map((b) => (
            <div key={b.name} className="backup-row">
              <span className="backup-kind">{label(b)}</span>
              <span>{fmtDate(b.date)}</span>
              <span className="muted">{b.notes} notes · {(b.size / 1024).toFixed(0)} Ko</span>
              <button className="pill ghost sm" onClick={() => doRestore(b)}><RotateCcw size={12} /> Restaurer</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Only the models tested with Plume are offered; anything else appears only if nothing tested is installed. */
const CURATED: PickOption[] = [
  { value: "qwen3:4b-instruct", label: "Qwen 3 4B", hint: "Rapide · recommandé" },
  { value: "ministral-3:8b", label: "Ministral 3 8B", hint: "Meilleure rédaction · plus lent" },
];
function modelOptions(installed: string[], current: string): PickOption[] {
  const tag = (m: string) => (m.includes(":") ? m : m + ":latest");
  const mine = CURATED.filter((c) => installed.some((m) => tag(m) === tag(c.value)));
  if (mine.length) return mine;
  return installed.filter((m) => m === current || installed.length < 4).map((m) => ({ value: m, label: m }));
}
function AiRow() {
  const [st, setSt] = useState<AiStatus | null>(null);
  const load = () => { setSt(null); ai.status().then(setSt); };
  useEffect(load, []);
  const sub = !st ? "Recherche d'Ollama…"
    : st.stopped ? "Arrêtée. Elle redémarre toute seule dès que tu t'en sers."
    : st.ok ? (st.models.length ? "Prête. 100 % locale : tes notes ne quittent jamais ton PC." : "Ollama est prêt, il reste à installer un modèle.")
    : "Non installée. 100 % locale et gratuite : tes notes ne quittent jamais ton PC.";
  return (
    <>
      <Row title="Assistant IA (Ollama)" sub={sub}>
        {st?.stopped ? <button className="pill" onClick={() => { setSt(null); ai.warmup().then(() => ai.status()).then(setSt); }}>Démarrer</button>
          : <button className="pill" onClick={load} disabled={!st}>Actualiser</button>}
      </Row>
      {!st?.stopped && (!st?.ok || !st.models.length) && <div className="set-ai-setup"><AiSetup status={st} onChange={setSt} /></div>}
      {st?.ok && <AiModels st={st} reload={() => ai.status().then(setSt)} />}
    </>
  );
}
const gb = (b: number) => `${(b / 1e9).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Go`;
function AiModels({ st, reload }: { st: AiStatus; reload: () => void }) {
  const [busy, setBusy] = useState("");
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const tag = (m: string) => (m.includes(":") ? m : m + ":latest");
  const size = (m: string) => st.sizes.find(([n]) => tag(n) === tag(m))?.[1];
  const run = async (key: string, f: () => Promise<unknown>) => { setErr(""); setBusy(key); try { await f(); } catch (e) { setErr(String(e)); } finally { setBusy(""); setPct(null); reload(); } };
  const install = (m: string) => run("pull:" + m, async () => {
    const un = await listen<{ status: string; completed?: number; total?: number }>("ai-pull", (e) => { const { completed, total } = e.payload; if (total && total > 1e8) setPct(Math.round(((completed || 0) / total) * 100)); });
    try { await ai.pull(m); } finally { un(); }
  });
  const remove = async (m: string, label: string) => {
    if (!(await ask(`Supprimer ${label} ? Il libère ${gb(size(m) || 0)} sur le disque. Tu pourras le retélécharger plus tard.`, { title: "Supprimer le modèle", kind: "warning", okLabel: "Supprimer", cancelLabel: "Annuler" }))) return;
    run("del:" + m, () => ai.remove(m));
  };
  const moveDir = async () => {
    const d = await openDialog({ directory: true, title: "Dossier des modèles d'IA", defaultPath: st.modelsDir });
    if (typeof d === "string") run("dir", () => ai.setModelsDir(d));
  };
  const others = st.sizes.filter(([n]) => !st.catalog.some(([c]) => tag(c) === tag(n)));
  const rows: [string, string, number, string?][] = [...st.catalog.map(([m, l, g]) => [m, l, g * 1e9, m === "ministral-3:8b" ? "Meilleure rédaction · 16 Go de mémoire conseillés" : "Rapide · léger"] as [string, string, number, string]), ...others.map(([n, b]) => [n, n, b] as [string, string, number])];
  const running = st.loaded.length > 0;
  return (
    <>
      <div className="aim-list">
        {rows.map(([m, label, bytes, hint]) => {
          const have = size(m) !== undefined;
          const used = have && tag(st.model) === tag(m);
          return (
            <div key={m} className={`aim ${used ? "used" : ""}`}>
              <div className="aim-txt">
                <b>{label}{used && <em>Utilisé</em>}</b>
                <span>{hint ? hint + " · " : ""}{gb(have ? size(m)! : bytes)}{have ? "" : " à télécharger"}</span>
                {busy === "pull:" + m && <div className="ai-bar"><i style={{ width: `${pct ?? 0}%` }} /></div>}
              </div>
              {have ? (
                <div className="aim-btns">
                  {!used && <button className="pill" disabled={!!busy} onClick={() => run("use:" + m, async () => { await api.setSettings({ aiModel: m }); })}>Utiliser</button>}
                  <button className="pill aim-del" disabled={!!busy} onClick={() => remove(m, label)}>{busy === "del:" + m ? "Suppression…" : "Supprimer"}</button>
                </div>
              ) : <button className="pill" disabled={!!busy} onClick={() => install(m)}>{busy === "pull:" + m ? `${pct ?? 0} %` : "Télécharger"}</button>}
            </div>
          );
        })}
      </div>
      <Row title="Dossier des modèles" sub={st.modelsDir}>
        <div className="row-btns">
          <button className="pill" onClick={() => revealItemInDir(st.modelsDir)}>Ouvrir</button>
          <button className="pill" disabled={!!busy} onClick={moveDir}>{busy === "dir" ? "Déplacement…" : "Changer…"}</button>
        </div>
      </Row>
      <Row title={running ? "L'IA est chargée en mémoire" : "L'IA est au repos"} sub={running ? "Elle libère la mémoire toute seule après 15 min sans servir. Tu peux l'arrêter tout de suite." : "Elle se relance toute seule quand tu t'en sers."}>
        <button className="pill" disabled={!!busy} onClick={() => run("stop", () => ai.stop())}>{busy === "stop" ? "Arrêt…" : "Arrêter l'IA"}</button>
      </Row>
      {err && <p className="ai-err">{err}</p>}
    </>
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
