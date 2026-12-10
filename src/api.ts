import { invoke } from "@tauri-apps/api/core";

export type Note = {
  id: string; content: string; text: string; color: string;
  x: number; y: number; w: number; h: number;
  pinned: boolean; collapsed: boolean; ghost: boolean; group: string | null; open: boolean; archived: boolean; trashed: boolean;
  tags: string[]; reminder: number | null; created: number; updated: number;
};
export type Settings = { initialized: boolean; theme: "system" | "light" | "dark"; defaultColor: string; fontSize: number };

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
