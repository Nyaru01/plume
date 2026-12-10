import { useEffect, useRef, useState } from "react";
import { getCurrentWindow, LogicalSize, PhysicalPosition } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { Plus, LayoutGrid, Eye, EyeOff, Search, Lightbulb, X } from "lucide-react";
import Mascot, { Mood, TIPS } from "./Mascot";
import { api, setPlumo, Note } from "./api";

// Compact window = Plumo alone; open window = Plumo + its menu.
const CW = 92, CH = 100, OW = 250, OH = 330;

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
  const [hidden, setHidden] = useState(false);
  const [tip, setTip] = useState<string | null>(null);
  const [hover, setHover] = useState(false);
  const busy = useRef(false);
  const down = useRef<{ x: number; y: number; dragged: boolean } | null>(null);
  const hour = new Date().getHours();
  const mood: Mood = hover || open ? "happy" : hour >= 22 || hour < 7 ? "sleepy" : "idle";

  useEffect(() => {
    win.show();
    const load = () => api.notes().then((n) => setTodo(countTodo(n)));
    load();
    const u = listen("notes-changed", load);
    const u2 = listen("note-external", load);
    // remember where the user leaves Plumo (only in compact form)
    let t: number | undefined;
    const u3 = win.onMoved(async ({ payload }) => {
      if (busy.current) return;
      clearTimeout(t);
      t = window.setTimeout(async () => {
        const sf = await win.scaleFactor();
        api.setSettings({ plumoX: Math.round(payload.x / sf), plumoY: Math.round(payload.y / sf) });
      }, 500);
    });
    return () => { u.then((f) => f()); u2.then((f) => f()); u3.then((f) => f()); };
  }, []);

  async function toggle(next: boolean) {
    if (busy.current || next === open) return;
    busy.current = true;
    const sf = await win.scaleFactor();
    const p = await win.outerPosition();
    const dx = (OW - CW) * sf, dy = (OH - CH) * sf;
    if (next) {
      const x: "left" | "right" = p.x - dx < 0 ? "left" : "right";
      const y: "top" | "bottom" = p.y - dy < 0 ? "top" : "bottom";
      setSide({ x, y });
      await win.setSize(new LogicalSize(OW, OH));
      await win.setPosition(new PhysicalPosition(x === "right" ? p.x - dx : p.x, y === "bottom" ? p.y - dy : p.y));
      setOpen(true);
      await win.setFocus();
    } else {
      setOpen(false);
      setTip(null);
      await win.setPosition(new PhysicalPosition(side.x === "right" ? p.x + dx : p.x, side.y === "bottom" ? p.y + dy : p.y));
      await win.setSize(new LogicalSize(CW, CH));
    }
    setTimeout(() => { busy.current = false; }, 300);
  }

  useEffect(() => {
    if (!open) return;
    const blur = win.onFocusChanged(({ payload }) => { if (!payload) toggle(false); });
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") toggle(false); };
    window.addEventListener("keydown", key);
    return () => { blur.then((f) => f()); window.removeEventListener("keydown", key); };
  }, [open, side]);

  const act = (f: () => unknown) => () => { f(); toggle(false); };

  return (
    <div className={`plumo-desk ${open ? "open" : ""} x-${side.x} y-${side.y}`}>
      {open && (
        <div className="pd-menu">
          <div className="pd-head">
            <b>Salut !</b>
            <span>{todo > 0 ? `${todo} tâche${todo > 1 ? "s" : ""} à faire` : "Tout est à jour"}</span>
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
          <div className="pd-sep" />
          <button className="pd-quiet" onClick={() => setPlumo(false)}><X size={15} /> Ranger Plumo</button>
          <span className="pd-hint">Réactivable depuis l'icône Plume de la barre des tâches.</span>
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
        title="Plumo — clique pour le menu, glisse pour le déplacer">
        <Mascot mood={mood} size={70} onPoke={() => { if (!down.current?.dragged) toggle(!open); }} />
        {todo > 0 && !open && <span className="pd-badge">{todo}</span>}
      </div>
    </div>
  );
}
