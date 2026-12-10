import { useEffect, useRef, useState } from "react";
import { getCurrentWindow, LogicalSize, PhysicalPosition } from "@tauri-apps/api/window";
import { listen, emit } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { Plus, LayoutGrid, Eye, EyeOff, Search, Lightbulb, X, Map as MapIcon, ArrowLeft, Bell, Square, ChevronRight } from "lucide-react";
import Mascot, { Mood, TIPS, useAvatar } from "./Mascot";
import { api, setPlumo, Note, isLate, lateBy, openTasks } from "./api";

// Compact window = Plumo alone; open window = Plumo + its menu.
const CW = 92, CH = 100, OW = 250, OH = 440;

function countTodo(notes: Note[]) {
  let todo = 0;
  for (const n of notes) {
    if (n.archived || n.trashed) continue;
    todo += (n.content.match(/data-checked="false"/g) || []).length;
  }
  return todo;
}

/** Plumo living on the desktop next to the notes. Drag to move, click for the menu. */
export default function PlumoDesk() {
  const win = getCurrentWindow();
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<{ x: "left" | "right"; y: "top" | "bottom" }>({ x: "right", y: "bottom" });
  const [todo, setTodo] = useState(0);
  const [notes, setNotes] = useState<Note[]>([]);
  const [view, setView] = useState<"menu" | "tasks">("menu");
  const [hidden, setHidden] = useState(false);
  const [tip, setTip] = useState<string | null>(null);
  const [hover, setHover] = useState(false);
  const busy = useRef(false);
  const down = useRef<{ x: number; y: number; dragged: boolean } | null>(null);
  const hour = new Date().getHours();
  const mood: Mood = hover || open ? "happy" : hour >= 22 || hour < 7 ? "sleepy" : "idle";

  useEffect(() => {
    document.documentElement.style.background = document.body.style.background = "transparent";
    win.show();
    const load = () => api.notes().then((n) => { setTodo(countTodo(n)); setNotes(n); });
    load();
    const u = listen("notes-changed", load);
    const u2 = listen("note-external", load);
    // remember where the user leaves Plumo (only in compact form)
    let t: number | undefined;
    const u3 = win.onMoved(async ({ payload }) => {
      if (busy.current || payload.x < -10000 || payload.y < -10000) return;
      clearTimeout(t);
      t = window.setTimeout(async () => {
        if (await win.isMinimized()) { win.unminimize(); return; }
        const sf = await win.scaleFactor();
        api.setSettings({ plumoX: Math.round(payload.x / sf), plumoY: Math.round(payload.y / sf) });
      }, 500);
    });
    return () => { u.then((f) => f()); u2.then((f) => f()); u3.then((f) => f()); };
  }, []);

  const openRef = useRef(false);
  const sideRef = useRef(side);
  async function toggle(next: boolean) {
    if (busy.current || next === openRef.current) return;
    busy.current = true;
    openRef.current = next;
    try {
      const sf = await win.scaleFactor();
      const p = await win.outerPosition();
      const dx = Math.round((OW - CW) * sf), dy = Math.round((OH - CH) * sf);
      if (next) {
        const s = { x: (p.x - dx < -8 ? "left" : "right") as "left" | "right", y: (p.y - dy < -8 ? "top" : "bottom") as "top" | "bottom" };
        sideRef.current = s;
        setSide(s);
        await win.setPosition(new PhysicalPosition(s.x === "right" ? p.x - dx : p.x, s.y === "bottom" ? p.y - dy : p.y));
        await win.setSize(new LogicalSize(OW, OH));
        setOpen(true);
        win.setFocus().catch(() => {});
      } else {
        setOpen(false);
        setTip(null);
        const s = sideRef.current;
        await win.setSize(new LogicalSize(CW, CH));
        await win.setPosition(new PhysicalPosition(s.x === "right" ? p.x + dx : p.x, s.y === "bottom" ? p.y + dy : p.y));
      }
    } catch (e) {
      console.error("plumo", e);
    } finally {
      setTimeout(() => { busy.current = false; }, 250);
    }
  }

  useEffect(() => {
    if (!open) return;
    const blur = win.onFocusChanged(({ payload }) => { if (!payload) toggle(false); });
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") toggle(false); };
    window.addEventListener("keydown", key);
    return () => { blur.then((f) => f()); window.removeEventListener("keydown", key); };
  }, [open]);

  const { name } = useAvatar();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 30_000); return () => clearInterval(t); }, []);
  useEffect(() => { if (!open) setView("menu"); }, [open]);
  const lateNotes = notes.filter((n) => !n.archived && !n.trashed && isLate(n)).sort((a, b) => a.reminder! - b.reminder!);
  const tasks = view === "tasks" ? openTasks(notes) : [];
  const titleOf = (n: Note) => n.text.split("\n").find((l) => l.trim())?.trim() || "Note";
  const act = (f: () => unknown) => () => { f(); toggle(false); };

  return (
    <div className={`plumo-desk ${open ? "open" : ""} x-${side.x} y-${side.y}`}>
      {open && (
        <div className="pd-menu">
          {view === "tasks" ? (
            <>
              <div className="pd-head pd-head-row">
                <button className="pd-back" title="Retour" onClick={() => setView("menu")}><ArrowLeft size={15} /></button>
                <b>À faire</b>
              </div>
              <div className="pd-list">
                {lateNotes.map((n) => (
                  <button key={"r" + n.id} className="pd-task late" onClick={act(() => api.open(n.id))}>
                    <Bell size={14} />
                    <span><b>{titleOf(n)}</b><small>Rappel {lateBy(n.reminder!)}</small></span>
                  </button>
                ))}
                {tasks.map((t, i) => (
                  <button key={i} className={`pd-task ${t.late ? "late-note" : ""}`} onClick={act(() => api.open(t.noteId))} title={`Ouvrir « ${t.note} »`}>
                    <Square size={14} />
                    <span>{t.text}<small>{t.note}</small></span>
                  </button>
                ))}
                {!lateNotes.length && !tasks.length && <div className="pd-empty">Rien à faire, profite !</div>}
              </div>
            </>
          ) : (<>
          <div className="pd-head">
            <b>Salut, c'est {name} !</b>
            {lateNotes.length > 0 && (
              <button className="pd-count late" onClick={() => setView("tasks")}><Bell size={12} /> {lateNotes.length} rappel{lateNotes.length > 1 ? "s" : ""} en retard <ChevronRight size={13} /></button>
            )}
            {todo > 0 ? (
              <button className="pd-count" onClick={() => setView("tasks")}>{todo} tâche{todo > 1 ? "s" : ""} à faire <ChevronRight size={13} /></button>
            ) : !lateNotes.length && <span>Tout est à jour</span>}
          </div>
          {tip ? (
            <div className="pd-tip"><Lightbulb size={14} /><span>{tip}</span></div>
          ) : null}
          <button onClick={act(() => api.create())}><Plus size={15} /> Nouvelle note</button>
          <button onClick={act(() => api.hub())}><Search size={15} /> Toutes les notes</button>
          <button onClick={act(() => { hidden ? api.showAll() : api.hideAll(); setHidden(!hidden); })}>
            {hidden ? <Eye size={15} /> : <EyeOff size={15} />} {hidden ? "Afficher les notes" : "Masquer les notes"}
          </button>
          <button onClick={act(() => invoke("arrange_notes"))}><LayoutGrid size={15} /> Ranger les notes</button>
          <button onClick={() => setTip(TIPS[Math.floor(Math.random() * TIPS.length)])}><Lightbulb size={15} /> Une astuce</button>
          <button onClick={act(async () => { await api.hub(); setTimeout(() => emit("show-tour"), 700); })}><MapIcon size={15} /> Visite guidée</button>
          <div className="pd-sep" />
          <button className="pd-quiet" onClick={() => setPlumo(false)}><X size={15} /> Ranger {name}</button>
          <span className="pd-hint">Réactivable depuis l'icône Plume de la barre des tâches.</span>
          </>)}
        </div>
      )}
      <div className="pd-body"
        onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
        onMouseDown={(e) => { if (e.button === 0) down.current = { x: e.screenX, y: e.screenY, dragged: false }; }}
        onMouseMove={(e) => {
          const d = down.current;
          if (!d || d.dragged || open) return;
          if (Math.abs(e.screenX - d.x) + Math.abs(e.screenY - d.y) > 4) { d.dragged = true; win.startDragging(); }
        }}
        onMouseUp={() => { setTimeout(() => { down.current = null; }, 0); }}
        title={`${name} — clique pour le menu, glisse pour le déplacer`}>
        <Mascot mood={mood} size={70} onPoke={() => { if (!down.current?.dragged) toggle(!open); }} />
        {(todo > 0 || lateNotes.length > 0) && !open && <span className={`pd-badge ${lateNotes.length ? "late" : ""}`}>{lateNotes.length ? <Bell size={10} /> : todo}</span>}
      </div>
    </div>
  );
}
