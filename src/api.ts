import { invoke } from "@tauri-apps/api/core";

export type Note = {
  id: string; content: string; text: string; color: string;
  x: number; y: number; w: number; h: number;
  pinned: boolean; collapsed: boolean; ghost: boolean; group: string | null; project: string | null; open: boolean; archived: boolean; trashed: boolean;
  tags: string[]; reminder: number | null; reminded?: boolean; nomagnet?: boolean; repeat?: string; created: number; updated: number;
};
export type Settings = { initialized: boolean; theme: "system" | "light" | "dark"; defaultColor: string; fontSize: number; aiUrl?: string; aiModel?: string; showPlumo?: boolean; magnets?: boolean; tourDone?: boolean; plumoX?: number; plumoY?: number; syncDir?: string; avatar?: string; avatarColor?: string; avatarName?: string; plumoSize?: string };

export const api = {
  notes: () => invoke<Note[]>("get_notes"),
  note: (id: string) => invoke<Note | null>("get_note", { id }),
  update: (id: string, patch: Partial<Note>) => invoke("update_note", { id, patch }),
  create: () => invoke<Note>("new_note"),
  open: (id: string) => invoke("open_note", { id }),
  setState: (id: string, s: { open?: boolean; archived?: boolean; trashed?: boolean }) =>
    invoke("set_note_state", { id, open: s.open ?? null, archived: s.archived ?? null, trashed: s.trashed ?? null }),
  remove: (id: string) => invoke("delete_note", { id }),
  emptyTrash: () => invoke("empty_trash"),
  hub: () => invoke("show_hub_cmd"),
  showAll: () => invoke("show_all_cmd"),
  hideAll: () => invoke("hide_all_cmd"),
  settings: () => invoke<Settings>("get_settings"),
  setSettings: (patch: Partial<Settings>) => invoke("set_settings", { patch }),
  autostart: () => invoke<boolean>("get_autostart"),
  setAutostart: (on: boolean) => invoke("set_autostart", { on }),
  fx: () => invoke<boolean>("fx_enabled"),
  dataDir: () => invoke<string>("data_dir"),
};

export const COLORS = [
  { id: "paper", name: "Papier" }, { id: "mist", name: "Brume" }, { id: "sage", name: "Sauge" },
  { id: "ocean", name: "Océan" }, { id: "lavender", name: "Lavande" }, { id: "blush", name: "Poudre" },
  { id: "clay", name: "Argile" }, { id: "ink", name: "Encre" },
];

export const tagsOf = (t: string) =>
  [...new Set([...t.matchAll(/(?:^|\s)#([\p{L}\d_-]{2,})/gu)].map((m) => m[1].toLowerCase()))];

export const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

const rtf = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });
export function ago(t: number) {
  const s = (t - Date.now()) / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [u, sec] of units) if (Math.abs(s) >= sec) return rtf.format(Math.round(s / sec), u);
  return "à l'instant";
}
export const fmtDate = (t: number) =>
  new Date(t).toLocaleString("fr-FR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export async function applySettings() {
  const s = await api.settings();
  const dark = s.theme === "dark" || (s.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.style.setProperty("--fs", `${s.fontSize}px`);
  return s;
}

export type UpdateInfo = { version: string; current: string; notes: string };
export const updates = {
  check: () => invoke<UpdateInfo | null>("check_update"),
  pending: () => invoke<UpdateInfo | null>("pending_update"),
  install: () => invoke("install_update"),
};

export type Project = { id: string; name: string; color: string };
export const projects = {
  list: () => invoke<Project[]>("get_projects"),
  save: (project: Project) => invoke<Project>("save_project", { project }),
  remove: (id: string) => invoke("delete_project", { id }),
  focus: (id: string | null) => invoke("focus_project", { id }),
};
export const PROJECT_COLORS = ["#7c6cf6", "#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#ec4899", "#14b8a6", "#8b5cf6"];

/** Stable hue for a magnet group, so linked notes share a colour. */
export const groupColor = (g: string) => {
  let h = 0;
  for (const ch of g) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 70% 58%)`;
};

export type AiStatus = { ok: boolean; models: string[]; model: string; error: string | null; ramGb: number; recModel: string; recLabel: string; recSizeGb: number; installed: boolean; modelsDir: string; sizes: [string, number][]; loaded: string[]; catalog: [string, string, number][]; stopped: boolean };
export const ai = {
  status: () => invoke<AiStatus>("ai_status"),
  warmup: () => invoke<void>("ai_warmup").catch(() => {}),
  pull: (model: string) => invoke<void>("ai_pull", { model }),
  install: () => invoke<void>("ai_install"),
  remove: (model: string) => invoke<void>("ai_delete", { model }),
  stop: () => invoke<void>("ai_stop"),
  setModelsDir: (dir: string) => invoke<void>("ai_set_models_dir", { dir }),
  run: (req: string, guide: string, task: string, text: string) => invoke<string>("ai_run", { req, guide, task, text }),
};

export type BackupInfo = { name: string; date: number; notes: number; size: number };
export const backups = {
  list: () => invoke<BackupInfo[]>("list_backups"),
  exportTo: (path: string) => invoke<number>("export_notes", { path }),
  importFrom: (path: string) => invoke<[number, number]>("import_notes", { path }),
  restore: (name: string) => invoke<number>("restore_backup", { name }),
  now: () => invoke<string>("backup_now"),
};
export const setPlumo = (on: boolean) => invoke("set_plumo", { on });

export type SyncInfo = { dir: string; onedrive: string | null; last: number; error: string | null; cloud: "" | "ok" | "signed_out" | "stopped" };
export const sync = {
  info: () => invoke<SyncInfo>("sync_info"),
  setDir: (dir: string) => invoke<SyncInfo>("set_sync_dir", { dir }),
  openOneDrive: () => invoke<void>("open_onedrive"),
};

/** Rappel dont la date est passée. */
export const isLate = (n: { reminder: number | null }) => !!n.reminder && n.reminder <= Date.now();

/** « il y a 2 h », « depuis hier »… pour un rappel en retard. */
export const lateBy = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 60) return `en retard de ${Math.max(1, m)} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `en retard de ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "en retard depuis hier" : `en retard de ${d} jours`;
};

/** Reporter un rappel : dans 1 h, ce soir 18 h, demain 9 h. */
export const REPEATS: { id: string; label: string; short: string }[] = [
  { id: "", label: "Une fois", short: "" },
  { id: "day", label: "Chaque jour", short: "chaque jour" },
  { id: "weekdays", label: "En semaine", short: "en semaine" },
  { id: "week", label: "Chaque semaine", short: "chaque semaine" },
  { id: "month", label: "Chaque mois", short: "chaque mois" },
];
export const repeatShort = (r?: string) => REPEATS.find((x) => x.id === (r || ""))?.short || "";

export const snoozeTimes = () => {
  const now = new Date();
  const tonight = new Date(now); tonight.setHours(18, 0, 0, 0);
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1); tomorrow.setHours(9, 0, 0, 0);
  const opts: { label: string; t: number }[] = [{ label: "Dans 1 h", t: Date.now() + 3600_000 }];
  if (tonight.getTime() - Date.now() > 3600_000) opts.push({ label: "Ce soir 18 h", t: tonight.getTime() });
  opts.push({ label: "Demain 9 h", t: tomorrow.getTime() });
  // lundi prochain (ou dans une semaine si on est lundi) : pratique en fin de semaine
  const monday = new Date(now); monday.setDate(now.getDate() + (((8 - now.getDay()) % 7) || 7)); monday.setHours(9, 0, 0, 0);
  if (monday.getTime() - tomorrow.getTime() > 3600_000) opts.push({ label: now.getDay() === 1 ? "Lundi prochain 9 h" : "Lundi 9 h", t: monday.getTime() });
  return opts;
};

export type OpenTask = { noteId: string; note: string; text: string; late: boolean };
/** Les cases non cochées de toutes les notes actives, celles des notes en retard d'abord. */
/** Cases cochées / non cochées d'une note, sans compter les cases vides (sans texte). */
const countCache = new Map<string, { open: number; done: number }>();
export function taskCounts(content: string): { open: number; done: number } {
  if (!content.includes("data-checked")) return { open: 0, done: 0 };
  // le hub recompte à chaque rendu : on ne relit le HTML que si la note a changé
  const hit = countCache.get(content);
  if (hit) return hit;
  if (countCache.size > 400) countCache.clear();
  const r = { open: 0, done: 0 };
  countCache.set(content, r);
  new DOMParser().parseFromString(content, "text/html").querySelectorAll("li[data-checked]").forEach((li) => {
    const c = li.cloneNode(true) as HTMLElement;
    c.querySelectorAll("ul, ol").forEach((x) => x.remove());
    if (!c.textContent?.trim()) return;
    if (li.getAttribute("data-checked") === "true") r.done++; else r.open++;
  });
  return r;
}

export function openTasks(notes: Note[]): OpenTask[] {
  const out: OpenTask[] = [];
  const dp = new DOMParser();
  for (const n of notes) {
    if (n.archived || n.trashed || !n.content.includes('data-checked="false"')) continue;
    const doc = dp.parseFromString(n.content, "text/html");
    const title = n.text.split("\n").find((l) => l.trim())?.trim() || "Note";
    doc.querySelectorAll('li[data-checked="false"]').forEach((li) => {
      const clone = li.cloneNode(true) as HTMLElement;
      clone.querySelectorAll("ul, ol").forEach((x) => x.remove());
      const text = clone.textContent?.trim();
      if (text) out.push({ noteId: n.id, note: title, text, late: isLate(n) });
    });
  }
  return out.sort((a, b) => Number(b.late) - Number(a.late));
}

/** Version courte pour les petites puces : « 2 h », « 15 min », « 3 j ». */
export const lateShort = (t: number) => {
  const m = Math.max(1, Math.round((Date.now() - t) / 60000));
  return m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} j`;
};

/** Date courte : « 18:03 », « demain 9:00 », « 12 déc. 9:00 ». */
export const shortDate = (t: number) => {
  const d = new Date(t), now = new Date();
  const hm = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(now)) / 86400000);
  if (diff === 0) return hm;
  if (diff === 1) return `demain ${hm}`;
  return `${d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" })} ${hm}`;
};

/** Mots de la recherche, sans accents ni majuscules : une note doit tous les contenir, dans n'importe quel ordre. */
export const searchWords = (q: string) => norm(q.trim()).split(/\s+/).filter(Boolean);

/** Extrait du texte autour du premier mot trouvé, découpé en morceaux surlignés ou non. */
export function snippet(text: string, words: string[], size = 110): { t: string; hit: boolean }[] {
  if (!words.length) return [];
  // texte sans accents + correspondance vers les positions d'origine (« é » → « e » ne change rien, mais restons sûrs)
  let low = ""; const map: number[] = [];
  for (let i = 0; i < text.length; i++) { const c = norm(text[i]); for (let k = 0; k < c.length; k++) { low += c[k]; map.push(i); } }
  const hits: [number, number][] = [];
  for (const w of words) {
    let at = low.indexOf(w);
    while (at >= 0) { hits.push([map[at], map[at + w.length - 1] + 1]); at = low.indexOf(w, at + w.length); }
  }
  if (!hits.length) return [];
  hits.sort((a, b) => a[0] - b[0]);
  const first = hits[0][0];
  let from = Math.max(0, first - 35);
  const sp = text.lastIndexOf(" ", from); if (from > 0 && sp > first - 50) from = sp + 1;
  const to = Math.min(text.length, from + size);
  const out: { t: string; hit: boolean }[] = [];
  let cur = from;
  for (const [a, b] of hits) {
    if (b <= cur || a >= to) continue;
    if (a > cur) out.push({ t: text.slice(cur, a), hit: false });
    out.push({ t: text.slice(Math.max(a, cur), Math.min(b, to)), hit: true });
    cur = Math.min(b, to);
  }
  if (cur < to) out.push({ t: text.slice(cur, to), hit: false });
  if (from > 0) out.unshift({ t: "… ", hit: false });
  if (to < text.length) out.push({ t: " …", hit: false });
  return out.map((p) => ({ ...p, t: p.t.replace(/\s*\n+\s*/g, " · ") }));
}
