import { useEffect, useRef, useState } from "react";
import { Editor } from "@tiptap/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { listen } from "@tauri-apps/api/event";
import {
  SpellCheck, PenLine, Scissors, Briefcase, ListChecks, ListTodo, AlignLeft, Languages, Type,
  MessageCircleQuestion, Check, Copy, CornerDownLeft, X, Loader2, ArrowUp,
} from "lucide-react";
import { ai, AiStatus } from "./api";

import GUIDE from "./plumo-guide.md?raw";

type Action = { id: string; label: string; icon: React.ReactNode; prompt: string; mode?: "title" | "ask" };

const ACTIONS: Action[] = [
  { id: "fix", label: "Corriger l'orthographe", icon: <SpellCheck size={14} />,
    prompt: "Corrige l'orthographe, la grammaire, les accents et la ponctuation. Ne change ni le style, ni le sens, ni la structure (titres, listes, cases)." },
  { id: "clear", label: "Rendre plus clair", icon: <PenLine size={14} />,
    prompt: "Reformule pour que ce soit plus clair et fluide, sans perdre d'information. Garde la structure (titres, listes, cases)." },
  { id: "short", label: "Raccourcir", icon: <Scissors size={14} />,
    prompt: "Raccourcis le texte au maximum en gardant toutes les informations importantes." },
  { id: "pro", label: "Ton professionnel", icon: <Briefcase size={14} />,
    prompt: "Réécris le texte sur un ton professionnel et courtois, en gardant le sens et la structure." },
  { id: "list", label: "Transformer en checklist", icon: <ListChecks size={14} />,
    prompt: "Transforme le texte en liste de tâches courtes et concrètes, une par ligne, chacune commençant par '- [ ] '. Garde les cases déjà cochées en '- [x] '." },
  { id: "tasks", label: "Extraire les tâches", icon: <ListTodo size={14} />,
    prompt: "Extrais uniquement les actions à faire (qui fait quoi, quand si précisé), une par ligne, chacune commençant par '- [ ] '. S'il n'y en a aucune, réponds 'Aucune tâche.'" },
  { id: "sum", label: "Résumer", icon: <AlignLeft size={14} />,
    prompt: "Résume le texte en 3 à 5 puces simples commençant par '- ' (jamais de cases à cocher). N'oublie aucune date, échéance, personne ou chiffre important." },
  { id: "en", label: "Traduire en anglais", icon: <Languages size={14} />,
    prompt: "Traduis le texte en anglais naturel, en gardant la structure." },
  { id: "fr", label: "Traduire en français", icon: <Languages size={14} />,
    prompt: "Traduis le texte en français naturel, en gardant la structure." },
  { id: "title", label: "Trouver un titre", icon: <Type size={14} />, mode: "title",
    prompt: "Propose un titre court (2 à 6 mots) pour cette note. Réponds uniquement avec le titre, sans guillemets ni ponctuation finale." },
];

/* ---------- conversion texte <-> note ---------- */

function nodeText(n: any): string {
  return n.textContent ?? "";
}

/** Serialise the editor (or a selection) to the simple Markdown the model sees. */
function toMarkdown(editor: Editor, from?: number, to?: number): string {
  const lines: string[] = [];
  const doc = editor.state.doc;
  const slice = from !== undefined && to !== undefined ? doc.slice(from, to).content : doc.content;
  slice.forEach((n: any) => {
    const t = n.type.name;
    if (t === "heading") lines.push("# " + nodeText(n));
    else if (t === "taskList") n.forEach((i: any) => lines.push(`- [${i.attrs.checked ? "x" : " "}] ${nodeText(i)}`));
    else if (t === "bulletList") n.forEach((i: any) => lines.push("- " + nodeText(i)));
    else if (t === "orderedList") { let k = 1; n.forEach((i: any) => lines.push(`${k++}. ${nodeText(i)}`)); }
    else if (t === "listItem" || t === "taskItem") lines.push("- " + nodeText(n));
    else lines.push(nodeText(n));
  });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inline = (s: string) =>
  esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");

/** Convert the model's Markdown answer to HTML TipTap understands. */
export function mdToHtml(md: string): string {
  const out: string[] = [];
  let list: "task" | "ul" | "ol" | null = null;
  const close = () => {
    if (list === "task") out.push("</ul>");
    if (list === "ul") out.push("</ul>");
    if (list === "ol") out.push("</ol>");
    list = null;
  };
  const open = (k: "task" | "ul" | "ol") => {
    if (list === k) return;
    close();
    out.push(k === "task" ? '<ul data-type="taskList">' : k === "ul" ? "<ul>" : "<ol>");
    list = k;
  };
  for (const raw of md.replace(/^```\w*\n?|```$/g, "").split("\n")) {
    const l = raw.trimEnd();
    let m;
    if ((m = l.match(/^\s*[-*•]\s*\[( |x|X)\]\s*(.*)$/))) {
      open("task");
      out.push(`<li data-type="taskItem" data-checked="${m[1] !== " "}"><p>${inline(m[2])}</p></li>`);
    } else if ((m = l.match(/^\s*[-*•]\s+(.*)$/))) {
      open("ul");
      out.push(`<li><p>${inline(m[1])}</p></li>`);
    } else if ((m = l.match(/^\s*\d+[.)]\s+(.*)$/))) {
      open("ol");
      out.push(`<li><p>${inline(m[1])}</p></li>`);
    } else if ((m = l.match(/^#{1,6}\s+(.*)$/))) {
      close();
      out.push(`<h2>${inline(m[1])}</h2>`);
    } else if (l.trim() === "") {
      close();
    } else {
      close();
      out.push(`<p>${inline(l)}</p>`);
    }
  }
  close();
  return out.join("");
}

/* ---------- UI ---------- */

type Result = { action: Action; text: string; range: { from: number; to: number } | null };

export function AiButton({ editor }: { editor: Editor | null }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<Result | null>(null);
  const [q, setQ] = useState("");
  const [copied, setCopied] = useState(false);
  const [live, setLive] = useState("");
  const [phase, setPhase] = useState("");
  const [seen, setSeen] = useState<string[]>([]);
  const [t0, setT0] = useState(0);
  const [, tick] = useState(0);
  useEffect(() => { if (!busy) return; const id = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(id); }, [busy]);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    ai.status().then((s) => { setStatus(s); if (s.ok) ai.warmup(); });
    const down = (e: MouseEvent) => { if (!busy && ref.current && !ref.current.contains(e.target as Node)) reset(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") reset(); };
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("mousedown", down); window.removeEventListener("keydown", key); };
  }, [open, busy]);

  if (!editor) return null;

  function reset() { setOpen(false); setRes(null); setErr(null); setQ(""); setCopied(false); }

  async function run(a: Action, question?: string) {
    if (!editor) return;
    const { from, to, empty } = editor.state.selection;
    const range = empty || a.mode === "title" ? null : { from, to };
    const text = range ? toMarkdown(editor, from, to) : toMarkdown(editor);
    if (!text.trim()) { setErr("La note est vide."); return; }
    setErr(null); setRes(null); setBusy(a.id);
    try {
      const task = (a.mode === "ask"
        ? "Réponds à la question de l'utilisateur en t'appuyant uniquement sur la note fournie. Sois bref et concret."
        : a.prompt);
      const input = a.mode === "ask" ? `Note :\n${text}\n\nQuestion : ${question}` : text;
      const req = Math.random().toString(36).slice(2);
      setPhase("read"); setSeen([]); setT0(Date.now());
      const un = await listen<{ req: string; text: string }>("ai-chunk", (e) => { if (e.payload.req === req) { setLive(e.payload.text); setPhase("write"); } });
      const un2 = await listen<{ req: string; phase: string }>("ai-phase", (e) => { if (e.payload.req === req) { setPhase(e.payload.phase); setSeen((s) => [...s, e.payload.phase]); } });
      let out = "";
      try { out = await ai.run(req, GUIDE, task, input); } finally { un(); un2(); setLive(""); setPhase(""); }
      if (!out) throw "Réponse vide.";
      setRes({ action: a, text: a.mode === "title" ? out.split("\n")[0].replace(/^#+\s*|["«»]/g, "").trim() : out, range });
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(null);
    }
  }

  function apply(how: "replace" | "below") {
    if (!editor || !res) return;
    const html = res.action.mode === "title" ? `<h2>${inline(res.text)}</h2>` : mdToHtml(res.text);
    const ch = editor.chain().focus();
    if (res.action.mode === "title") ch.insertContentAt(0, html).run();
    else if (how === "below") ch.insertContentAt(res.range ? res.range.to : editor.state.doc.content.size, html).run();
    else if (res.range) ch.insertContentAt(res.range, html).run();
    else ch.setContent(html, true).run();
    reset();
  }

  const ask: Action = { id: "ask", label: "Question", icon: <MessageCircleQuestion size={14} />, prompt: "", mode: "ask" };
  const sel = !editor.state.selection.empty;

  return (
    <div className="ai-wrap" ref={ref}>
      <button className={`ib ai-btn ${open ? "on" : ""}`} title="Assistant Plumo (IA locale)" onMouseDown={(e) => e.preventDefault()}
        onClick={() => (open ? reset() : setOpen(true))}>
        <PlumoIcon size={15} />
      </button>
      {open && (
        <div className="ai-pop" onMouseDown={(e) => { if (!(e.target as HTMLElement).closest("input")) e.preventDefault(); }}>
          {status && (!status.ok || status.models.length === 0) ? (
            <AiSetup status={status} onChange={setStatus} compact />
          ) : res ? (
            <div className="ai-res">
              <div className="ai-head">{res.action.icon}{res.action.label}</div>
              <div className="ai-preview">{res.text}</div>
              <div className="ai-acts">
                {res.action.mode === "title" ? (
                  <button className="ai-primary" onClick={() => apply("replace")}><Check size={13} /> Ajouter en titre</button>
                ) : res.action.mode === "ask" ? (
                  <button className="ai-primary" onClick={() => apply("below")}><CornerDownLeft size={13} /> Insérer dans la note</button>
                ) : (
                  <>
                    <button className="ai-primary" onClick={() => apply("replace")}><Check size={13} /> Remplacer</button>
                    <button onClick={() => apply("below")}><CornerDownLeft size={13} /> Insérer dessous</button>
                  </>
                )}
                <button title="Copier" onClick={() => { navigator.clipboard.writeText(res.text); setCopied(true); }}>
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                </button>
                <button title="Annuler" onClick={() => setRes(null)}><X size={13} /></button>
              </div>
            </div>
          ) : (
            <>
              <div className="ai-scope">
                {sel ? "Sur la sélection" : "Sur toute la note"}
                {status?.model && <span className="ai-model">{status.model}</span>}
              </div>
              {busy ? (
                <>
                  <div className="ai-head"><Loader2 size={14} className="spin" />{ACTIONS.find((a) => a.id === busy)?.label ?? "Réponse à ta question"}</div>
                  <AiProgress phase={phase} seen={seen} since={t0} model={status?.model || ""} words={live.trim() ? live.trim().split(/\s+/).length : 0} />
                  {live && <div className="ai-preview ai-live">{live}<span className="ai-caret" /></div>}
                </>
              ) : (
                <>
                  <div className="ai-list">
                    {ACTIONS.map((a) => (
                      <button key={a.id} disabled={!status} onClick={() => run(a)}>{a.icon}{a.label}</button>
                    ))}
                  </div>
                  <form className="ai-ask" onSubmit={(e) => { e.preventDefault(); if (q.trim()) run(ask, q.trim()); }}>
                    <input placeholder="Poser une question sur la note…" value={q} onChange={(e) => setQ(e.target.value)} disabled={!status} />
                    <button type="submit" disabled={!q.trim()}><ArrowUp size={13} /></button>
                  </form>
                </>
              )}
              {err && <div className="ai-err">{err}</div>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Plumo, the mascot, drawn as a line icon in the same style as the other icons. */
export function PlumoIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5c4.1 0 7 2.9 7 7 0 4.2-3 7-7 7s-7-2.8-7-7c0-4.1 2.9-7 7-7Z" />
      <path d="M12 5c0-1.5.9-2.5 2.3-2.7" />
      <circle cx="9.7" cy="11.8" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="14.3" cy="11.8" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}


/** Modèle optionnel « qualité » (testé : meilleure rédaction, ~6 mots/s sans carte graphique). */
export const PREMIUM = { model: "ministral-3:8b", label: "Ministral 3 8B", size: "5,6" };

/** Shown when the AI can't run: guides the user, installs the model in one click. */
export function AiSetup({ status, onChange, compact }: { status: AiStatus | null; onChange: (s: AiStatus) => void; compact?: boolean }) {
  const [pull, setPull] = useState<{ pct: number; label: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Re-check every few seconds while Ollama is missing, so it lights up as soon as it is installed.
  useEffect(() => {
    if (!status || status.ok) return;
    const t = setInterval(() => ai.status().then((s) => { if (s.ok) onChange(s); }), 4000);
    return () => clearInterval(t);
  }, [status?.ok]);

  async function install(model: string, step = "") {
    setErr(null); setPull({ pct: 0, label: "Connexion…" });
    const un = await listen<{ status: string; completed?: number; total?: number }>("ai-pull", (e) => {
      const { status: s, completed, total } = e.payload;
      if (s.startsWith("pulling") && total && total < 1e8) return; // petits fichiers annexes : on garde la barre du gros fichier
      const pct = total ? Math.round(((completed || 0) / total) * 100) : 0;
      const label = s.startsWith("pulling") && total ? `${step}Téléchargement du modèle… ${pct} % (${(total / 1e9).toFixed(1)} Go)`
        : s === "success" ? "Terminé" : s.startsWith("verifying") ? "Vérification…" : "Préparation…";
      setPull({ pct, label });
    });
    try {
      await ai.pull(model);
      onChange(await ai.status());
    } catch (e) {
      setErr(String(e));
    } finally {
      un(); setPull(null);
    }
  }

  /** Tout en un : installe Ollama en arrière-plan, puis le modèle conseillé. */
  async function setupAll() {
    setErr(null); setPull({ pct: 0, label: "Connexion…" });
    const un = await listen<{ phase: string; completed: number; total: number }>("ai-install", (e) => {
      const { phase, completed, total } = e.payload;
      if (phase === "download") {
        const pct = total ? Math.round((completed / total) * 100) : 0;
        setPull({ pct, label: `Étape 1/2 · Téléchargement d'Ollama… ${pct} %${total ? ` (${(total / 1e9).toFixed(1)} Go)` : ""}` });
      } else setPull({ pct: 100, label: phase === "install" ? "Étape 1/2 · Installation d'Ollama…" : "Étape 1/2 · Démarrage d'Ollama…" });
    });
    try {
      await ai.install();
    } catch (e) {
      setErr(String(e)); setPull(null); return;
    } finally {
      un();
    }
    const s = await ai.status();
    if (s.ok && s.models.length === 0) await install(s.recModel, "Étape 2/2 · ");
    else { setPull(null); onChange(s); }
  }

  if (!status) return null;
  const noModel = status.ok && status.models.length === 0;
  const tag = (m: string) => (m.includes(":") ? m : m + ":latest");
  const missingRec = status.ok && !status.models.some((m) => tag(m) === tag(status.recModel));
  const hasPremium = status.models.some((m) => tag(m) === tag(PREMIUM.model));
  const offerPremium = !compact && status.ok && !noModel && !missingRec && !hasPremium && status.ramGb >= 15;
  if (status.ok && !noModel && (compact || !missingRec) && !offerPremium) return null;
  const light = status.recModel.includes("1.7b");
  const ram = status.ramGb > 0 ? `${Math.round(status.ramGb)} Go de mémoire` : "ton PC";
  const why = status.recModel.startsWith("ministral") ? `Choisie pour ${ram} : rédaction soignée en français, quelques secondes par action.` : light
    ? `Version légère pour ${ram} : moins précise, mais elle tient dans peu de mémoire.`
    : `Bonne en français et rapide, même sans carte graphique (quelques secondes par action).`;
  const size = status.recSizeGb.toLocaleString("fr-FR");

  return (
    <div className="ai-off">
      {!status.ok ? (
        <>
          <b>L'IA locale n'est pas installée</b>
          <span>Plumo utilise Ollama, une IA qui tourne sur ton PC : gratuite, et tes notes ne sortent jamais de l'ordinateur.</span>
          {pull ? (
            <div className="ai-pull">
              <div className="ai-bar"><i style={{ width: `${pull.pct}%` }} /></div>
              <span>{pull.label}</span>
              <span>Tu peux continuer à écrire, ça se fait en arrière-plan.</span>
            </div>
          ) : (
            <>
              <span>Un clic : Plume installe Ollama puis le modèle {status.recLabel}, tout seul, en arrière-plan (environ {Math.round(2 + status.recSizeGb)} Go à télécharger, une seule fois).</span>
              <button className="ai-link" onClick={setupAll}>{err ? "Réessayer" : "Installer l'IA"}</button>
              {err && <button className="ai-alt" onClick={() => openUrl("https://ollama.com/download")}>Installer à la main depuis ollama.com</button>}
            </>
          )}
          <span className="ai-note">En attendant, le correcteur de Windows souligne les fautes en rouge : clic droit sur un mot pour le corriger.</span>
        </>
      ) : offerPremium ? (
        <>
          <b>Option : {PREMIUM.label} (Mistral AI)</b>
          <span>Rédaction plus soignée (typographie, résumés plus complets), mais environ 2 fois plus lent. Pour les PC avec 16 Go de mémoire ou plus. {PREMIUM.size} Go.</span>
          {pull ? (
            <div className="ai-pull">
              <div className="ai-bar"><i style={{ width: `${pull.pct}%` }} /></div>
              <span>{pull.label}</span>
            </div>
          ) : (
            <button className="pill" style={{ alignSelf: "flex-start" }} onClick={() => install(PREMIUM.model)}>Installer {PREMIUM.label}</button>
          )}
        </>
      ) : (
        <>
          <b>{noModel ? "Il manque le modèle d'IA" : `Modèle conseillé pour ce PC : ${status.recLabel}`}</b>
          <span>{noModel ? `Ollama est prêt. Il reste à installer ${status.recLabel} (${size} Go, une seule fois).` : `Tu utilises ${status.model}.`} {why}</span>
          {pull ? (
            <div className="ai-pull">
              <div className="ai-bar"><i style={{ width: `${pull.pct}%` }} /></div>
              <span>{pull.label}</span>
            </div>
          ) : (
            <button className="ai-link" onClick={() => install(status.recModel)}>Installer {status.recLabel} ({size} Go)</button>
          )}
        </>
      )}
      {err && <div className="ai-err">{err}</div>}
    </div>
  );
}

const PHASES: [string, string][] = [["start", "Démarrage de l'IA"], ["load", "Chargement du modèle en mémoire"], ["read", "Lecture de la note"], ["write", "Écriture"]];
/** Où en est l'IA : étapes, temps écoulé, mots écrits. */
function AiProgress({ phase, seen, since, model, words }: { phase: string; seen: string[]; since: number; model: string; words: number }) {
  const cur = PHASES.findIndex(([k]) => k === phase);
  const secs = since ? Math.floor((Date.now() - since) / 1000) : 0;
  const steps = PHASES.filter(([k], i) => i >= 2 || seen.includes(k));
  const hint = phase === "load" ? `${model.split(":")[0]} se charge, seulement au premier usage (jusqu'à 30 s).`
    : phase === "read" && secs > 6 ? "Les longues notes prennent un peu plus de temps."
    : phase === "start" ? "Ollama se lance en arrière-plan." : "";
  return (
    <div className="ai-prog">
      <div className="ai-prog-steps">
        {steps.map(([k, label]) => {
          const i = PHASES.findIndex(([kk]) => kk === k);
          const st = i < cur ? "done" : i === cur ? "now" : "todo";
          return (
            <div key={k} className={`ai-step ${st}`}>
              <span className="ai-dot">{st === "done" ? <Check size={10} strokeWidth={3} /> : st === "now" ? <Loader2 size={11} className="spin" /> : null}</span>
              <span>{label}{k === "write" && st === "now" && words ? ` · ${words} mot${words > 1 ? "s" : ""}` : ""}</span>
            </div>
          );
        })}
        <span className="ai-time">{secs} s</span>
      </div>
      {hint && <div className="ai-prog-hint">{hint}</div>}
    </div>
  );
}
