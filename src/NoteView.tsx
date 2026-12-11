import { useEffect, useRef, useState } from "react";
import { useEditor, EditorContent, Editor, Extension } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Placeholder from "@tiptap/extension-placeholder";
import Link from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";
import Highlight from "@tiptap/extension-highlight";
import { TextSelection } from "@tiptap/pm/state";
import { Node as PMNode } from "@tiptap/pm/model";
import { EditorView } from "@tiptap/pm/view";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Pin, PinOff, ChevronsUpDown, MoreHorizontal, X, Plus, Bold, Italic, Strikethrough, Heading2,
  List, ListChecks, Highlighter, Bell, Archive, Trash2, Search, Copy, CopyPlus, Ghost, ListX,
  Magnet, Unlink, ChevronsDownUp, ChevronsUpDown as Expand, Ban, Repeat, FileDown,
} from "lucide-react";
import { emit } from "@tauri-apps/api/event";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";

const HL = [
  { name: "Jaune", c: "rgba(250, 204, 21, .42)" }, { name: "Vert", c: "rgba(74, 222, 128, .38)" },
  { name: "Bleu", c: "rgba(96, 165, 250, .40)" }, { name: "Rose", c: "rgba(244, 114, 182, .38)" },
  { name: "Violet", c: "rgba(167, 139, 250, .42)" }, { name: "Orange", c: "rgba(251, 146, 60, .40)" },
];

function taskStats(doc: PMNode) {
  let done = 0, total = 0;
  doc.descendants((n) => { if (n.type.name === "taskItem" && n.firstChild?.textContent.trim()) { total++; if (n.attrs.checked) done++; } });
  return { done, total };
}
import { AiButton } from "./Ai";
import { api, COLORS, Note, tagsOf, fmtDate, ago, groupColor, projects as projApi, Project, isLate, lateBy, lateShort, shortDate, snoozeTimes, REPEATS, repeatShort } from "./api";

const BAR = 46;


export default function NoteView({ id }: { id: string }) {
  const win = getCurrentWindow();
  const [note, setNote] = useState<Note | null>(null);
  const [menu, setMenu] = useState(false);
  const [stats, setStats] = useState({ done: 0, total: 0 });
  const [closing, setClosing] = useState(false);
  const [pulse, setPulse] = useState(false);
  const [burst, setBurst] = useState(0);
  const [projs, setProjs] = useState<Project[]>([]);
  const wasAll = useRef(true);
  useEffect(() => {
    const all = stats.total > 0 && stats.done === stats.total;
    if (all && !wasAll.current) setBurst(Date.now());
    wasAll.current = all;
  }, [stats]);
  useEffect(() => {
    projApi.list().then(setProjs);
    const u1 = listen<string[]>("snapped", (e) => {
      if (e.payload.includes(id)) { setPulse(true); setTimeout(() => setPulse(false), 700); }
    });
    const u2 = listen("notes-changed", () => projApi.list().then(setProjs));
    return () => { u1.then((f) => f()); u2.then((f) => f()); };
  }, []);
  const noteRef = useRef<Note | null>(null);
  noteRef.current = note;
  const pending = useRef<Partial<Note>>({});
  const timer = useRef<number>();

  const flush = () => {
    const p = pending.current;
    pending.current = {};
    if (Object.keys(p).length) api.update(id, p);
  };
  const queue = (p: Partial<Note>, delay = 400) => {
    Object.assign(pending.current, p);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, delay);
  };
  const patch = (p: Partial<Note>) => {
    setNote((n) => (n ? { ...n, ...p } : n));
    queue(p, 0);
  };

  const editor = useEditor({
    extensions: [
      StarterKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: "Écris quelque chose…" }),
      Link.configure({ autolink: true, openOnClick: false, protocols: ["plume-file"] }),
      Image.configure({ allowBase64: true }),
      Highlight.configure({ multicolor: true }),
      Extension.create({
        name: "quickShortcuts",
        addKeyboardShortcuts() {
          return {
            // inside a checklist: add a new box below; otherwise turn every selected line into a box
            "Mod-1": () => {
              const ed = this.editor;
              if (ed.isActive("taskItem")) {
                return ed.chain()
                  .command(({ tr }) => { tr.setSelection(TextSelection.create(tr.doc, tr.selection.$from.end())); return true; })
                  .splitListItem("taskItem").run();
              }
              return ed.commands.toggleTaskList();
            },
            "Mod-t": () => this.editor.commands.toggleHeading({ level: 2 }),
          };
        },
      }),
    ],
    onCreate: ({ editor }) => setStats(taskStats(editor.state.doc)),
    onUpdate: ({ editor }) => {
      setStats(taskStats(editor.state.doc));
      const text = editor.getText({ blockSeparator: "\n" });
      queue({ content: editor.getHTML(), text, tags: tagsOf(text) });
    },
    editorProps: {
      attributes: { spellcheck: "true" },
      handleClick: (_v, _p, e) => {
        const a = (e.target as HTMLElement).closest("a");
        const href = a?.getAttribute("href") || "";
        // pièce jointe : un simple clic l'ouvre avec l'application Windows habituelle
        if (href.startsWith("plume-file:")) { invoke("open_attachment", { path: decodeURIComponent(href.slice(11)) }); return true; }
        if (a && e.ctrlKey) { openUrl(a.href); return true; }
        return false;
      },
      handlePaste: (view, e) => {
        const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
        if (!files.length) return false;
        insertImages(view, files);
        return true;
      },
      handleDrop: (view, e, _slice, moved) => {
        if (moved) return false;
        const all = [...(e.dataTransfer?.files ?? [])];
        const files = all.filter((f) => f.type.startsWith("image/"));
        const others = all.filter((f) => !f.type.startsWith("image/"));
        if (!all.length) return false;
        e.preventDefault();
        const pos = view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos;
        if (files.length) insertImages(view, files, pos);
        if (others.length) attachFiles(view, others, pos);
        return true;
      },
    },
  });

  // initial load
  useEffect(() => {
    if (!editor) return;
    api.note(id).then((n) => {
      if (!n) return;
      setNote(n);
      editor.commands.setContent(n.content || "", false);
      setStats(taskStats(editor.state.doc));
      requestAnimationFrame(() => {
        win.show();
        if (!n.content) { win.setFocus(); editor.commands.focus("end"); }
      });
    });
    const un = listen("note-external", async () => {
      const n = await api.note(id);
      if (n) setNote((o) => (o ? { ...o, reminder: n.reminder, reminded: n.reminded, repeat: n.repeat, color: n.color, pinned: n.pinned, group: n.group, project: n.project } : n));
    });
    const un3 = listen("note-remote", async () => {
      const n = await api.note(id);
      if (!n) return;
      if (!editor.isFocused) editor.commands.setContent(n.content, false);
      setNote((o) => (o ? { ...o, content: n.content, text: n.text, reminder: n.reminder, repeat: n.repeat, color: n.color, tags: n.tags, project: n.project, updated: n.updated } : n));
    });
    const un2 = listen<boolean>("collapse-all", (e) => {
      if (noteRef.current && noteRef.current.collapsed !== e.payload) toggleCollapse();
    });
    return () => { un.then((f) => f()); un2.then((f) => f()); un3.then((f) => f()); };
  }, [editor]);

  // remember geometry
  useEffect(() => {
    const geo = async () => {
      const sf = await win.scaleFactor();
      // fenêtre réduite par Windows (« afficher le bureau ») : elle est à -32000, on ne sauvegarde pas ça
      if (await win.isMinimized()) return;
      const p = (await win.outerPosition()).toLogical(sf);
      if (p.x <= -30000 || p.y <= -30000) return;
      const s = (await win.innerSize()).toLogical(sf);
      const g: Partial<Note> = { x: Math.round(p.x), y: Math.round(p.y), w: Math.round(s.width) };
      if (noteRef.current?.collapsed && s.height > BAR + 40) {
        // note repliée qu'on agrandit à la main : on la déplie pour montrer son contenu
        g.collapsed = false;
        noteRef.current = { ...noteRef.current, collapsed: false };
      }
      if (!noteRef.current?.collapsed && s.height > BAR + 10) g.h = Math.round(s.height);
      setNote((n) => (n ? { ...n, ...g } : n));
      queue(g, 600);
    };
    // magnets: once a drag settles, let Rust snap/link this note to its neighbours
    let snapT = 0;
    const moved = () => { geo(); clearTimeout(snapT); snapT = window.setTimeout(() => invoke("snap_note", { id }), 220); };
    const uns = [win.onMoved(moved), win.onResized(geo)];
    window.addEventListener("beforeunload", flush);
    // la fenêtre perd le focus : on écrit tout de suite ce qui attend encore
    window.addEventListener("blur", flush);
    return () => { uns.forEach((u) => u.then((f) => f())); window.removeEventListener("beforeunload", flush); window.removeEventListener("blur", flush); };
  }, []);

  const toggleCollapse = async () => {
    const n = noteRef.current!;
    const c = !n.collapsed;
    noteRef.current = { ...n, collapsed: c };
    patch({ collapsed: c });
    if (n.group) await invoke("shift_below", { id, dy: c ? BAR - n.h : n.h - BAR });
    await win.setSize(new LogicalSize(n.w, c ? BAR : n.h));
  };
  // un clic : la note se détache de son groupe et ne s'aimante plus ; re-clic : aimant réactivé
  const toggleMagnet = () => {
    if (!note) return;
    const off = !note.nomagnet;
    if (off && note.group) invoke("unlink_note", { id });
    patch({ nomagnet: off });
  };
  const togglePin = async () => {
    const v = !noteRef.current!.pinned;
    await win.setAlwaysOnTop(v);
    patch({ pinned: v });
  };
  const close = () => {
    // une note restée vide ne mérite pas d'encombrer le hub : on la supprime en la fermant
    const empty = !!editor && editor.isEmpty && !editor.getHTML().includes("<img");
    flush(); setClosing(true);
    setTimeout(() => (empty ? invoke("delete_note", { id }) : api.setState(id, { open: false })), 170);
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!e.ctrlKey) { if (e.key === "Escape") { setMenu(false); editor?.commands.blur(); } return; }
      const key = e.key.toLowerCase();
      if (key === "k") { e.preventDefault(); api.hub(); }
      else if (key === "n") { e.preventDefault(); api.create(); }
      else if (key === "w") { e.preventDefault(); close(); }
      else if (key === "d" && e.shiftKey) { e.preventDefault(); togglePin(); }
      else if (key === "t" && e.shiftKey) { e.preventDefault(); invoke("reopen_last"); }
      else if (e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); emit("collapse-all", e.key === "ArrowUp"); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [editor]);

  const onBarDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("button") || e.button !== 0) return;
    if (e.detail === 2) toggleCollapse();
    else win.startDragging();
  };

  if (!note) return <div className="note" />;
  const project = projs.find((p) => p.id === note.project);

  return (
    <div className={`note ${note.collapsed ? "collapsed" : ""} ${menu ? "menu-open" : ""} ${note.ghost ? "ghost" : ""} ${note.group ? "grouped" : ""} ${pulse ? "snap-pulse" : ""} ${closing ? "closing" : ""}`}
      data-color={note.color} style={note.group ? ({ "--g": projs.find((p) => p.id === note.project)?.color || groupColor(note.group) } as React.CSSProperties) : undefined}>
      {burst > 0 && <div key={burst} className="done-sweep" aria-hidden />}
      <header className="bar" onMouseDown={onBarDown}>
        <div className="bar-left">
          {note.pinned ? <Pin size={13} className="pin-ind" /> : <span className="dot" style={project ? { background: project.color, opacity: 1 } : undefined} title={project?.name} />}
          {note.group && (
            <span className="linked-wrap">
              <button className="linked" title="Aimantée : bouge avec ses voisines" onClick={() => invoke("unlink_note", { id })}>
                <Magnet size={12} className="ico-on" /><Unlink size={12} className="ico-off" /><span className="linked-txt">Détacher</span>
              </button>
              <button className="linked-all" title="Séparer toutes les notes de ce groupe" onClick={() => invoke("unlink_group", { id })}>Tout séparer</button>
            </span>
          )}
          {isLate(note) && <span className="bar-late" title={`Rappel ${lateBy(note.reminder!)}`}><Bell size={12} /></span>}
          {stats.total > 0 && <Progress {...stats} burst={burst} />}
          <span className="bar-date">{ago(note.updated)}</span>
          {note.collapsed && <span className="bar-title">{note.text.split("\n").find((l) => l.trim()) || "Note"}</span>}
        </div>
        <div className="bar-actions">
          <IconBtn title="Nouvelle note (Ctrl+N)" onClick={() => api.create()}><Plus size={15} /></IconBtn>
          <IconBtn title={note.pinned ? "Ne plus garder au premier plan" : "Toujours au premier plan"} onClick={togglePin} active={note.pinned}>
            {note.pinned ? <PinOff size={14} /> : <Pin size={14} />}
          </IconBtn>
          <IconBtn
            title={note.nomagnet ? "Aimant coupé : cliquer pour le réactiver" : note.group ? "Détacher et couper l'aimant" : "Couper l'aimant de cette note"}
            onClick={toggleMagnet} active={!!note.nomagnet}>
            {note.nomagnet ? <span className="mag-off"><Magnet size={14} /></span> : <Magnet size={14} />}
          </IconBtn>
          <IconBtn title="Replier / déplier" onClick={toggleCollapse}><ChevronsUpDown size={14} /></IconBtn>
          <IconBtn title="Options" onClick={() => setMenu((m) => !m)} active={menu}><MoreHorizontal size={15} /></IconBtn>
          <IconBtn title="Fermer (la note reste dans le hub)" onClick={close} danger><X size={15} /></IconBtn>
        </div>
      </header>

      {menu && <NoteMenu note={note} patch={patch} onClose={() => setMenu(false)} id={id} editor={editor} hasChecked={stats.done > 0} projs={projs} />}

      <div className="body" onMouseDown={(e) => { if (e.target === e.currentTarget) editor?.commands.focus("end"); }}>
        <EditorContent editor={editor} className="editor" />
      </div>

      <footer className="tools">
        <Toolbar editor={editor} />
        <div className="tools-right">
          <AiButton editor={editor} />
          {note.reminder && <ReminderChip at={note.reminder} repeat={note.repeat} set={(t) => patch(t === null ? { reminder: null, repeat: "" } : { reminder: t })} />}
          <IconBtn title="Rechercher (Ctrl+K)" onClick={() => api.hub()}><Search size={14} /></IconBtn>
        </div>
      </footer>
    </div>
  );
}

function IconBtn(p: { title: string; onClick: () => void; children: React.ReactNode; active?: boolean; danger?: boolean }) {
  return (
    <button className={`ib ${p.active ? "on" : ""} ${p.danger ? "danger" : ""}`} title={p.title} onClick={p.onClick} onMouseDown={(e) => e.preventDefault()}>
      {p.children}
    </button>
  );
}

function Toolbar({ editor }: { editor: Editor | null }) {
  const [hl, setHl] = useState(false);
  if (!editor) return null;
  const c = () => editor.chain().focus();
  const items: [string, React.ReactNode, () => void, boolean][] = [
    ["Gras (Ctrl+B)", <Bold size={14} />, () => c().toggleBold().run(), editor.isActive("bold")],
    ["Italique (Ctrl+I)", <Italic size={14} />, () => c().toggleItalic().run(), editor.isActive("italic")],
    ["Barré", <Strikethrough size={14} />, () => c().toggleStrike().run(), editor.isActive("strike")],
    ["Surligner", <Highlighter size={14} />, () => setHl((v) => !v), editor.isActive("highlight") || hl],
    ["Titre (Ctrl+T)", <Heading2 size={14} />, () => c().toggleHeading({ level: 2 }).run(), editor.isActive("heading")],
    ["Liste", <List size={14} />, () => c().toggleBulletList().run(), editor.isActive("bulletList")],
    ["Case à cocher (Ctrl+1)", <ListChecks size={14} />, () => c().toggleTaskList().run(), editor.isActive("taskList")],
  ];
  return (
    <div className="tools-left">
      {items.map(([t, i, f, a]) => <IconBtn key={t} title={t} onClick={f} active={a}>{i}</IconBtn>)}
      {hl && (
        <div className="hl-pop" onMouseDown={(e) => e.preventDefault()}>
          {HL.map((h) => (
            <button key={h.name} title={h.name} className="hl-sw" style={{ background: h.c }}
              onClick={() => { c().setHighlight({ color: h.c }).run(); setHl(false); }} />
          ))}
          <button title="Retirer le surlignage" className="hl-sw none" onClick={() => { c().unsetHighlight().run(); setHl(false); }}><Ban size={13} /></button>
        </div>
      )}
    </div>
  );
}

function Progress({ done, total, burst }: { done: number; total: number; burst: number }) {
  const r = 6, c = 2 * Math.PI * r, all = done === total;
  return (
    <span key={all ? burst : 0} className={`prog ${all ? "all" : ""} ${all && burst ? "pop" : ""}`} title={`${done} sur ${total} terminées`}>
      <svg width="16" height="16" viewBox="0 0 16 16">
        <circle cx="8" cy="8" r={r} className="prog-bg" />
        <circle cx="8" cy="8" r={r} className="prog-fg" strokeDasharray={c} strokeDashoffset={c * (1 - done / total)} />
        {all && <path d="M5.4 8.2l1.8 1.8 3.4-3.6" className="prog-check" />}
      </svg>
      {done}/{total}
    </span>
  );
}

/** Delete checked items; a list whose items are all checked goes away entirely. */
function removeChecked(editor: Editor) {
  const ranges: [number, number][] = [];
  editor.state.doc.descendants((n, pos) => {
    if (n.type.name === "taskList") {
      let all = true;
      n.forEach((c) => { if (!c.attrs.checked) all = false; });
      if (all) { ranges.push([pos, pos + n.nodeSize]); return false; }
    } else if (n.type.name === "taskItem" && n.attrs.checked) {
      ranges.push([pos, pos + n.nodeSize]);
      return false;
    }
    return true;
  });
  const tr = editor.state.tr;
  ranges.sort((a, b) => b[0] - a[0]).forEach(([a, b]) => tr.delete(a, b));
  editor.view.dispatch(tr);
}

function NoteMenu({ note, patch, onClose, id, editor, hasChecked, projs }: { note: Note; patch: (p: Partial<Note>) => void; onClose: () => void; id: string; editor: Editor | null; hasChecked: boolean; projs: Project[] }) {
  const [copied, setCopied] = useState(false);
  const toLocal = (t: number) => { const d = new Date(t); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const setRem = (t: number | null) => { patch(t === null ? { reminder: null, repeat: "" } : { reminder: t }); };
  return (
    <>
      <div className="scrim" onMouseDown={onClose} />
      <div className="menu">
        <div className="menu-label">Couleur</div>
        <div className="swatches">
          {COLORS.map((c) => (
            <button key={c.id} title={c.name} data-color={c.id} className={`sw ${note.color === c.id ? "sel" : ""}`} onClick={() => patch({ color: c.id })} />
          ))}
        </div>
        <div className="menu-label">Projet</div>
        <div className="rem">
          <button className={`pill ${!note.project ? "sel" : "ghost"}`} onClick={() => patch({ project: null })}>Aucun</button>
          {projs.map((p) => (
            <button key={p.id} className={`pill ${note.project === p.id ? "sel" : "ghost"}`} onClick={() => patch({ project: p.id })}>
              <span className="proj-dot" style={{ background: p.color }} /> {p.name}
            </button>
          ))}
          {projs.length === 0 && <span className="muted small">Crée des projets dans le hub (Ctrl+K)</span>}
        </div>
        <div className="menu-label">Rappel</div>
        <div className="rem">
          {snoozeTimes().map((o) => <button key={o.label} className="pill" onClick={() => setRem(o.t)}>{o.label}</button>)}
          {note.reminder && <button className="pill ghost" onClick={() => setRem(null)}>Retirer</button>}
        </div>
        <input type="datetime-local" className="dt" value={note.reminder ? toLocal(note.reminder) : ""}
          onChange={(e) => setRem(e.target.value ? new Date(e.target.value).getTime() : null)} />
        {note.reminder && (
          <div className="rem rem-repeat">
            {REPEATS.map((r) => (
              <button key={r.id} className={`pill ${(note.repeat || "") === r.id ? "sel" : "ghost"}`} onClick={() => patch({ repeat: r.id })}>{r.label}</button>
            ))}
          </div>
        )}
        <div className="menu-label">Toutes les notes</div>
        <div className="rem">
          <button className="pill" onClick={() => { emit("collapse-all", true); onClose(); }}><ChevronsDownUp size={12} /> Tout replier</button>
          <button className="pill" onClick={() => { emit("collapse-all", false); onClose(); }}><Expand size={12} /> Tout déplier</button>
        </div>
        <div className="sep" />
        {note.group && <button className="mi" onClick={() => { invoke("unlink_note", { id }); onClose(); }}><Unlink size={14} /> Détacher des notes aimantées</button>}
        {note.group && <button className="mi" onClick={() => { invoke("unlink_group", { id }); onClose(); }}><Unlink size={14} /> Séparer tout le groupe</button>}
        <button className="mi" onClick={() => patch({ ghost: !note.ghost })}>
          <Ghost size={14} /> Mode fantôme <span className={`switch sm ${note.ghost ? "on" : ""}`}><span /></span>
        </button>
        {hasChecked && editor && <button className="mi" onClick={() => { removeChecked(editor); onClose(); }}><ListX size={14} /> Retirer les éléments cochés</button>}
        <button className="mi" onClick={() => { navigator.clipboard.writeText(editor?.getText({ blockSeparator: "\n" }) ?? note.text); setCopied(true); setTimeout(onClose, 600); }}>
          <Copy size={14} /> {copied ? "Copié ✓" : "Copier le texte"}
        </button>
        <button className="mi" onClick={() => { invoke("duplicate_note", { id }); onClose(); }}><CopyPlus size={14} /> Dupliquer</button>
        <button className="mi" onClick={() => { if (editor) exportNote(editor, note); onClose(); }}><FileDown size={14} /> Enregistrer en texte…</button>
        <div className="sep" />
        <button className="mi" onClick={() => api.setState(id, { archived: true })}><Archive size={14} /> Archiver</button>
        <button className="mi danger" onClick={() => api.setState(id, { trashed: true })}><Trash2 size={14} /> Mettre à la corbeille</button>
      </div>
    </>
  );
}

/** Shrinks an image so notes stay light (max 1400 px, WebP), then inserts it at pos or at the cursor. */
async function insertImages(view: EditorView, files: File[], pos?: number) {
  for (const f of files) {
    const src = await shrink(f).catch(() => null);
    if (!src) continue;
    const node = view.state.schema.nodes.image.create({ src });
    const tr = pos !== undefined ? view.state.tr.insert(pos, node) : view.state.tr.replaceSelectionWith(node);
    view.dispatch(tr.scrollIntoView());
    if (pos !== undefined) pos += node.nodeSize;
  }
}

function shrink(f: File, max = 1400): Promise<string> {
  return new Promise((ok, ko) => {
    const url = URL.createObjectURL(f);
    const img = new window.Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      ok(f.type === "image/gif" && k === 1 ? "" : c.toDataURL("image/webp", 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); ko(new Error("image illisible")); };
    img.src = url;
  }).then((s) => (s as string) || new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.readAsDataURL(f); }));
}

/** Rappel en bas de la note : discret s'il est à venir, rouge et actionnable s'il est passé. */
/** Fichiers glissés dans une note : copiés dans les données de Plume, puis insérés comme un lien cliquable. */
async function attachFiles(view: EditorView, files: File[], pos?: number) {
  for (const f of files) {
    if (f.size > 20 * 1024 * 1024) { alert(`« ${f.name} » est trop gros (20 Mo maximum).`); continue; }
    try {
      const path = await invoke<string>("save_attachment", { name: f.name, data: Array.from(new Uint8Array(await f.arrayBuffer())) });
      const { schema } = view.state;
      const link = schema.marks.link.create({ href: "plume-file:" + encodeURIComponent(path) });
      const node = schema.text(f.name, [link]);
      const at = pos ?? view.state.selection.from;
      view.dispatch(view.state.tr.insert(at, [node, schema.text(" ")]));
    } catch (err) {
      alert(`Impossible d'ajouter « ${f.name} » : ${err}`);
    }
  }
}

function ReminderChip({ at, repeat, set }: { at: number; repeat?: string; set: (t: number | null) => void }) {
  const [, tick] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 30_000); return () => clearInterval(t); }, []);
  const late = at <= Date.now();
  return (
    <span className="rem-wrap">
      <button className={`chip ${late ? "late" : ""}`} title={late ? `Rappel ${lateBy(at)} (${fmtDate(at)}) : reporter ou marquer comme fait` : `Rappel le ${fmtDate(at)}${repeat ? ", puis " + repeatShort(repeat) : ""} : cliquer pour le déplacer ou le retirer`} onClick={() => setOpen((o) => !o)}>
        {repeat ? <Repeat size={12} /> : <Bell size={12} />} {late ? lateShort(at) : shortDate(at)}
      </button>
      {open && (
        <div className="rem-pop" onMouseLeave={() => setOpen(false)}>
          <span className="rem-head">{late ? "Reporter à" : "Déplacer à"}</span>
          {snoozeTimes().map((o) => <button key={o.label} onClick={() => { set(o.t); setOpen(false); }}>{o.label}</button>)}
          <button className="rem-done" onClick={() => { set(null); setOpen(false); }}>{late ? "C'est fait" : repeat ? "Arrêter ce rappel" : "Retirer le rappel"}</button>
        </div>
      )}
    </span>
  );
}

type J = { type?: string; text?: string; attrs?: Record<string, any>; marks?: { type: string; attrs?: Record<string, any> }[]; content?: J[] };
/** Contenu d'une note en Markdown lisible partout (cases à cocher, titres, listes, liens). */
export function toMarkdown(doc: J): string {
  const inline = (ns: J[] = []): string => ns.map((n) => {
    if (n.type === "hardBreak") return "  \n";
    if (n.type === "image") return "[image]";
    let t = n.text ?? "";
    for (const m of n.marks ?? []) {
      if (m.type === "bold") t = `**${t}**`;
      else if (m.type === "italic") t = `*${t}*`;
      else if (m.type === "strike") t = `~~${t}~~`;
      else if (m.type === "code") t = "`" + t + "`";
      else if (m.type === "link") {
        const href = String(m.attrs?.href ?? "");
        if (!href.startsWith("plume-file:")) t = `[${t}](${href})`;
      }
    }
    return t;
  }).join("");
  const block = (n: J, ind: string): string[] => {
    switch (n.type) {
      case "paragraph": return [ind + inline(n.content)];
      case "heading": return ["#".repeat(n.attrs?.level ?? 2) + " " + inline(n.content), ""];
      case "blockquote": return (n.content ?? []).flatMap((c) => block(c, ind)).map((l) => "> " + l);
      case "codeBlock": return ["```", inline(n.content), "```"];
      case "horizontalRule": return ["---"];
      case "image": return [ind + "[image]"];
      case "bulletList": case "orderedList": case "taskList":
        return (n.content ?? []).flatMap((li, i) => {
          const mark = n.type === "orderedList" ? `${i + 1}. ` : n.type === "taskList" ? (li.attrs?.checked ? "- [x] " : "- [ ] ") : "- ";
          const [first, ...rest] = li.content ?? [];
          return [ind + mark + (first ? block(first, "").join(" ") : ""), ...rest.flatMap((c) => block(c, ind + "  "))];
        }).concat(ind ? [] : [""]);
      default: return n.content ? n.content.flatMap((c) => block(c, ind)) : [];
    }
  };
  return (doc.content ?? []).flatMap((c) => block(c, "")).join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

async function exportNote(editor: Editor, note: Note) {
  const title = (note.text.split("\n").find((l) => l.trim()) || "Note").trim().slice(0, 60).replace(/[\\/:*?"<>|#]/g, "").trim() || "Note";
  const path = await saveDialog({ title: "Enregistrer la note", defaultPath: `${title}.md`, filters: [{ name: "Texte Markdown", extensions: ["md"] }, { name: "Texte", extensions: ["txt"] }] });
  if (!path) return;
  try { await invoke("export_note_text", { path, text: toMarkdown(editor.getJSON() as J) }); }
  catch (e) { alert(String(e)); }
}
