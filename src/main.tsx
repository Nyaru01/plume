import PlumoDesk from "./PlumoDesk";
import "@fontsource-variable/inter";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { api, applySettings } from "./api";
import NoteView from "./NoteView";
import Hub from "./Hub";
import UpdateView from "./UpdateView";

const label = getCurrentWindow().label;

// app-like behaviour: no reload / print / browser menu
window.addEventListener("keydown", (e) => {
  if (e.key === "F5" || (e.ctrlKey && ["r", "p", "u"].includes(e.key.toLowerCase()))) e.preventDefault();
});
window.addEventListener("contextmenu", (e) => {
  if (!(e.target as HTMLElement).closest(".ProseMirror, input, textarea")) e.preventDefault();
});

(async () => {
  await applySettings();
  listen("settings-changed", applySettings);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applySettings);
  setTimeout(async () => { if (await api.fx()) document.documentElement.classList.add("fx"); }, 30);
  createRoot(document.getElementById("root")!).render(
    label === "hub" ? <Hub /> : label === "update" ? <UpdateView /> : label === "plumo" ? <PlumoDesk /> : <NoteView id={label.replace(/^note-/, "")} />
  );
})();
