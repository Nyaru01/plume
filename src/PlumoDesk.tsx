import { useEffect, useRef, useState } from "react";
import { getCurrentWindow, LogicalSize, PhysicalPosition } from "@tauri-apps/api/window";
import { listen, emit } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { Plus, LayoutGrid, Eye, EyeOff, Search, Lightbulb, X, Map as MapIcon, ArrowLeft, Bell, Square, ChevronRight, Sun, CalendarDays, Loader2 } from "lucide-react";
import Mascot, { Mood, TIPS, useAvatar } from "./Mascot";
import { api, setPlumo, Note, isLate, lateBy, openTasks, taskCounts, ai } from "./api";

// Compact window = Plumo alone; open window = Plumo + its menu.
const CW = 92, CH = 100, OW = 250, OH = 520;

// même règle que la liste : une case vide (sans texte) ne compte pas comme une tâche
const countTodo = (notes: Note[]) => openTasks(notes).length;

/** Plumo living on the desktop next to the notes. Drag to move, click for the menu. */
export default function PlumoDesk() {
  const win = getCurrentWindow();
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<{ x: "left" | "right"; y: "top" | "bottom" }>({ x: "right", y: "bottom" });
  const [todo, setTodo] = useState(0);
  const [notes, setNotes] = useState<Note[]>([]);
  const [view, setView] = useState<"menu" | "tasks" | "say" | "brief">("menu");
  const [brief, setBrief] = useState<{ kind: "day" | "week"; text: string; busy: boolean; err?: string } | null>(null);
  const [say, setSay] = useState<{ text: string; sub?: string; go?: () => void; goLabel?: string } | null>(null);
  const prevCounts = useRef<Map<string, number> | null>(null);
  const hoverRef = useRef(false);
  const [hidden, setHidden] = useState(false);
  const [tip, setTip] = useState<string | null>(null);
  const [hover, setHover] = useState(false);
  const busy = useRef(false);
  const down = useRef<{ x: number; y: number; dragged: boolean } | null>(null);
  const hour = new Date().getHours();
  const mood: Mood = hover || open || say ? "happy" : hour >= 22 || hour < 7 ? "sleepy" : "idle";

  useEffect(() => {
    document.documentElement.style.background = document.body.style.background = "transparent";
    win.show();
    const load = () => api.notes().then((n) => {
      setTodo(countTodo(n));
      setNotes(n);
      // une liste vient d'être terminée (toutes ses cases cochées) : on félicite, une fois
      const now = new Map<string, number>();
      for (const x of n) if (!x.archived && !x.trashed) now.set(x.id, taskCounts(x.content).open);
      const prev = prevCounts.current;
      prevCounts.current = now;
      if (!prev) return;
      for (const x of n) {
        const c = taskCounts(x.content);
        if ((prev.get(x.id) ?? 0) > 0 && c.open === 0 && c.done > 0) {
          const t = x.text.split("\n").find((l) => l.trim())?.trim() || "ta liste";
          speak({ text: "Bravo, c'est terminé !", sub: `Toutes les cases de « ${t} » sont cochées.`, goLabel: "Archiver la note", go: () => api.setState(x.id, { archived: true, open: false }) });
          break;
        }
      }
    });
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

  // le petit point du matin : une fois par jour, s'il y a quelque chose qui attend
  useEffect(() => {
    const t = setTimeout(async () => {
      const day = new Date().toDateString();
      const h = new Date().getHours();
      if (localStorage.getItem("plumo-morning") === day || h < 6 || h >= 12) return;
      const n = await api.notes();
      const late = n.filter((x) => !x.archived && !x.trashed && isLate(x)).length;
      const todoN = countTodo(n);
      localStorage.setItem("plumo-morning", day);
      if (!late && !todoN) return;
      const parts = [late && `${late} rappel${late > 1 ? "s" : ""} en retard`, todoN && `${todoN} tâche${todoN > 1 ? "s" : ""} à faire`].filter(Boolean);
      speak({ text: "Bonjour !", sub: `Aujourd'hui : ${parts.join(" et ")}.`, goLabel: "Voir la liste", go: () => setView("tasks") });
    }, 5000);
    return () => clearTimeout(t);
  }, []);

  // « Ma journée » / « Ma semaine » : l'IA locale fait le point à partir des rappels, tâches et notes récentes
  async function runBrief(kind: "day" | "week") {
    setView("brief");
    setBrief({ kind, text: "", busy: true });
    try {
      const st = await ai.status();
      if (!st.ok || !st.models.length) throw "L'IA n'est pas encore installée. Va dans Réglages > Assistant IA pour l'installer en un clic.";
      const n = (await api.notes()).filter((x) => !x.archived && !x.trashed);
      const title = (x: Note) => x.text.split("\n").find((l) => l.trim())?.trim() || "Note";
      const now = Date.now(), endDay = new Date(); endDay.setHours(23, 59, 59, 999);
      const horizon = kind === "day" ? endDay.getTime() : now + 7 * 86400_000;
      const lines: string[] = [`Nous sommes le ${new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}, il est ${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}.`];
      const late = n.filter(isLate);
      if (late.length) lines.push("Rappels en retard :", ...late.map((x) => `- ${title(x)} (${lateBy(x.reminder!)})`));
      const soon = n.filter((x) => x.reminder && x.reminder > now && x.reminder <= horizon).sort((a, b) => a.reminder! - b.reminder!);
      if (soon.length) lines.push(kind === "day" ? "Rappels prévus aujourd'hui :" : "Rappels des 7 prochains jours :", ...soon.map((x) => `- ${title(x)} : ${new Date(x.reminder!).toLocaleString("fr-FR", { weekday: "short", hour: "2-digit", minute: "2-digit" })}`));
      const tasks = openTasks(n);
      if (tasks.length) lines.push("Tâches non cochées :", ...tasks.slice(0, 40).map((t) => `- ${t.text} (note « ${t.note} »)`));
      const since = now - (kind === "day" ? 2 : 7) * 86400_000;
      const recent = n.filter((x) => x.updated >= since).sort((a, b) => b.updated - a.updated).slice(0, 12);
      if (recent.length) lines.push("Notes modifiées récemment :", ...recent.map((x) => `- ${title(x)} : ${x.text.replace(/\s+/g, " ").slice(0, 160)}`));
      if (lines.length === 1) throw kind === "day" ? "Rien de prévu aujourd'hui : ni rappel, ni tâche. Profite !" : "Rien de prévu cette semaine.";
      const task = kind === "day"
        ? "Fais le point de la journée de l'utilisateur à partir des éléments fournis. Réponds en français, en 3 à 6 puces courtes, du plus urgent au moins urgent (rappels en retard d'abord). Termine par une phrase d'encouragement courte. N'invente rien qui ne soit pas dans les éléments. Pas d'emoji. Ne parle d'un rappel qu'avec l'heure indiquée dans les éléments."
        : "Fais le point de la semaine de l'utilisateur à partir des éléments fournis : ce qui a avancé (notes récentes), ce qui reste à faire, ce qui arrive. Réponds en français, en 4 à 8 puces courtes, regroupées sous « Fait », « À faire » et « À venir » si utile. N'invente rien. Pas d'emoji.";
      const req = Math.random().toString(36).slice(2);
      const un = await listen<{ req: string; text: string }>("ai-chunk", (e) => { if (e.payload.req === req) setBrief((b) => (b ? { ...b, text: e.payload.text } : b)); });
      let out = "";
      try { out = await ai.run(req, "Tu es Plumo, l'assistant bienveillant de l'application de notes Plume. Tu es bref, concret et chaleureux.", task, lines.join("\n")); } finally { un(); }
      setBrief({ kind, text: out, busy: false });
    } catch (e) {
      setBrief({ kind, text: "", busy: false, err: String(e) });
    }
  }
  const clean = (t: string) => t.replace(/\*\*/g, "").replace(/^#+\s*/gm, "").replace(/^\s*[*•]\s+/gm, "- ");

  const sayTimer = useRef(0);
  const viewRef = useRef(view);
  viewRef.current = view;
  function speak(m: { text: string; sub?: string; go?: () => void; goLabel?: string }) {
    if (openRef.current && viewRef.current !== "say") return; // l'utilisateur est déjà dans le menu
    setSay(m);
    setView("say");
    // au premier plan le temps de parler, sans voler le clavier à la note en cours
    win.setAlwaysOnTop(true).catch(() => {});
    toggle(true, false);
    clearTimeout(sayTimer.current);
    const close = () => { if (hoverRef.current) { sayTimer.current = window.setTimeout(close, 2000); return; } setSay(null); toggle(false); };
    sayTimer.current = window.setTimeout(close, 9000);
  }

  const openRef = useRef(false);
  const sideRef = useRef(side);
  async function toggle(next: boolean, focus = true) {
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
        if (focus) win.setFocus().catch(() => {});
      } else {
        setOpen(false);
        setTip(null);
        setSay(null);
        win.setAlwaysOnTop(false).catch(() => {});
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
  useEffect(() => { if (view !== "say") setSay(null); }, [view]);
  const lateNotes = notes.filter((n) => !n.archived && !n.trashed && isLate(n)).sort((a, b) => a.reminder! - b.reminder!);
  const tasks = view === "tasks" ? openTasks(notes) : [];
  const titleOf = (n: Note) => n.text.split("\n").find((l) => l.trim())?.trim() || "Note";
  const act = (f: () => unknown) => () => { f(); toggle(false); };

  return (
    <div className={`plumo-desk ${open ? "open" : ""} x-${side.x} y-${side.y}`}>
      {open && (
        <div className="pd-menu">
          {view === "brief" && brief ? (
            <>
              <div className="pd-head pd-head-row">
                <button className="pd-back" title="Retour" onClick={() => setView("menu")}><ArrowLeft size={15} /></button>
                <b>{brief.kind === "day" ? "Ma journée" : "Ma semaine"}</b>
              </div>
              <div className="pd-brief">
                {brief.err ? <span className="pd-brief-err">{brief.err}</span>
                  : brief.text ? clean(brief.text)
                  : <span className="pd-brief-wait"><Loader2 size={14} className="spin" /> {name} réfléchit…</span>}
              </div>
              {!brief.busy && !brief.err && (
                <button className="pd-brief-again" onClick={() => runBrief(brief.kind === "day" ? "week" : "day")}>
                  {brief.kind === "day" ? <CalendarDays size={14} /> : <Sun size={14} />} {brief.kind === "day" ? "Voir plutôt ma semaine" : "Voir plutôt ma journée"}
                </button>
              )}
            </>
          ) : view === "say" && say ? (
            <div className="pd-say" onMouseEnter={() => { hoverRef.current = true; }} onMouseLeave={() => { hoverRef.current = false; }}>
              <b>{say.text}</b>
              {say.sub && <span>{say.sub}</span>}
              <div className="pd-say-btns">
                {say.go && <button className="pd-say-go" onClick={() => { const g = say.go!; setSay(null); g(); if (say.goLabel !== "Voir la liste") toggle(false); }}>{say.goLabel}</button>}
                <button onClick={() => toggle(false)}>Merci {name}</button>
              </div>
            </div>
          ) : view === "tasks" ? (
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
          <button onClick={() => runBrief("day")}><Sun size={15} /> Ma journée</button>
          <button onClick={() => runBrief("week")}><CalendarDays size={15} /> Ma semaine</button>
          <div className="pd-sep" />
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
