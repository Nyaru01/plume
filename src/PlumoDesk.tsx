import { useEffect, useRef, useState } from "react";
import { getCurrentWindow, LogicalSize, PhysicalPosition, currentMonitor } from "@tauri-apps/api/window";
import { listen, emit } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import {
  Plus, LayoutGrid, Eye, EyeOff, Search, Lightbulb, X, Map as MapIcon, ArrowLeft, Bell, Square, Sun, CalendarDays,
  Loader2, ListTodo, PartyPopper, Check, Clock, ExternalLink, Minus,
} from "lucide-react";
import Mascot, { Mood, TIPS, useAvatar, HUES } from "./Mascot";
import { api, setPlumo, Note, isLate, lateBy, openTasks, taskCounts, ai, Settings } from "./api";

/** Tailles du compagnon : taille du dessin (px). */
const SIZES = { s: 56, m: 72, l: 104 } as const;
type Size = keyof typeof SIZES;
type Stage = "compact" | "hover" | "panel" | "say";
type View = "menu" | "tasks" | "brief";
type Say = {
  kind: "info" | "done" | "reminder";
  text: string;
  sub?: string;
  actions: { label: string; primary?: boolean; icon?: JSX.Element; run: () => void }[];
  sticky?: boolean; // un rappel reste affiché jusqu'à ce qu'on réponde
};

// même règle que la liste : une case vide (sans texte) ne compte pas comme une tâche
const countTodo = (notes: Note[]) => openTasks(notes).length;
const titleOf = (n: Note) => n.text.split("\n").find((l) => l.trim())?.trim() || "Note";
const greet = () => { const h = new Date().getHours(); return h < 5 ? "Bonne nuit" : h < 12 ? "Bonjour" : h < 18 ? "Bon après-midi" : "Bonsoir"; };

/** Le compagnon sur le bureau : survol = actions rapides, clic = menu, il parle (rappels, listes finies, point du matin). */
export default function PlumoDesk() {
  const win = getCurrentWindow();
  const avatar = useAvatar();
  const { name } = avatar;
  const [size, setSize] = useState<Size>("m");
  const [stage, setStageState] = useState<Stage>("compact");
  const [side, setSide] = useState<{ x: "left" | "right"; y: "top" | "bottom" }>({ x: "right", y: "bottom" });
  const [view, setView] = useState<View>("menu");
  const [notes, setNotes] = useState<Note[]>([]);
  const [say, setSay] = useState<Say | null>(null);
  const [brief, setBrief] = useState<{ kind: "day" | "week"; text: string; busy: boolean; err?: string } | null>(null);
  const [tip, setTip] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const [label, setLabel] = useState("");

  const m = SIZES[size];
  const BW = m + 28, BH = m + 34; // boîte du dessin

  // ---------- fenêtre : elle grandit autour du compagnon, qui ne bouge pas ----------
  const stageRef = useRef<Stage>("compact");
  const sizeRef = useRef<Size>("m");
  const sideRef = useRef(side);
  const anchor = useRef<{ x: number; y: number } | null>(null); // coin haut-gauche de la fenêtre compacte (physique)
  const moving = useRef(0);
  const dimsOf = (st: Stage, sz: Size = sizeRef.current): [number, number] => {
    const mm = SIZES[sz], bw = mm + 28, bh = mm + 34;
    return ({ compact: [bw, bh], hover: [Math.max(bw, 236), bh + 92], panel: [292, bh + 470], say: [300, bh + 196] } as Record<Stage, [number, number]>)[st];
  };

  async function place(st: Stage, sz: Size = sizeRef.current, focus = false) {
    moving.current++;
    try {
      const sf = await win.scaleFactor();
      if (!anchor.current) { const p = await win.outerPosition(); anchor.current = { x: p.x, y: p.y }; }
      const a = anchor.current;
      const [cw, ch] = dimsOf("compact", sz);
      const [w, h] = dimsOf(st, sz);
      const mon = await currentMonitor();
      const mx = mon?.position.x ?? 0, my = mon?.position.y ?? 0;
      const s = {
        x: (a.x - (w - cw) * sf < mx - 4 ? "left" : "right") as "left" | "right",
        y: (a.y - (h - ch) * sf < my - 4 ? "top" : "bottom") as "top" | "bottom",
      };
      sideRef.current = s;
      setSide(s);
      const x = s.x === "right" ? a.x - Math.round((w - cw) * sf) : a.x;
      const y = s.y === "bottom" ? a.y - Math.round((h - ch) * sf) : a.y;
      // agrandir : d'abord la position puis la taille ; réduire : l'inverse (pas de saut visible)
      if (st === "compact") { await win.setSize(new LogicalSize(w, h)); await win.setPosition(new PhysicalPosition(x, y)); }
      else { await win.setPosition(new PhysicalPosition(x, y)); await win.setSize(new LogicalSize(w, h)); }
      stageRef.current = st;
      setStageState(st);
      if (focus) win.setFocus().catch(() => {});
    } catch (e) {
      console.error("plumo", e);
    } finally {
      setTimeout(() => { moving.current--; }, 300);
    }
  }
  const setStage = (st: Stage, focus = false) => {
    if (st !== "say") win.setAlwaysOnTop(false).catch(() => {});
    if (st === "compact") { setTip(null); setView("menu"); setLabel(""); }
    return place(st, sizeRef.current, focus);
  };

  // ---------- chargement, position mémorisée, taille ----------
  useEffect(() => {
    document.documentElement.style.background = document.body.style.background = "transparent";
    const applySettings = async (s: Settings) => {
      const sz = (["s", "m", "l"].includes(s.plumoSize ?? "") ? s.plumoSize : "m") as Size;
      if (sz !== sizeRef.current || !anchor.current) {
        // changement de taille : le compagnon garde son coin bas-droit
        const p = await win.outerPosition();
        const sf = await win.scaleFactor();
        const [ow, oh] = dimsOf("compact", sizeRef.current), [nw, nh] = dimsOf("compact", sz);
        if (!anchor.current) anchor.current = { x: p.x, y: p.y };
        else anchor.current = { x: anchor.current.x + Math.round((ow - nw) * sf), y: anchor.current.y + Math.round((oh - nh) * sf) };
        sizeRef.current = sz;
        setSize(sz);
        await place(stageRef.current, sz);
      }
    };
    api.settings().then(async (s) => { await applySettings(s); win.show(); });
    const us = listen("settings-changed", () => api.settings().then(applySettings));

    const load = () => api.notes().then((n) => {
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
          speak({
            kind: "done", text: "Bravo, c'est terminé !", sub: `Toutes les cases de « ${titleOf(x)} » sont cochées.`,
            actions: [
              { label: "Archiver la note", primary: true, run: () => api.setState(x.id, { archived: true, open: false }) },
              { label: `Merci ${avatar.name}`, run: () => {} },
            ],
          });
          break;
        }
      }
    });
    load();
    const u = listen("notes-changed", load);
    const u2 = listen("note-external", load);

    // un rappel sonne : le compagnon le présente avec des actions
    const u4 = listen<{ id: string; title: string; repeat: string }>("reminder-fired", ({ payload: r }) => {
      const later = (ms: number) => () => api.update(r.id, { reminder: Date.now() + ms });
      speak({
        kind: "reminder", text: "C'est l'heure !", sub: r.title, sticky: true,
        actions: r.repeat
          ? [{ label: "Ouvrir la note", primary: true, icon: <ExternalLink size={13} />, run: () => api.open(r.id) }, { label: "OK", run: () => {} }]
          : [
              { label: "C'est fait", primary: true, icon: <Check size={13} />, run: () => api.update(r.id, { reminder: null }) },
              { label: "Dans 10 min", icon: <Clock size={13} />, run: later(10 * 60_000) },
              { label: "Dans 1 h", icon: <Clock size={13} />, run: later(3600_000) },
              { label: "Ouvrir", icon: <ExternalLink size={13} />, run: () => api.open(r.id) },
            ],
      });
    });

    // le joueur déplace le compagnon : on retient le coin de la forme compacte
    let t: number | undefined;
    const u3 = win.onMoved(async ({ payload }) => {
      if (moving.current || payload.x < -10000 || payload.y < -10000) return;
      const sf = await win.scaleFactor();
      const [cw, ch] = dimsOf("compact"), [w, h] = dimsOf(stageRef.current);
      const s = sideRef.current;
      anchor.current = {
        x: s.x === "right" ? payload.x + Math.round((w - cw) * sf) : payload.x,
        y: s.y === "bottom" ? payload.y + Math.round((h - ch) * sf) : payload.y,
      };
      clearTimeout(t);
      t = window.setTimeout(async () => {
        if (await win.isMinimized()) { win.unminimize(); return; }
        const a = anchor.current!;
        api.setSettings({ plumoX: Math.round(a.x / sf), plumoY: Math.round(a.y / sf) });
      }, 500);
    });
    return () => { [u, u2, u3, u4, us].forEach((p) => p.then((f) => f())); };
  }, []);

  // ---------- il parle ----------
  const prevCounts = useRef<Map<string, number> | null>(null);
  const sayTimer = useRef(0);
  const overSay = useRef(false);
  function speak(s: Say) {
    if (stageRef.current === "panel") return; // l'utilisateur est déjà dans le menu
    setSay(s);
    // au premier plan le temps de parler, sans voler le clavier à la note en cours
    win.setAlwaysOnTop(true).catch(() => {});
    place("say");
    clearTimeout(sayTimer.current);
    if (s.sticky) return;
    const close = () => {
      if (overSay.current) { sayTimer.current = window.setTimeout(close, 2000); return; }
      setSay(null);
      setStage("compact");
    };
    sayTimer.current = window.setTimeout(close, 10000);
  }
  const answer = (run: () => void) => { clearTimeout(sayTimer.current); setSay(null); run(); setStage("compact"); };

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
      speak({
        kind: "info", text: "Bonjour !", sub: `Aujourd'hui : ${parts.join(" et ")}.`,
        actions: [
          { label: "Voir la liste", primary: true, run: () => { setView("tasks"); setTimeout(() => setStage("panel", true), 0); } },
          { label: "Plus tard", run: () => {} },
        ],
      });
    }, 5000);
    return () => clearTimeout(t);
  }, []);

  // ---------- survol : actions rapides ----------
  const hoverT = useRef(0);
  const enterBody = () => {
    clearTimeout(hoverT.current);
    if (stageRef.current === "compact" && !down.current) hoverT.current = window.setTimeout(() => { if (stageRef.current === "compact") setStage("hover"); }, 280);
  };
  useEffect(() => {
    const leave = () => {
      clearTimeout(hoverT.current);
      if (stageRef.current === "hover") hoverT.current = window.setTimeout(() => { if (stageRef.current === "hover") setStage("compact"); }, 380);
    };
    const enter = () => { if (stageRef.current === "hover") clearTimeout(hoverT.current); };
    document.documentElement.addEventListener("mouseleave", leave);
    document.documentElement.addEventListener("mouseenter", enter);
    return () => { document.documentElement.removeEventListener("mouseleave", leave); document.documentElement.removeEventListener("mouseenter", enter); };
  }, []);

  // ---------- menu : se ferme si on clique ailleurs ou Échap ----------
  useEffect(() => {
    if (stage !== "panel") return;
    const blur = win.onFocusChanged(({ payload }) => { if (!payload) setStage("compact"); });
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setStage("compact"); };
    window.addEventListener("keydown", key);
    return () => { blur.then((f) => f()); window.removeEventListener("keydown", key); };
  }, [stage]);

  // ---------- Ma journée / Ma semaine ----------
  async function runBrief(kind: "day" | "week") {
    setView("brief");
    if (stageRef.current !== "panel") await setStage("panel", true);
    setBrief({ kind, text: "", busy: true });
    try {
      const st = await ai.status();
      if (!st.ok || !st.models.length) throw "L'IA n'est pas encore installée. Va dans Réglages > Assistant IA pour l'installer en un clic.";
      const n = (await api.notes()).filter((x) => !x.archived && !x.trashed);
      const now = Date.now(), endDay = new Date(); endDay.setHours(23, 59, 59, 999);
      const horizon = kind === "day" ? endDay.getTime() : now + 7 * 86400_000;
      const lines: string[] = [`Nous sommes le ${new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}, il est ${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}.`];
      const late = n.filter(isLate);
      if (late.length) lines.push("Rappels en retard :", ...late.map((x) => `- ${titleOf(x)} (${lateBy(x.reminder!)})`));
      const soon = n.filter((x) => x.reminder && x.reminder > now && x.reminder <= horizon).sort((a, b) => a.reminder! - b.reminder!);
      if (soon.length) lines.push(kind === "day" ? "Rappels prévus aujourd'hui :" : "Rappels des 7 prochains jours :", ...soon.map((x) => `- ${titleOf(x)} : ${new Date(x.reminder!).toLocaleString("fr-FR", { weekday: "short", hour: "2-digit", minute: "2-digit" })}`));
      const tasks = openTasks(n);
      if (tasks.length) lines.push("Tâches non cochées :", ...tasks.slice(0, 40).map((t) => `- ${t.text} (note « ${t.note} »)`));
      const since = now - (kind === "day" ? 2 : 7) * 86400_000;
      const recent = n.filter((x) => x.updated >= since).sort((a, b) => b.updated - a.updated).slice(0, 12);
      if (recent.length) lines.push("Notes modifiées récemment :", ...recent.map((x) => `- ${titleOf(x)} : ${x.text.replace(/\s+/g, " ").slice(0, 160)}`));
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

  // ---------- glisser pour déplacer ----------
  const down = useRef<{ x: number; y: number; dragged: boolean } | null>(null);
  const poke = () => {
    if (down.current?.dragged) return;
    if (stageRef.current === "say") { setSay(null); setStage("compact"); return; }
    setStage(stageRef.current === "panel" ? "compact" : "panel", true);
  };
  const resize = (sz: Size) => api.setSettings({ plumoSize: sz } as Partial<Settings>);

  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 30_000); return () => clearInterval(t); }, []);
  const live = notes.filter((n) => !n.archived && !n.trashed);
  const lateNotes = live.filter(isLate).sort((a, b) => a.reminder! - b.reminder!);
  const todo = countTodo(notes);
  const tasks = view === "tasks" ? openTasks(notes) : [];
  const hour = new Date().getHours();
  const mood: Mood = stage !== "compact" ? "happy" : hour >= 22 || hour < 7 ? "sleepy" : "idle";
  const hue = HUES[avatar.hue]?.c ?? HUES.violet.c;
  const go = (f: () => unknown) => () => { f(); setStage("compact"); };

  const quick = [
    { icon: <Plus size={17} />, label: "Nouvelle note", run: go(() => api.create()) },
    { icon: <Sun size={17} />, label: "Ma journée", run: () => runBrief("day") },
    { icon: <ListTodo size={17} />, label: todo ? `${todo} tâche${todo > 1 ? "s" : ""} à faire` : "À faire", run: () => { setView("tasks"); setStage("panel", true); }, badge: lateNotes.length || todo || 0, late: lateNotes.length > 0 },
    { icon: <Search size={17} />, label: "Toutes les notes", run: go(() => api.hub()) },
  ];

  return (
    <div className={`plumo-desk st-${stage} x-${side.x} y-${side.y} sz-${size}`}
      style={{ ["--pc" as string]: hue[1], ["--pc2" as string]: hue[0], ["--pc3" as string]: hue[2] }}>
      {stage === "hover" && (
        <div className="pd-quick">
          {label && <span className="pd-quick-label">{label}</span>}
          <div className="pd-quick-row">
            {quick.map((q) => (
              <button key={q.label} className="pd-qbtn" onClick={q.run} onMouseEnter={() => setLabel(q.label)} onMouseLeave={() => setLabel("")} aria-label={q.label}>
                {q.icon}
                {!!q.badge && <i className={q.late ? "late" : ""}>{q.badge}</i>}
              </button>
            ))}
          </div>
        </div>
      )}

      {stage === "say" && say && (
        <div className={`pd-bubble k-${say.kind}`} onMouseEnter={() => { overSay.current = true; }} onMouseLeave={() => { overSay.current = false; }}>
          <div className="pd-bubble-top">
            <span className="pd-bubble-ico">{say.kind === "reminder" ? <Bell size={16} /> : say.kind === "done" ? <PartyPopper size={16} /> : <Sun size={16} />}</span>
            <div className="pd-bubble-txt">
              <b>{say.text}</b>
              {say.sub && <span>{say.sub}</span>}
            </div>
            <button className="pd-x" aria-label="Fermer" onClick={() => answer(() => {})}><X size={14} /></button>
          </div>
          <div className={`pd-bubble-btns n${say.actions.length}`}>
            {say.actions.map((a) => (
              <button key={a.label} className={a.primary ? "primary" : ""} onClick={() => answer(a.run)}>{a.icon}{a.label}</button>
            ))}
          </div>
        </div>
      )}

      {stage === "panel" && (
        <div className="pd-panel">
          {view === "menu" && (
            <>
              <div className="pd-hero">
                <div>
                  <b>{greet()} !</b>
                  <span>{name} · {new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}</span>
                </div>
                <button className="pd-x" aria-label="Fermer" onClick={() => setStage("compact")}><X size={15} /></button>
              </div>
              <div className="pd-stats">
                <button className={`pd-stat ${lateNotes.length ? "late" : ""}`} onClick={() => setView("tasks")}>
                  <Bell size={15} /><b>{lateNotes.length}</b><span>en retard</span>
                </button>
                <button className="pd-stat" onClick={() => setView("tasks")}>
                  <ListTodo size={15} /><b>{todo}</b><span>à faire</span>
                </button>
                <button className="pd-stat" onClick={go(() => api.hub())}>
                  <Square size={15} /><b>{live.filter((n) => n.open).length}</b><span>ouvertes</span>
                </button>
              </div>
              {tip && <div className="pd-tip"><Lightbulb size={14} /><span>{tip}</span></div>}
              <div className="pd-tiles">
                <button onClick={go(() => api.create())}><Plus size={18} /><span>Nouvelle note</span></button>
                <button onClick={() => runBrief("day")}><Sun size={18} /><span>Ma journée</span></button>
                <button onClick={() => runBrief("week")}><CalendarDays size={18} /><span>Ma semaine</span></button>
                <button onClick={go(() => api.hub())}><Search size={18} /><span>Toutes les notes</span></button>
              </div>
              <div className="pd-list-actions">
                <button onClick={go(() => { hidden ? api.showAll() : api.hideAll(); setHidden(!hidden); })}>
                  {hidden ? <Eye size={15} /> : <EyeOff size={15} />} {hidden ? "Afficher les notes" : "Masquer les notes"}
                </button>
                <button onClick={go(() => invoke("arrange_notes"))}><LayoutGrid size={15} /> Ranger les notes</button>
                <button onClick={() => setTip(TIPS[Math.floor(Math.random() * TIPS.length)])}><Lightbulb size={15} /> Une astuce</button>
                <button onClick={go(async () => { await api.hub(); setTimeout(() => emit("show-tour"), 700); })}><MapIcon size={15} /> Visite guidée</button>
              </div>
              <div className="pd-foot">
                <div className="pd-size" title={`Taille de ${name}`}>
                  <Minus size={12} />
                  {(["s", "m", "l"] as Size[]).map((k) => (
                    <button key={k} className={size === k ? "on" : ""} onClick={() => resize(k)} aria-label={`Taille ${k}`}><i className={`d-${k}`} /></button>
                  ))}
                  <Plus size={12} />
                </div>
                <button className="pd-quiet" onClick={() => setPlumo(false)} title="Réactivable depuis l'icône Plume de la barre des tâches">Ranger {name}</button>
              </div>
            </>
          )}

          {view === "tasks" && (
            <>
              <div className="pd-subhead">
                <button className="pd-back" aria-label="Retour" onClick={() => setView("menu")}><ArrowLeft size={15} /></button>
                <b>À faire</b>
              </div>
              <div className="pd-list">
                {lateNotes.map((n) => (
                  <button key={"r" + n.id} className="pd-task late" onClick={go(() => api.open(n.id))}>
                    <Bell size={14} />
                    <span><b>{titleOf(n)}</b><small>Rappel {lateBy(n.reminder!)}</small></span>
                  </button>
                ))}
                {tasks.map((t, i) => (
                  <button key={i} className={`pd-task ${t.late ? "late-note" : ""}`} onClick={go(() => api.open(t.noteId))} title={`Ouvrir « ${t.note} »`}>
                    <Square size={14} />
                    <span>{t.text}<small>{t.note}</small></span>
                  </button>
                ))}
                {!lateNotes.length && !tasks.length && <div className="pd-empty">Rien à faire, profite !</div>}
              </div>
            </>
          )}

          {view === "brief" && brief && (
            <>
              <div className="pd-subhead">
                <button className="pd-back" aria-label="Retour" onClick={() => setView("menu")}><ArrowLeft size={15} /></button>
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
          )}
        </div>
      )}

      <div className="pd-body" style={{ width: BW, height: BH }}
        onMouseEnter={enterBody}
        onMouseDown={(e) => { if (e.button === 0) down.current = { x: e.screenX, y: e.screenY, dragged: false }; }}
        onMouseMove={(e) => {
          const d = down.current;
          if (!d || d.dragged || stage === "panel") return;
          if (Math.abs(e.screenX - d.x) + Math.abs(e.screenY - d.y) > 4) { d.dragged = true; clearTimeout(hoverT.current); win.startDragging(); }
        }}
        onMouseUp={() => { setTimeout(() => { down.current = null; }, 0); }}
        onWheel={(e) => { if (!e.ctrlKey) return; const order: Size[] = ["s", "m", "l"]; const i = order.indexOf(size) + (e.deltaY < 0 ? 1 : -1); if (order[i]) resize(order[i]); }}
        title={stage === "compact" ? `${name} — survole pour les actions, clique pour le menu, Ctrl+molette pour la taille` : undefined}>
        <Mascot mood={mood} size={m} onPoke={poke} />
        {(todo > 0 || lateNotes.length > 0) && stage === "compact" && <span className={`pd-badge ${lateNotes.length ? "late" : ""}`}>{lateNotes.length ? <Bell size={10} /> : todo}</span>}
      </div>
    </div>
  );
}
