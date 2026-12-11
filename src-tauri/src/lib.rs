mod sync;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_updater::{Update, UpdaterExt};

static FX: AtomicBool = AtomicBool::new(false);

// ---------------- updates ----------------
#[derive(Default)]
struct PendingUpdate(Mutex<Option<Update>>);

#[derive(Serialize, Clone)]
struct UpdateInfo {
    version: String,
    current: String,
    notes: String,
}

fn info_of(u: &Update) -> UpdateInfo {
    UpdateInfo { version: u.version.clone(), current: u.current_version.clone(), notes: u.body.clone().unwrap_or_default() }
}

fn show_update_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("update") {
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    if let Ok(w) = WebviewWindowBuilder::new(app, "update", WebviewUrl::App("index.html".into()))
        .title("Mise à jour de Plume")
        .decorations(false)
        .transparent(true)
        .shadow(true)
        .resizable(false)
        .always_on_top(true)
        .inner_size(460.0, 480.0)
        .center()
        .visible(false)
        .data_directory(webview_dir(app))
        .build()
    {
        apply_fx(&w);
    }
}

async fn check_updates(app: &AppHandle) -> Result<Option<UpdateInfo>, String> {
    let up = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    let Some(up) = up else { return Ok(None) };
    let info = info_of(&up);
    *app.state::<PendingUpdate>().0.lock().unwrap() = Some(up);
    let h = app.clone();
    let _ = app.run_on_main_thread(move || show_update_window(&h));
    Ok(Some(info))
}

#[tauri::command]
async fn check_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    check_updates(&app).await
}

#[tauri::command]
fn pending_update(st: tauri::State<PendingUpdate>) -> Option<UpdateInfo> {
    st.0.lock().unwrap().as_ref().map(info_of)
}

#[tauri::command]
async fn install_update(app: AppHandle) -> Result<(), String> {
    let up = app.state::<PendingUpdate>().0.lock().unwrap().take().ok_or("aucune mise à jour")?;
    let mut done: usize = 0;
    let h = app.clone();
    up.download_and_install(
        move |chunk, total| {
            done += chunk;
            let _ = h.emit_to("update", "update-progress", (done, total));
        },
        || {},
    )
    .await
    .map_err(|e| e.to_string())?;
    app.restart();
}

/// Bring notes over from the "Sticky Pro" era (before the rename).
fn import_legacy(dir: &PathBuf) {
    if dir.join("notes.json").exists() {
        return;
    }
    let mut c: Vec<PathBuf> = vec![];
    if let Some(p) = std::env::current_exe().ok().and_then(|e| e.parent().and_then(|p| p.parent()).map(|p| p.to_path_buf())) {
        c.push(p.join("Sticky Pro").join("data").join("notes.json"));
    }
    if let Ok(l) = std::env::var("LOCALAPPDATA") {
        c.push(PathBuf::from(&l).join("Sticky Pro").join("data").join("notes.json"));
    }
    if let Ok(a) = std::env::var("APPDATA") {
        c.push(PathBuf::from(a).join("com.stickypro.desktop").join("notes.json"));
    }
    if let Some(src) = c.into_iter().find(|p| p.exists()) {
        let _ = fs::copy(src, dir.join("notes.json"));
    }
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Note {
    pub id: String,
    pub content: String,
    pub text: String,
    pub color: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub pinned: bool,
    pub collapsed: bool,
    pub ghost: bool,
    pub group: Option<String>,
    pub project: Option<String>,
    pub open: bool,
    pub archived: bool,
    pub trashed: bool,
    pub tags: Vec<String>,
    pub reminder: Option<i64>,
    /// Le rappel est passé et la notification a été envoyée : la note est « en retard ».
    pub reminded: bool,
    /// Aimant coupé pour cette note : elle ne s'accroche plus et rien ne s'accroche à elle.
    pub nomagnet: bool,
    /// Rappel qui revient : "" (une fois), "day", "weekdays", "week", "month".
    pub repeat: String,
    pub created: i64,
    pub updated: i64,
}

impl Default for Note {
    fn default() -> Self {
        let t = now();
        Note {
            id: uuid::Uuid::new_v4().simple().to_string()[..12].to_string(),
            content: String::new(),
            text: String::new(),
            color: "paper".into(),
            x: 220.0,
            y: 180.0,
            w: 300.0,
            h: 320.0,
            pinned: false,
            collapsed: false,
            ghost: false,
            group: None,
            project: None,
            open: true,
            archived: false,
            trashed: false,
            tags: vec![],
            reminder: None,
            reminded: false,
            nomagnet: false,
            repeat: String::new(),
            created: t,
            updated: t,
        }
    }
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub initialized: bool,
    pub theme: String,
    pub default_color: String,
    pub font_size: u32,
    pub ai_url: String,
    pub ai_model: String,
    pub show_plumo: bool,
    pub magnets: bool,
    pub tour_done: bool,
    pub plumo_x: f64,
    pub plumo_y: f64,
    pub sync_dir: String,
    pub avatar: String,
    pub avatar_color: String,
    pub avatar_name: String,
    /// Taille du compagnon : "s", "m" ou "l".
    pub plumo_size: String,
    /// Dossier où l'IA range ses modèles ("" = dossier par défaut d'Ollama).
    pub ai_models_dir: String,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { initialized: false, theme: "system".into(), default_color: "paper".into(), font_size: 15, ai_url: String::new(), ai_model: String::new(), show_plumo: true, magnets: true, tour_done: false, plumo_x: -1.0, plumo_y: -1.0, sync_dir: String::new(), avatar: "plumo".into(), avatar_color: "violet".into(), avatar_name: String::new(), plumo_size: "m".into(), ai_models_dir: String::new() }
    }
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub color: String,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Db {
    notes: Vec<Note>,
    projects: Vec<Project>,
    settings: Settings,
    deleted: Vec<sync::Tomb>,
}

pub struct Store {
    dir: PathBuf,
    db: Mutex<Db>,
    last_closed: Mutex<Option<String>>,
    dirty: AtomicBool,
}

impl Store {
    fn load(dir: PathBuf) -> Self {
        let p = dir.join("notes.json");
        let db = match fs::read_to_string(&p) {
            Ok(s) => serde_json::from_str(&s).unwrap_or_else(|_| {
                // never lose data: keep the unreadable file aside
                let _ = fs::rename(&p, dir.join(format!("notes.corrupt-{}.json", now())));
                Db::default()
            }),
            Err(_) => Db::default(),
        };
        let mut db = db;
        for n in db.notes.iter_mut() {
            n.color = migrate_color(&n.color);
        }
        db.settings.default_color = migrate_color(&db.settings.default_color);
        Store { dir, db: Mutex::new(db), last_closed: Mutex::new(None), dirty: AtomicBool::new(false) }
    }
    fn persist(&self, db: &Db) {
        self.dirty.store(true, Ordering::SeqCst);
        let tmp = self.dir.join("notes.json.tmp");
        if let Ok(s) = serde_json::to_string_pretty(db) {
            if fs::write(&tmp, s).is_ok() {
                let _ = fs::rename(&tmp, self.dir.join("notes.json"));
            }
        }
    }
}

/// v1.0 palette -> v1.1 palette
fn migrate_color(c: &str) -> String {
    match c {
        "lemon" | "sand" => "paper",
        "peach" => "clay",
        "rose" => "blush",
        "lilac" => "lavender",
        "sky" => "ocean",
        "mint" => "sage",
        "graphite" => "ink",
        o => o,
    }
    .to_string()
}

/// Data lives next to the exe (portable, keeps everything on the install drive);
/// falls back to %APPDATA% when the install folder is read-only.
fn resolve_dir(app: &AppHandle) -> PathBuf {
    if let Some(d) = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join("data"))) {
        if fs::create_dir_all(&d).is_ok() && fs::write(d.join(".probe"), b"").is_ok() {
            return d;
        }
    }
    let d = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("data"));
    let _ = fs::create_dir_all(&d);
    d
}

/// One backup per day, 10 kept.
fn backup(dir: &PathBuf) {
    let src = dir.join("notes.json");
    if !src.exists() {
        return;
    }
    let bdir = dir.join("backups");
    let _ = fs::create_dir_all(&bdir);
    let day = now() / 86_400_000;
    let dst = bdir.join(format!("notes-{day}.json"));
    if !dst.exists() {
        let _ = fs::copy(&src, &dst);
    }
    if let Ok(rd) = fs::read_dir(&bdir) {
        let mut files: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
        files.sort();
        while files.len() > 10 {
            let _ = fs::remove_file(files.remove(0));
        }
    }
}

fn apply_fx(win: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    {
        let ok = window_vibrancy::apply_mica(win, None).is_ok();
        FX.store(ok, Ordering::Relaxed);
    }
}

fn on_screen(app: &AppHandle, x: f64, y: f64) -> bool {
    app.available_monitors()
        .map(|ms| {
            ms.iter().any(|m| {
                let s = m.scale_factor();
                let (p, z) = (m.position(), m.size());
                let (mx, my) = (p.x as f64 / s, p.y as f64 / s);
                let (mw, mh) = (z.width as f64 / s, z.height as f64 / s);
                x + 60.0 >= mx && x < mx + mw - 60.0 && y >= my - 10.0 && y < my + mh - 50.0
            })
        })
        .unwrap_or(true)
}

fn webview_dir(app: &AppHandle) -> PathBuf {
    app.state::<Store>().dir.join("webview")
}

fn open_note_window(app: &AppHandle, n: &Note) {
    let label = format!("note-{}", n.id);
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        return;
    }
    let (mut x, mut y) = (n.x, n.y);
    if !on_screen(app, x, y) {
        x = 180.0;
        y = 160.0;
    }
    let h = if n.collapsed { 46.0 } else { n.h };
    app.state::<MotionState>().0.lock().unwrap().opened.insert(label.clone(), std::time::Instant::now());
    match WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title("Plume")
        .decorations(false)
        .transparent(true)
        .shadow(true)
        .skip_taskbar(true)
        .inner_size(n.w, h)
        .min_inner_size(200.0, 46.0)
        .position(x, y)
        .always_on_top(n.pinned)
        .disable_drag_drop_handler()
        .visible(false)
        .data_directory(webview_dir(app))
        .build()
    {
        Ok(w) => apply_fx(&w),
        Err(e) => eprintln!("window error: {e}"),
    }
}

fn show_hub(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("hub") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        let _ = app.emit_to("hub", "hub-focus", ());
        return;
    }
    if let Ok(w) = WebviewWindowBuilder::new(app, "hub", WebviewUrl::App("index.html".into()))
        .title("Plume")
        .decorations(false)
        .transparent(true)
        .shadow(true)
        .inner_size(1060.0, 760.0)
        .min_inner_size(600.0, 440.0)
        .disable_drag_drop_handler()
        .center()
        .visible(false)
        .data_directory(webview_dir(app))
        .build()
    {
        apply_fx(&w);
    }
}

fn create_note(app: &AppHandle) -> Note {
    let st = app.state::<Store>();
    let mut n = Note::default();
    if let Ok(p) = app.cursor_position() {
        let s = app.primary_monitor().ok().flatten().map(|m| m.scale_factor()).unwrap_or(1.0);
        n.x = p.x / s - 60.0;
        n.y = p.y / s - 20.0;
    }
    {
        let mut db = st.db.lock().unwrap();
        n.color = db.settings.default_color.clone();
        db.notes.push(n.clone());
        st.persist(&db);
    }
    open_note_window(app, &n);
    let _ = app.emit("notes-changed", ());
    n
}

fn show_all(app: &AppHandle) {
    let list: Vec<Note> = {
        let st = app.state::<Store>();
        let db = st.db.lock().unwrap();
        db.notes.iter().filter(|n| n.open && !n.archived && !n.trashed).cloned().collect()
    };
    for n in &list {
        open_note_window(app, n);
    }
}

fn hide_all(app: &AppHandle) {
    for (label, w) in app.webview_windows() {
        if label.starts_with("note-") {
            let _ = w.hide();
        }
    }
}

type S<'a> = tauri::State<'a, Store>;

#[tauri::command]
fn get_notes(st: S) -> Vec<Note> {
    st.db.lock().unwrap().notes.clone()
}

#[tauri::command]
fn get_note(st: S, id: String) -> Option<Note> {
    st.db.lock().unwrap().notes.iter().find(|n| n.id == id).cloned()
}

/// Partial update: only the given fields are merged, so concurrent writers don't clobber each other.
#[tauri::command]
fn update_note(app: AppHandle, st: S, id: String, patch: Value) -> Result<(), String> {
    {
        let mut db = st.db.lock().unwrap();
        let i = db.notes.iter().position(|n| n.id == id).ok_or("note introuvable")?;
        let mut v = serde_json::to_value(&db.notes[i]).map_err(|e| e.to_string())?;
        if let (Some(o), Some(p)) = (v.as_object_mut(), patch.as_object()) {
            for (k, val) in p {
                o.insert(k.clone(), val.clone());
            }
        }
        let mut n: Note = serde_json::from_value(v).map_err(|e| e.to_string())?;
        if patch.get("reminder").is_some() && patch.get("reminded").is_none() {
            n.reminded = false;
        }
        if ["content", "color", "tags", "reminder", "project", "repeat"].iter().any(|k| patch.get(*k).is_some()) {
            n.updated = now();
        }
        db.notes[i] = n;
        st.persist(&db);
    }
    let _ = app.emit_to("hub", "notes-changed", ());
    let _ = app.emit_to("plumo", "notes-changed", ());
    // changé ailleurs (compagnon, hub) : la fenêtre de la note se met à jour (rappel, couleur…)
    if ["reminder", "reminded", "repeat", "color", "project"].iter().any(|k| patch.get(*k).is_some()) {
        let _ = app.emit_to(format!("note-{id}").as_str(), "note-external", ());
    }
    Ok(())
}

#[tauri::command]
async fn new_note(app: AppHandle) -> Note {
    create_note(&app)
}

#[tauri::command]
async fn open_note(app: AppHandle, id: String) {
    let n = {
        let st = app.state::<Store>();
        let mut db = st.db.lock().unwrap();
        let Some(n) = db.notes.iter_mut().find(|n| n.id == id) else { return };
        n.open = true;
        n.archived = false;
        n.trashed = false;
        let c = n.clone();
        st.persist(&db);
        c
    };
    open_note_window(&app, &n);
    let _ = app.emit("notes-changed", ());
}

#[tauri::command]
async fn set_note_state(app: AppHandle, id: String, open: Option<bool>, archived: Option<bool>, trashed: Option<bool>) {
    let n = {
        let st = app.state::<Store>();
        let mut db = st.db.lock().unwrap();
        let Some(n) = db.notes.iter_mut().find(|n| n.id == id) else { return };
        if let Some(v) = open { n.open = v; }
        if open == Some(false) || archived == Some(true) || trashed == Some(true) {
            *st.last_closed.lock().unwrap() = Some(n.id.clone());
        }
        if let Some(v) = archived { n.archived = v; }
        if let Some(v) = trashed { n.trashed = v; }
        if archived.is_some() || trashed.is_some() { n.updated = now(); }
        if n.archived || n.trashed { n.open = false; }
        let c = n.clone();
        st.persist(&db);
        c
    };
    if n.open {
        open_note_window(&app, &n);
    } else if let Some(w) = app.get_webview_window(&format!("note-{id}")) {
        let _ = w.close();
    }
    let _ = app.emit("notes-changed", ());
}

#[tauri::command]
async fn delete_note(app: AppHandle, id: String) {
    {
        let st = app.state::<Store>();
        let mut db = st.db.lock().unwrap();
        sync::tomb(&mut db, &id);
        db.notes.retain(|n| n.id != id);
        st.persist(&db);
    }
    if let Some(w) = app.get_webview_window(&format!("note-{id}")) {
        let _ = w.close();
    }
    let _ = app.emit("notes-changed", ());
}

#[tauri::command]
fn empty_trash(app: AppHandle, st: S) {
    let mut db = st.db.lock().unwrap();
    let dead: Vec<String> = db.notes.iter().filter(|n| n.trashed).map(|n| n.id.clone()).collect();
    for id in dead { sync::tomb(&mut db, &id); }
    db.notes.retain(|n| !n.trashed);
    st.persist(&db);
    let _ = app.emit("notes-changed", ());
}

#[tauri::command]
async fn show_hub_cmd(app: AppHandle) {
    show_hub(&app);
}

#[tauri::command]
async fn show_all_cmd(app: AppHandle) {
    show_all(&app);
}

#[tauri::command]
fn hide_all_cmd(app: AppHandle) {
    hide_all(&app);
}

#[tauri::command]
async fn reopen_last(app: AppHandle) {
    let id = app.state::<Store>().last_closed.lock().unwrap().take();
    if let Some(id) = id {
        open_note(app, id).await;
    }
}

#[tauri::command]
async fn duplicate_note(app: AppHandle, id: String) {
    let n = {
        let st = app.state::<Store>();
        let mut db = st.db.lock().unwrap();
        let Some(src) = db.notes.iter().find(|n| n.id == id).cloned() else { return };
        let fresh = Note::default();
        let n = Note { id: fresh.id, created: fresh.created, updated: fresh.updated, x: src.x + 28.0, y: src.y + 28.0, reminder: None, group: None, project: src.project.clone(), open: true, archived: false, trashed: false, ..src };
        db.notes.push(n.clone());
        st.persist(&db);
        n
    };
    open_note_window(&app, &n);
    let _ = app.emit("notes-changed", ());
}

/// Lay open notes out in tidy columns on the primary screen, keeping their sizes.
/// Range les notes ouvertes : chacune reste sur l'écran où elle est, en colonnes par projet
/// (une colonne par projet, les notes sans projet à la fin), les plus récentes en haut.
fn arrange(app: &AppHandle) {
    struct Screen { x: f64, y: f64, w: f64, h: f64, s: f64 }
    let mut screens: Vec<Screen> = app
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let s = m.scale_factor();
            Screen { x: m.position().x as f64 / s, y: m.position().y as f64 / s, w: m.size().width as f64 / s, h: m.size().height as f64 / s, s }
        })
        .collect();
    if screens.is_empty() {
        let Some(m) = app.primary_monitor().ok().flatten() else { return };
        let s = m.scale_factor();
        screens.push(Screen { x: m.position().x as f64 / s, y: m.position().y as f64 / s, w: m.size().width as f64 / s, h: m.size().height as f64 / s, s });
    }
    let screen_of = |x: f64, y: f64| screens.iter().position(|m| x >= m.x && x < m.x + m.w && y >= m.y && y < m.y + m.h).unwrap_or(0);
    let mut moves: Vec<(String, i32, i32)> = vec![];
    {
        let st = app.state::<Store>();
        let mut db = st.db.lock().unwrap();
        let order: Vec<String> = db.projects.iter().map(|p| p.id.clone()).collect();
        let rank = |p: &Option<String>| p.as_ref().and_then(|id| order.iter().position(|o| o == id)).unwrap_or(usize::MAX);
        let mut list: Vec<&mut Note> = db.notes.iter_mut().filter(|n| n.open && !n.archived && !n.trashed).collect();
        list.sort_by_key(|n| (screen_of(n.x + n.w / 2.0, n.y + 20.0), rank(&n.project), -n.updated));
        let gap = 16.0;
        let mut cur: Option<(usize, usize)> = None; // (écran, projet) de la colonne en cours
        let (mut x, mut y, mut colw) = (0.0, 0.0, 0.0f64);
        for n in list {
            let si = screen_of(n.x + n.w / 2.0, n.y + 20.0);
            let m = &screens[si];
            let (top, bottom) = (m.y + 24.0, m.y + m.h - 60.0); // au-dessus de la barre des tâches
            let h = if n.collapsed { 46.0 } else { n.h };
            let key = (si, rank(&n.project));
            match cur {
                Some((cs, _)) if cs != si => { x = m.x + 24.0; y = top; colw = 0.0; }
                None => { x = m.x + 24.0; y = top; colw = 0.0; }
                Some(k) if k != key => { x += colw + gap * 2.0; y = top; colw = 0.0; } // nouveau projet : nouvelle colonne
                _ => {}
            }
            cur = Some(key);
            if y + h > bottom && y > top {
                x += colw + gap;
                y = top;
                colw = 0.0;
            }
            n.x = x;
            n.y = y;
            n.group = None; // un nouveau rangement casse les aimants
            moves.push((format!("note-{}", n.id), (x * m.s).round() as i32, (y * m.s).round() as i32));
            y += h + gap;
            colw = colw.max(n.w);
        }
        st.persist(&db);
    }
    for (l, x, y) in moves {
        place(app, &l, x, y);
        if let Some(w) = app.get_webview_window(&l) {
            let _ = w.show();
        }
    }
    let _ = app.emit("note-external", ());
}

// ---------------- magnets ----------------
#[derive(Default)]
struct Motion {
    last: HashMap<String, (i32, i32)>,
    expected: HashMap<String, (i32, i32)>,
    user_moved: HashSet<String>,
    /// fenêtres qui viennent de s'ouvrir : leurs premiers Moved ne sont pas des glissers
    opened: HashMap<String, std::time::Instant>,
}
#[derive(Default)]
struct MotionState(Mutex<Motion>);

/// Programmatic move: remembered so the resulting Moved event isn't mistaken for a user drag.
fn place(app: &AppHandle, label: &str, x: i32, y: i32) {
    if let Some(w) = app.get_webview_window(label) {
        {
            let st = app.state::<MotionState>();
            let mut m = st.0.lock().unwrap();
            m.expected.insert(label.into(), (x, y));
            m.last.insert(label.into(), (x, y));
        }
        let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
    }
}

fn group_members(app: &AppHandle, id: &str) -> Vec<String> {
    let st = app.state::<Store>();
    let db = st.db.lock().unwrap();
    let Some(g) = db.notes.iter().find(|n| n.id == id).and_then(|n| n.group.clone()) else { return vec![] };
    db.notes
        .iter()
        .filter(|n| n.id != id && n.group.as_deref() == Some(g.as_str()) && n.open && !n.archived && !n.trashed)
        .map(|n| format!("note-{}", n.id))
        .collect()
}

/// A note moved: if the user dragged it, drag its magnet group along by the same delta.
fn on_moved(app: &AppHandle, label: &str, x: i32, y: i32) {
    let Some(id) = label.strip_prefix("note-") else { return };
    let delta = {
        let st = app.state::<MotionState>();
        let mut m = st.0.lock().unwrap();
        let fresh = m.opened.get(label).is_some_and(|t| t.elapsed() < std::time::Duration::from_millis(1500));
        if fresh || m.expected.get(label) == Some(&(x, y)) {
            m.expected.remove(label);
            m.last.insert(label.into(), (x, y));
            return;
        }
        // Réduite par Windows (-32000) ou restaurée depuis là : ce n'est pas un glisser.
        if x <= -30000 || y <= -30000 {
            return;
        }
        if m.last.get(label).is_some_and(|p| p.0 <= -30000 || p.1 <= -30000) {
            m.last.insert(label.into(), (x, y));
            return;
        }
        let prev = m.last.insert(label.into(), (x, y));
        // L'ouverture d'une note (création/affichage de la fenêtre) émet aussi un Moved :
        // ce n'est pas un glisser de l'utilisateur, donc ni aimantation ni groupe entraîné.
        let d = match prev {
            Some((px, py)) => (x - px, y - py),
            // premier mouvement connu (hors ouverture) : c'est un glisser, mais on ignore le décalage
            None => {
                m.user_moved.insert(label.into());
                return;
            }
        };
        if d == (0, 0) {
            return;
        }
        m.user_moved.insert(label.into());
        d
    };
    for l in group_members(app, id) {
        let known = app.state::<MotionState>().0.lock().unwrap().last.get(&l).copied();
        let cur = match known.or_else(|| app.get_webview_window(&l).and_then(|w| w.outer_position().ok()).map(|p| (p.x, p.y))) {
            Some(c) => c,
            None => continue,
        };
        place(app, &l, cur.0 + delta.0, cur.1 + delta.1);
    }
}


/// Une note du groupe change de hauteur (repliée / dépliée) : les notes aimantées
/// placées en dessous d'elle (même colonne) montent ou descendent d'autant.
#[tauri::command]
fn shift_below(app: AppHandle, id: String, dy: f64) {
    let label = format!("note-{id}");
    let Some(w) = app.get_webview_window(&label) else { return };
    let sf = w.scale_factor().unwrap_or(1.0);
    let pos = |l: &str| {
        let known = app.state::<MotionState>().0.lock().unwrap().last.get(l).copied();
        known.or_else(|| app.get_webview_window(l).and_then(|w| w.outer_position().ok()).map(|p| (p.x, p.y)))
    };
    let (Some(me), Ok(sz)) = (pos(&label), w.outer_size()) else { return };
    let (bottom, left, right) = (me.1 + sz.height as i32, me.0, me.0 + sz.width as i32);
    let d = (dy * sf).round() as i32;
    let tol = (6.0 * sf) as i32;
    for l in group_members(&app, &id) {
        let (Some(p), Some(ow)) = (pos(&l), app.get_webview_window(&l)) else { continue };
        let width = ow.outer_size().map(|s| s.width as i32).unwrap_or(0);
        if p.1 >= bottom - tol && p.0 < right && left < p.0 + width {
            place(&app, &l, p.0, p.1 + d);
        }
    }
}
/// After a drag: snap to the nearest neighbouring note edge and join its magnet group.
#[tauri::command]
async fn snap_note(app: AppHandle, id: String) {
    if !app.state::<Store>().db.lock().unwrap().settings.magnets {
        return;
    }
    let label = format!("note-{id}");
    if !app.state::<MotionState>().0.lock().unwrap().user_moved.remove(&label) {
        return;
    }
    let off: HashSet<String> = {
        let st = app.state::<Store>();
        let db = st.db.lock().unwrap();
        db.notes.iter().filter(|n| n.nomagnet).map(|n| format!("note-{}", n.id)).collect()
    };
    if off.contains(&label) {
        return;
    }
    let Some(w) = app.get_webview_window(&label) else { return };
    let (Ok(p), Ok(s)) = (w.outer_position(), w.outer_size()) else { return };
    let sf = w.scale_factor().unwrap_or(1.0);
    let (t, gap, align) = ((32.0 * sf) as i32, (10.0 * sf) as i32, (90.0 * sf) as i32);
    let me = (p.x, p.y, s.width as i32, s.height as i32);
    let mine = group_members(&app, &id);
    let mut best: Option<(i32, i32, i32, String, (i32, i32, i32, i32))> = None;
    for (l, ow) in app.webview_windows() {
        if !l.starts_with("note-") || l == label || mine.contains(&l) || off.contains(&l) || !ow.is_visible().unwrap_or(false) {
            continue;
        }
        let (Ok(op), Ok(os)) = (ow.outer_position(), ow.outer_size()) else { continue };
        let o = (op.x, op.y, os.width as i32, os.height as i32);
        let v_overlap = me.1 < o.1 + o.3 && o.1 < me.1 + me.3;
        let h_overlap = me.0 < o.0 + o.2 && o.0 < me.0 + me.2;
        let mut cands = vec![];
        if v_overlap {
            cands.push((o.0 + o.2 + gap - me.0, 0)); // to the right of it
            cands.push((o.0 - gap - (me.0 + me.2), 0)); // to the left of it
        }
        if h_overlap {
            cands.push((0, o.1 + o.3 + gap - me.1)); // below it
            cands.push((0, o.1 - gap - (me.1 + me.3))); // above it
        }
        for (dx, dy) in cands {
            let d = dx.abs() + dy.abs();
            if d > t || best.as_ref().is_some_and(|b| d >= b.0) {
                continue;
            }
            // also line the edges up when they are close
            let (mut ax, mut ay) = (dx, dy);
            if dy == 0 && (o.1 - me.1).abs() <= align { ay = o.1 - me.1; }
            if dx == 0 && (o.0 - me.0).abs() <= align { ax = o.0 - me.0; }
            best = Some((d, ax, ay, l[5..].to_string(), o));
        }
    }
    let Some((_, dx, dy, other, o)) = best else { return };
    {
        let st = app.state::<Store>();
        let mut db = st.db.lock().unwrap();
        let og = db.notes.iter().find(|n| n.id == other).and_then(|n| n.group.clone());
        let mg = db.notes.iter().find(|n| n.id == id).and_then(|n| n.group.clone());
        let g = og.clone().or(mg.clone()).unwrap_or_else(|| uuid::Uuid::new_v4().simple().to_string()[..8].to_string());
        for n in db.notes.iter_mut() {
            if n.id == id || n.id == other || (mg.is_some() && n.group == mg) || (og.is_some() && n.group == og) {
                n.group = Some(g.clone());
            }
        }
        st.persist(&db);
    }
    if dx != 0 || dy != 0 {
        // Seuls la note et son ANCIEN groupe se décalent : le groupe qu'elle vient de rejoindre
        // ne doit pas suivre, sinon l'alignement ne se fait jamais.
        place(&app, &label, me.0 + dx, me.1 + dy);
        for l in &mine {
            let known = app.state::<MotionState>().0.lock().unwrap().last.get(l).copied();
            if let Some(p) = known.or_else(|| app.get_webview_window(l).and_then(|w| w.outer_position().ok()).map(|p| (p.x, p.y))) {
                place(&app, l, p.0 + dx, p.1 + dy);
            }
        }
    }
    // Côte à côte : même hauteur. L'une sous l'autre : même largeur. (Sauf notes repliées.)
    let tall = (80.0 * sf) as i32;
    if me.3 > tall && o.3 > tall {
        let side = me.1 + dy == o.1;
        let stack = me.0 + dx == o.0;
        if side && me.3 != o.3 {
            let _ = w.set_size(tauri::PhysicalSize::new(me.2 as u32, o.3 as u32));
        } else if stack && !side && me.2 != o.2 {
            let _ = w.set_size(tauri::PhysicalSize::new(o.2 as u32, me.3 as u32));
        }
    }
    let _ = app.emit("note-external", ());
    let _ = app.emit("snapped", vec![id, other]);
}

// ---------------- projects ----------------
#[tauri::command]
fn get_projects(st: S) -> Vec<Project> {
    st.db.lock().unwrap().projects.clone()
}

#[tauri::command]
fn save_project(app: AppHandle, st: S, project: Project) -> Project {
    let mut p = project;
    {
        let mut db = st.db.lock().unwrap();
        if p.id.is_empty() {
            p.id = uuid::Uuid::new_v4().simple().to_string()[..10].to_string();
            db.projects.push(p.clone());
        } else if let Some(e) = db.projects.iter_mut().find(|e| e.id == p.id) {
            *e = p.clone();
        }
        st.persist(&db);
    }
    let _ = app.emit("notes-changed", ());
    p
}

#[tauri::command]
fn delete_project(app: AppHandle, st: S, id: String) {
    {
        let mut db = st.db.lock().unwrap();
        sync::tomb(&mut db, &format!("p:{id}"));
        db.projects.retain(|p| p.id != id);
        for n in db.notes.iter_mut().filter(|n| n.project.as_deref() == Some(id.as_str())) {
            n.project = None;
        }
        st.persist(&db);
    }
    let _ = app.emit("notes-changed", ());
    let _ = app.emit("note-external", ());
}

/// Show only one project's notes on the desktop (None = every open note).
#[tauri::command]
async fn focus_project(app: AppHandle, id: Option<String>) {
    let list: Vec<Note> = {
        let st = app.state::<Store>();
        let db = st.db.lock().unwrap();
        db.notes.iter().filter(|n| n.open && !n.archived && !n.trashed).cloned().collect()
    };
    for n in &list {
        if id.is_none() || n.project == id {
            open_note_window(&app, n);
        } else if let Some(w) = app.get_webview_window(&format!("note-{}", n.id)) {
            let _ = w.hide();
        }
    }
}

#[tauri::command]
fn unlink_note(app: AppHandle, st: S, id: String) {
    let mut db = st.db.lock().unwrap();
    let Some(g) = db.notes.iter().find(|n| n.id == id).and_then(|n| n.group.clone()) else { return };
    for n in db.notes.iter_mut().filter(|n| n.id == id) {
        n.group = None;
    }
    let rest: Vec<usize> = db.notes.iter().enumerate().filter(|(_, n)| n.group.as_deref() == Some(g.as_str())).map(|(i, _)| i).collect();
    if rest.len() == 1 {
        db.notes[rest[0]].group = None; // a group of one is no group
    }
    st.persist(&db);
    let _ = app.emit("note-external", ());
}


/// Sépare toutes les notes du groupe de cette note.
#[tauri::command]
fn unlink_group(app: AppHandle, st: S, id: String) {
    let mut db = st.db.lock().unwrap();
    let Some(g) = db.notes.iter().find(|n| n.id == id).and_then(|n| n.group.clone()) else { return };
    for n in db.notes.iter_mut().filter(|n| n.group.as_deref() == Some(g.as_str())) {
        n.group = None;
    }
    st.persist(&db);
    let _ = app.emit("note-external", ());
}
#[tauri::command]
async fn arrange_notes(app: AppHandle) {
    arrange(&app);
}

#[tauri::command]
fn get_settings(st: S) -> Settings {
    st.db.lock().unwrap().settings.clone()
}

#[tauri::command]
fn set_settings(app: AppHandle, st: S, patch: Value) -> Result<(), String> {
    {
        let mut db = st.db.lock().unwrap();
        let mut v = serde_json::to_value(&db.settings).map_err(|e| e.to_string())?;
        if let (Some(o), Some(p)) = (v.as_object_mut(), patch.as_object()) {
            for (k, val) in p {
                o.insert(k.clone(), val.clone());
            }
        }
        db.settings = serde_json::from_value(v).map_err(|e| e.to_string())?;
        if !db.settings.magnets {
            for n in db.notes.iter_mut() {
                n.group = None;
            }
        }
        st.persist(&db);
    }
    let _ = app.emit("note-external", ());
    let _ = app.emit("settings-changed", ());
    Ok(())
}

#[tauri::command]
fn get_autostart(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> Result<(), String> {
    let al = app.autolaunch();
    if on { al.enable() } else { al.disable() }.map_err(|e| e.to_string())
}

#[tauri::command]
fn fx_enabled() -> bool {
    FX.load(Ordering::Relaxed)
}


// ---------- Sauvegardes : export, import, restauration ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BackupInfo {
    name: String,
    date: i64,
    notes: usize,
    size: u64,
}

fn read_db(path: &std::path::Path) -> Result<Db, String> {
    let s = fs::read_to_string(path).map_err(|e| format!("Lecture impossible : {e}"))?;
    let s = s.trim_start_matches('\u{feff}');
    // accepte une sauvegarde complète ou une simple liste de notes
    serde_json::from_str::<Db>(s)
        .or_else(|_| serde_json::from_str::<Vec<Note>>(s).map(|notes| Db { notes, ..Default::default() }))
        .map_err(|_| "Ce fichier n'est pas une sauvegarde Plume.".to_string())
}

#[tauri::command]
fn list_backups(st: S) -> Vec<BackupInfo> {
    let bdir = st.dir.join("backups");
    let mut out: Vec<BackupInfo> = fs::read_dir(&bdir)
        .map(|rd| {
            rd.flatten()
                .filter(|e| e.path().extension().map(|x| x == "json").unwrap_or(false))
                .map(|e| {
                    let p = e.path();
                    let meta = e.metadata().ok();
                    let date = meta.as_ref().and_then(|m| m.modified().ok())
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|d| d.as_millis() as i64).unwrap_or(0);
                    BackupInfo {
                        name: p.file_name().unwrap().to_string_lossy().into(),
                        date,
                        notes: read_db(&p).map(|d| d.notes.iter().filter(|n| !n.trashed).count()).unwrap_or(0),
                        size: meta.map(|m| m.len()).unwrap_or(0),
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| b.date.cmp(&a.date));
    out
}

/// Enregistre toutes les notes, projets compris, dans un fichier choisi par l'utilisateur.
#[tauri::command]
fn export_notes(st: S, path: String) -> Result<usize, String> {
    let db = st.db.lock().unwrap();
    let s = serde_json::to_string_pretty(&*db).map_err(|e| e.to_string())?;
    fs::write(&path, s).map_err(|e| format!("Écriture impossible : {e}"))?;
    Ok(db.notes.len())
}

/// Ajoute les notes d'un fichier : les nouvelles sont créées, les plus récentes remplacent les anciennes.
#[tauri::command]
fn import_notes(app: AppHandle, st: S, path: String) -> Result<(usize, usize), String> {
    let other = read_db(std::path::Path::new(&path))?;
    let (mut added, mut updated) = (0, 0);
    {
        let mut db = st.db.lock().unwrap();
        for mut n in other.notes {
            n.open = false;
            n.group = None;
            match db.notes.iter_mut().find(|m| m.id == n.id) {
                Some(m) if n.updated > m.updated => { n.open = m.open; *m = n; updated += 1; }
                Some(_) => {}
                None => { db.notes.push(n); added += 1; }
            }
        }
        for p in other.projects {
            if !db.projects.iter().any(|q| q.id == p.id) {
                db.projects.push(p);
            }
        }
        st.persist(&db);
    }
    let _ = app.emit("notes-changed", ());
    let _ = app.emit("note-external", ());
    Ok((added, updated))
}

/// Remplace les notes par une sauvegarde automatique (l'état actuel est d'abord sauvegardé).
#[tauri::command]
fn restore_backup(app: AppHandle, st: S, name: String) -> Result<usize, String> {
    if name.contains(['/', '\\']) || name.contains("..") {
        return Err("Nom invalide".into());
    }
    let bdir = st.dir.join("backups");
    let other = read_db(&bdir.join(&name))?;
    let _ = fs::copy(st.dir.join("notes.json"), bdir.join(format!("avant-restauration-{}.json", now())));
    for (label, w) in app.webview_windows() {
        if label.starts_with("note-") {
            let _ = w.close();
        }
    }
    let n = other.notes.len();
    {
        let mut db = st.db.lock().unwrap();
        db.notes = other.notes;
        db.projects = other.projects;
        st.persist(&db);
    }
    show_all(&app);
    let _ = app.emit("notes-changed", ());
    Ok(n)
}

#[tauri::command]
fn backup_now(st: S) -> Result<String, String> {
    let bdir = st.dir.join("backups");
    fs::create_dir_all(&bdir).map_err(|e| e.to_string())?;
    let name = format!("manuelle-{}.json", now());
    fs::copy(st.dir.join("notes.json"), bdir.join(&name)).map_err(|e| e.to_string())?;
    Ok(name)
}

// ---------- Plumo sur le bureau ----------

pub struct TrayPlumo(CheckMenuItem<tauri::Wry>);

const PLUMO_W: f64 = 92.0;
const PLUMO_H: f64 = 100.0;

fn open_plumo(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("plumo") {
        let _ = w.unminimize();
        let _ = w.show();
        return;
    }
    let (mut x, mut y) = {
        let st = app.state::<Store>();
        let s = &st.db.lock().unwrap().settings;
        (s.plumo_x, s.plumo_y)
    };
    if x < 0.0 || y < 0.0 || !on_screen(app, x, y) {
        // par défaut : en bas à droite de l'écran principal, au-dessus de la barre des tâches
        if let Ok(Some(m)) = app.primary_monitor() {
            let sc = m.scale_factor();
            let sz = m.size();
            x = sz.width as f64 / sc - PLUMO_W - 40.0;
            y = sz.height as f64 / sc - PLUMO_H - 90.0;
        } else {
            x = 1200.0;
            y = 700.0;
        }
    }
    let _ = WebviewWindowBuilder::new(app, "plumo", WebviewUrl::App("index.html".into()))
        .title("Plumo")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .inner_size(PLUMO_W, PLUMO_H)
        .position(x, y)
        .visible(false)
        .data_directory(webview_dir(app))
        .build();
}

fn set_plumo_state(app: &AppHandle, on: bool) {
    {
        let st = app.state::<Store>();
        let mut db = st.db.lock().unwrap();
        db.settings.show_plumo = on;
        st.persist(&db);
    }
    if on {
        open_plumo(app);
    } else if let Some(w) = app.get_webview_window("plumo") {
        let _ = w.close();
    }
    if let Some(t) = app.try_state::<TrayPlumo>() {
        let _ = t.0.set_checked(on);
    }
    let _ = app.emit("settings-changed", ());
}

#[tauri::command]
fn set_plumo(app: AppHandle, on: bool) {
    set_plumo_state(&app, on);
}
// ---------- IA locale (Ollama) ----------

/// Modèle par défaut (testé : bon en français, quelques secondes par action même sans carte graphique).
/// Option qualité : Ministral 3 8B. Qwen 3 1.7B a été écarté (trop d'erreurs en français).
const AI_STANDARD: (&str, &str, f32) = ("qwen3:4b-instruct", "Qwen 3 4B", 2.5);

fn total_ram_gb() -> f32 {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
        let mut m: MEMORYSTATUSEX = std::mem::zeroed();
        m.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        if GlobalMemoryStatusEx(&mut m) != 0 {
            return m.ullTotalPhys as f32 / 1_073_741_824.0;
        }
    }
    0.0
}

/// Option qualité (Q4_K_M, 6 Go) : plus juste en français, mais demande plus de mémoire.
const AI_QUALITY: (&str, &str, f32) = ("ministral-3:8b", "Ministral 3 8B", 6.0);

/// 16 Go de RAM ou plus : Ministral 3 8B ; sinon Qwen 3 4B, plus léger.
fn recommended() -> (&'static str, &'static str, f32) {
    if total_ram_gb() >= 15.0 { AI_QUALITY } else { AI_STANDARD }
}

fn run_hidden(exe: &str, args: &[&str]) {
    let mut c = std::process::Command::new(exe);
    c.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let _ = c.status();
}

fn ollama_exe() -> Option<PathBuf> {
    let p = PathBuf::from(std::env::var("LOCALAPPDATA").ok()?).join("Programs").join("Ollama").join("ollama.exe");
    p.exists().then_some(p)
}

/// Dossier des modèles : celui choisi dans Plume, sinon celui d'Ollama par défaut.
fn models_dir(st: &S<'_>) -> PathBuf {
    let d = st.db.lock().unwrap().settings.ai_models_dir.clone();
    if !d.trim().is_empty() {
        return PathBuf::from(d);
    }
    std::env::var("OLLAMA_MODELS").map(PathBuf::from).unwrap_or_else(|_| {
        PathBuf::from(std::env::var("USERPROFILE").unwrap_or_default()).join(".ollama").join("models")
    })
}

/// Ferme l'application Ollama (sa fenêtre d'accueil, son icône) et son serveur.
fn kill_ollama() {
    run_hidden("taskkill", &["/F", "/IM", "ollama app.exe"]);
    run_hidden("taskkill", &["/F", "/IM", "ollama.exe"]);
}

/// Mis à vrai par « Arrêter l'IA » : on ne relance pas Ollama juste pour afficher les réglages.
static AI_STOPPED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Plume fait tourner Ollama lui-même, en arrière-plan et sans fenêtre.
/// Si Ollama répond déjà, on ne touche à rien.
async fn ensure_server(st: &S<'_>) -> bool {
    let (url, _) = ai_base(st);
    AI_STOPPED.store(false, std::sync::atomic::Ordering::Relaxed);
    if ai_list(&url).await.is_ok() {
        return true;
    }
    if !url.contains("localhost") && !url.contains("127.0.0.1") {
        return false; // serveur distant : pas à nous de le lancer
    }
    let Some(exe) = ollama_exe() else { return false };
    run_hidden("taskkill", &["/F", "/IM", "ollama app.exe"]);
    let mut c = std::process::Command::new(exe);
    c.arg("serve").env("OLLAMA_MODELS", models_dir(st));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    if c.spawn().is_err() {
        return false;
    }
    for _ in 0..40 {
        let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(Duration::from_millis(250))).await;
        if ai_list(&url).await.is_ok() {
            return true;
        }
    }
    false
}

/// L'installateur d'Ollama le met au démarrage de Windows et ouvre sa fenêtre d'accueil :
/// Plume s'en occupe lui-même, donc on retire ce raccourci (Ollama reste installé).
fn quiet_ollama_autostart() {
    if let Ok(a) = std::env::var("APPDATA") {
        let _ = fs::remove_file(PathBuf::from(a).join(r"Microsoft\Windows\Start Menu\Programs\Startup\Ollama.lnk"));
    }
}

fn ai_base(st: &S) -> (String, String) {
    let s = st.db.lock().unwrap().settings.clone();
    let url = if s.ai_url.trim().is_empty() { "http://localhost:11434".to_string() } else { s.ai_url.trim().trim_end_matches('/').to_string() };
    (url, s.ai_model)
}

fn ai_client(secs: u64) -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(secs))
        .build()
        .unwrap_or_default()
}

async fn ai_list(url: &str) -> Result<Vec<String>, String> {
    let r = ai_client(4)
        .get(format!("{url}/api/tags"))
        .send()
        .await
        .map_err(|_| "Ollama ne répond pas. Est-il lancé ?".to_string())?;
    let v: Value = r.json().await.map_err(|e| e.to_string())?;
    Ok(v["models"]
        .as_array()
        .map(|a| a.iter().filter_map(|m| m["name"].as_str().map(String::from)).filter(|m| !m.contains("embed")).collect())
        .unwrap_or_default())
}

/// Choix du modèle : réglage de l'utilisateur, sinon le modèle adapté au PC, sinon un Qwen 3, sinon le premier.
fn choose(models: &[String], wanted: &str) -> Option<String> {
    let rec = recommended().0;
    let tag = |m: &str| if m.contains(':') { m.to_string() } else { format!("{m}:latest") };
    let has = |name: &str| models.iter().find(|m| tag(m) == tag(name)).cloned();
    (!wanted.is_empty()).then(|| has(wanted)).flatten()
        .or_else(|| has(rec))
        .or_else(|| has(AI_STANDARD.0))
        .or_else(|| models.iter().find(|m| m.starts_with("qwen3")).cloned())
        .or_else(|| models.first().cloned())
}

async fn ai_pick_model(url: &str, wanted: &str) -> Result<String, String> {
    let models = ai_list(url).await?;
    choose(&models, wanted).ok_or_else(|| "Aucun modèle d'IA installé.".to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AiStatus {
    ok: bool,
    models: Vec<String>,
    model: String,
    error: Option<String>,
    ram_gb: f32,
    rec_model: String,
    rec_label: String,
    rec_size_gb: f32,
    installed: bool,
    models_dir: String,
    /// modèles installés avec leur taille (octets)
    sizes: Vec<(String, u64)>,
    /// modèles chargés en mémoire en ce moment
    loaded: Vec<String>,
    catalog: Vec<(String, String, f32)>,
    stopped: bool,
}

#[tauri::command]
async fn ai_status(app: AppHandle) -> AiStatus {
    let st = app.state::<Store>();
    let (url, wanted) = ai_base(&st);
    let (rec_model, rec_label, rec_size_gb) = recommended();
    let base = AiStatus {
        ok: false, models: vec![], model: String::new(), error: None, ram_gb: total_ram_gb(),
        rec_model: rec_model.into(), rec_label: rec_label.into(), rec_size_gb,
        installed: ollama_exe().is_some(), models_dir: models_dir(&st).to_string_lossy().into_owned(),
        sizes: vec![], loaded: vec![], stopped: false,
        catalog: [AI_STANDARD, AI_QUALITY].iter().map(|(a, b, c)| (a.to_string(), b.to_string(), *c)).collect(),
    };
    let stopped = AI_STOPPED.load(std::sync::atomic::Ordering::Relaxed);
    if !stopped {
        ensure_server(&st).await;
    }
    let base = AiStatus { stopped: stopped && base.installed, ..base };
    match ai_list(&url).await {
        Ok(models) => {
            let tags: Value = match ai_client(4).get(format!("{url}/api/tags")).send().await { Ok(r) => r.json().await.unwrap_or_default(), Err(_) => Value::Null };
            let sizes = tags["models"].as_array().map(|a| a.iter().filter_map(|m| Some((m["name"].as_str()?.to_string(), m["size"].as_u64().unwrap_or(0)))).collect()).unwrap_or_default();
            let ps: Value = match ai_client(4).get(format!("{url}/api/ps")).send().await { Ok(r) => r.json().await.unwrap_or_default(), Err(_) => Value::Null };
            let loaded = ps["models"].as_array().map(|a| a.iter().filter_map(|m| m["name"].as_str().map(String::from)).collect()).unwrap_or_default();
            AiStatus { ok: true, model: choose(&models, &wanted).unwrap_or_default(), models, sizes, loaded, ..base }
        }
        Err(e) => AiStatus { error: Some(e), ..base },
    }
}

#[tauri::command]
async fn ai_warmup(app: AppHandle) {
    let st = app.state::<Store>();
    ensure_server(&st).await;
    let (url, wanted) = ai_base(&st);
    if let Ok(model) = ai_pick_model(&url, &wanted).await {
        let _ = ai_client(60)
            .post(format!("{url}/api/generate"))
            .json(&serde_json::json!({ "model": model, "keep_alive": "15m" }))
            .send()
            .await;
    }
}

/// Lit un flux NDJSON d'Ollama ligne par ligne.
async fn ndjson(mut r: reqwest::Response, mut f: impl FnMut(Value) -> Result<(), String>) -> Result<(), String> {
    let mut buf: Vec<u8> = Vec::new();
    while let Some(chunk) = r.chunk().await.map_err(|e| e.to_string())? {
        buf.extend_from_slice(&chunk);
        while let Some(i) = buf.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = buf.drain(..=i).collect();
            if let Ok(v) = serde_json::from_slice::<Value>(&line) {
                if let Some(e) = v["error"].as_str() {
                    return Err(e.to_string());
                }
                f(v)?;
            }
        }
    }
    Ok(())
}


/// Installe Ollama sans passer par le site : téléchargement de l'installateur officiel,
/// installation silencieuse (Inno Setup, sans droits admin), puis démarrage du service.
/// Progression émise sur "ai-install" : {phase: "download"|"install"|"start", completed, total}.
#[tauri::command]
async fn ai_install(app: AppHandle) -> Result<(), String> {
    let st = app.state::<Store>();
    let (url, _) = ai_base(&st);
    if ai_list(&url).await.is_ok() {
        return Ok(());
    }
    let emit = |phase: &str, completed: u64, total: u64| {
        let _ = app.emit("ai-install", serde_json::json!({ "phase": phase, "completed": completed, "total": total }));
    };
    let net = "Téléchargement impossible. Vérifie ta connexion internet et réessaie.".to_string();
    let mut r = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?
        .get("https://ollama.com/download/OllamaSetup.exe")
        .send()
        .await
        .map_err(|_| net.clone())?;
    if !r.status().is_success() {
        return Err(net);
    }
    let total = r.content_length().unwrap_or(0);
    let path = std::env::temp_dir().join("PlumeOllamaSetup.exe");
    let mut file = fs::File::create(&path).map_err(|e| e.to_string())?;
    let (mut done, mut last) = (0u64, 0u64);
    emit("download", 0, total);
    while let Some(chunk) = r.chunk().await.map_err(|_| net.clone())? {
        std::io::Write::write_all(&mut file, &chunk).map_err(|e| e.to_string())?;
        done += chunk.len() as u64;
        if done - last > 2_000_000 {
            last = done;
            emit("download", done, total);
        }
    }
    drop(file);
    emit("install", 0, 0);
    let p = path.clone();
    let ok = tauri::async_runtime::spawn_blocking(move || {
        let mut c = std::process::Command::new(&p);
        c.args(["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        c.status().map(|s| s.success()).unwrap_or(false)
    })
    .await
    .unwrap_or(false);
    let _ = fs::remove_file(&path);
    if !ok {
        return Err("L'installation d'Ollama n'a pas abouti. Réessaie, ou installe-le depuis ollama.com.".into());
    }
    emit("start", 0, 0);
    // L'installateur ouvre l'application Ollama et sa fenêtre d'accueil : on la ferme
    // et Plume lance le serveur lui-même, sans fenêtre.
    for _ in 0..20 {
        let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(Duration::from_millis(500))).await;
        if ai_list(&url).await.is_ok() { break; }
    }
    kill_ollama();
    quiet_ollama_autostart();
    if ensure_server(&st).await {
        return Ok(());
    }
    for i in 0..60 {
        if ai_list(&url).await.is_ok() {
            return Ok(());
        }
        if i == 8 {
            let exe = std::env::var("LOCALAPPDATA").map(|d| PathBuf::from(d).join("Programs").join("Ollama").join("ollama.exe"));
            if let Ok(exe) = exe {
                let mut c = std::process::Command::new(exe);
                c.arg("serve");
                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    c.creation_flags(0x0800_0000);
                }
                let _ = c.spawn();
            }
        }
        let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(Duration::from_secs(1))).await;
    }
    Err("Ollama est installé mais ne démarre pas. Redémarre le PC puis réessaie.".into())
}
/// Déplace et redimensionne la fenêtre du compagnon en une seule fois (pas d'image intermédiaire qui « saute »).
#[tauri::command]
fn plumo_bounds(window: tauri::WebviewWindow, x: i32, y: i32, w: i32, h: i32) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER};
        let hwnd = window.hwnd().map_err(|e| e.to_string())?;
        unsafe { SetWindowPos(hwnd.0 as _, std::ptr::null_mut(), x, y, w, h, SWP_NOZORDER | SWP_NOACTIVATE) };
        return Ok(());
    }
    #[allow(unreachable_code)]
    {
        window.set_position(tauri::PhysicalPosition::new(x, y)).map_err(|e| e.to_string())?;
        window.set_size(tauri::PhysicalSize::new(w as u32, h as u32)).map_err(|e| e.to_string())
    }
}

/// Supprime un modèle téléchargé (libère la place sur le disque).
#[tauri::command]
async fn ai_delete(app: AppHandle, model: String) -> Result<(), String> {
    let st = app.state::<Store>();
    ensure_server(&st).await;
    let (url, _) = ai_base(&st);
    let r = ai_client(30).delete(format!("{url}/api/delete")).json(&serde_json::json!({ "model": model })).send().await.map_err(|e| e.to_string())?;
    if !r.status().is_success() {
        return Err("Impossible de supprimer ce modèle.".into());
    }
    let mut db = st.db.lock().unwrap();
    if db.settings.ai_model == model {
        db.settings.ai_model = String::new();
        st.persist(&db);
    }
    Ok(())
}

/// Arrête l'IA : décharge les modèles de la mémoire et ferme Ollama. Elle redémarre toute seule au prochain usage.
#[tauri::command]
async fn ai_stop(app: AppHandle) -> Result<(), String> {
    let st = app.state::<Store>();
    let (url, _) = ai_base(&st);
    if let Ok(r) = ai_client(4).get(format!("{url}/api/ps")).send().await {
        let v: Value = r.json().await.unwrap_or_default();
        for m in v["models"].as_array().cloned().unwrap_or_default() {
            if let Some(n) = m["name"].as_str() {
                let _ = ai_client(10).post(format!("{url}/api/generate")).json(&serde_json::json!({ "model": n, "keep_alive": 0 })).send().await;
            }
        }
    }
    AI_STOPPED.store(true, std::sync::atomic::Ordering::Relaxed);
    if url.contains("localhost") || url.contains("127.0.0.1") {
        tauri::async_runtime::spawn_blocking(kill_ollama).await.map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Change le dossier des modèles : Ollama est arrêté, les modèles déjà téléchargés sont déplacés.
#[tauri::command]
async fn ai_set_models_dir(app: AppHandle, dir: String) -> Result<(), String> {
    let st = app.state::<Store>();
    let old = models_dir(&st);
    let new = PathBuf::from(&dir);
    if old == new {
        return Ok(());
    }
    tauri::async_runtime::spawn_blocking(kill_ollama).await.map_err(|e| e.to_string())?;
    let (o, n) = (old.clone(), new.clone());
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        fs::create_dir_all(&n).map_err(|e| e.to_string())?;
        for sub in ["blobs", "manifests"] {
            let (a, b) = (o.join(sub), n.join(sub));
            if !a.exists() || b.exists() {
                continue;
            }
            if fs::rename(&a, &b).is_err() {
                copy_dir(&a, &b).map_err(|e| format!("Copie impossible : {e}"))?;
                let _ = fs::remove_dir_all(&a);
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;
    {
        let mut db = st.db.lock().unwrap();
        db.settings.ai_models_dir = dir;
        st.persist(&db);
    }
    ensure_server(&st).await;
    Ok(())
}

fn copy_dir(a: &std::path::Path, b: &std::path::Path) -> std::io::Result<()> {
    fs::create_dir_all(b)?;
    for e in fs::read_dir(a)? {
        let e = e?;
        let t = b.join(e.file_name());
        if e.file_type()?.is_dir() { copy_dir(&e.path(), &t)?; } else { fs::copy(e.path(), t)?; }
    }
    Ok(())
}

/// Télécharge un modèle via Ollama en émettant la progression ("ai-pull" : {status, completed, total}).
#[tauri::command]
async fn ai_pull(app: AppHandle, model: String) -> Result<(), String> {
    let st = app.state::<Store>();
    ensure_server(&st).await;
    let (url, _) = ai_base(&st);
    let r = reqwest::Client::new()
        .post(format!("{url}/api/pull"))
        .json(&serde_json::json!({ "model": model, "stream": true }))
        .send()
        .await
        .map_err(|_| "Ollama ne répond pas. Est-il lancé ?".to_string())?;
    ndjson(r, |v| {
        let _ = app.emit("ai-pull", serde_json::json!({ "status": v["status"], "completed": v["completed"], "total": v["total"] }));
        Ok(())
    })
    .await?;
    {
        let mut db = st.db.lock().unwrap();
        db.settings.ai_model = model;
        st.persist(&db);
    }
    Ok(())
}

/// Lance une action IA. Le texte arrive au fil de l'eau dans la fenêtre appelante ("ai-chunk" : {req, text}).
#[tauri::command]
async fn ai_run(app: AppHandle, window: tauri::Window, req: String, guide: String, task: String, text: String) -> Result<String, String> {
    let st = app.state::<Store>();
    // un plumo.md dans le dossier des données remplace le guide intégré (personnalisation)
    let guide = fs::read_to_string(st.dir.join("plumo.md")).ok().filter(|g| !g.trim().is_empty()).unwrap_or(guide);
    let system = format!("{guide}\n\n## Ta tâche maintenant\n\n{task}");
    let label = window.label().to_string();
    let phase = |p: &str| { let _ = app.emit_to(label.as_str(), "ai-phase", serde_json::json!({ "req": req, "phase": p })); };
    {
        let (url, _) = ai_base(&st);
        if ai_list(&url).await.is_err() { phase("start"); }
    }
    ensure_server(&st).await;
    let (url, wanted) = ai_base(&st);
    let model = ai_pick_model(&url, &wanted).await?;
    // modèle pas encore en mémoire : on le charge d'abord, pour pouvoir dire où on en est
    let ps: Value = match ai_client(4).get(format!("{url}/api/ps")).send().await { Ok(r) => r.json().await.unwrap_or_default(), Err(_) => Value::Null };
    let loaded = ps["models"].as_array().map(|a| a.iter().any(|m| m["name"].as_str() == Some(model.as_str()))).unwrap_or(false);
    if !loaded {
        phase("load");
        let _ = ai_client(180).post(format!("{url}/api/generate")).json(&serde_json::json!({ "model": model, "keep_alive": "15m" })).send().await;
    }
    phase("read");
    let body = serde_json::json!({
        "model": model,
        "stream": true,
        "think": false,
        "keep_alive": "15m",
        "options": { "temperature": 0.2 },
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": text }
        ]
    });
    let r = ai_client(300)
        .post(format!("{url}/api/chat"))
        .json(&body)
        .send()
        .await
        .map_err(|_| "Ollama ne répond pas. Est-il lancé ?".to_string())?;
    if !r.status().is_success() {
        let v: Value = r.json().await.unwrap_or_default();
        return Err(v["error"].as_str().unwrap_or("Erreur Ollama").to_string());
    }
    let mut out = String::new();
    ndjson(r, |v| {
        if let Some(t) = v["message"]["content"].as_str() {
            out.push_str(t);
            let _ = app.emit_to(label.as_str(), "ai-chunk", serde_json::json!({ "req": req, "text": out }));
        }
        Ok(())
    })
    .await?;
    // retire un éventuel bloc de réflexion <think>…</think>
    if let (Some(a), Some(b)) = (out.find("<think>"), out.find("</think>")) {
        if b > a { out.replace_range(a..b + 8, ""); }
    }
    Ok(out.trim().to_string())
}

#[tauri::command]
fn data_dir(st: S) -> String {
    st.dir.display().to_string()
}

const WELCOME: &str = r#"<h2>Bienvenue dans Plume</h2><p>Tes notes flottent sur le bureau et se sauvegardent toutes seules.</p><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Installer Plume</p></li><li data-type="taskItem" data-checked="false"><p>Créer une note avec <strong>Ctrl+Alt+N</strong></p></li><li data-type="taskItem" data-checked="false"><p>Tout retrouver avec <strong>Ctrl+Alt+K</strong></p></li></ul><p><strong>Ctrl+1</strong> case à cocher · <strong>Ctrl+T</strong> titre · <mark>#tags</mark> pour classer. Double-clic sur la barre du haut pour replier la note.</p>"#;

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let new_i = MenuItem::with_id(app, "new", "Nouvelle note\tCtrl+Alt+N", true, None::<&str>)?;
    let hub_i = MenuItem::with_id(app, "hub", "Toutes les notes\tCtrl+Alt+K", true, None::<&str>)?;
    let show_i = MenuItem::with_id(app, "show", "Afficher les notes", true, None::<&str>)?;
    let hide_i = MenuItem::with_id(app, "hide", "Masquer les notes", true, None::<&str>)?;
    let on = app.autolaunch().is_enabled().unwrap_or(false);
    let auto_i = CheckMenuItem::with_id(app, "auto", "Lancer au démarrage", true, on, None::<&str>)?;
    let upd_i = MenuItem::with_id(app, "update", "Rechercher des mises à jour", true, None::<&str>)?;
    let arr_i = MenuItem::with_id(app, "arrange", "Ranger les notes", true, None::<&str>)?;
    let plumo_on = app.state::<Store>().db.lock().unwrap().settings.show_plumo;
    let plumo_i = CheckMenuItem::with_id(app, "plumo", "Plumo sur le bureau", true, plumo_on, None::<&str>)?;
    app.manage(TrayPlumo(plumo_i.clone()));
    let quit_i = MenuItem::with_id(app, "quit", "Quitter", true, None::<&str>)?;
    let s1 = PredefinedMenuItem::separator(app)?;
    let s2 = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&new_i, &hub_i, &s1, &show_i, &hide_i, &arr_i, &plumo_i, &s2, &auto_i, &upd_i, &quit_i])?;
    let auto_c = auto_i.clone();
    TrayIconBuilder::with_id("main")
        .icon(tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?)
        .tooltip("Plume")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, e| match e.id.as_ref() {
            "new" => {
                create_note(app);
            }
            "hub" => show_hub(app),
            "show" => show_all(app),
            "hide" => hide_all(app),
            "auto" => {
                let al = app.autolaunch();
                let on = !al.is_enabled().unwrap_or(false);
                let _ = if on { al.enable() } else { al.disable() };
                let _ = auto_c.set_checked(on);
            }
            "update" => {
                let h = app.clone();
                tauri::async_runtime::spawn(async move {
                    match check_updates(&h).await {
                        Ok(Some(_)) => {}
                        Ok(None) => {
                            let _ = h.notification().builder().title("Plume est à jour").body(format!("Version {}", h.package_info().version)).show();
                        }
                        Err(_) => {
                            let _ = h.notification().builder().title("Mise à jour").body("Impossible de joindre GitHub.").show();
                        }
                    }
                });
            }
            "arrange" => arrange(app),
            "plumo" => {
                let on = !app.state::<Store>().db.lock().unwrap().settings.show_plumo;
                set_plumo_state(app, on);
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|t, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show_hub(t.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

/// Prochaine occurrence d'un rappel qui revient, strictement après `after` (heure locale).
fn next_occurrence(at: i64, repeat: &str, after: i64) -> Option<i64> {
    use chrono::{Datelike, Duration as D, Local, LocalResult, TimeZone};
    let LocalResult::Single(mut d) = Local.timestamp_millis_opt(at) else { return None };
    for _ in 0..2000 {
        d = match repeat {
            "day" => d + D::days(1),
            "week" => d + D::weeks(1),
            "weekdays" => {
                let mut x = d + D::days(1);
                while x.weekday().number_from_monday() > 5 {
                    x += D::days(1);
                }
                x
            }
            "month" => {
                let (y, m) = if d.month() == 12 { (d.year() + 1, 1) } else { (d.year(), d.month() + 1) };
                let day = d.day().min(28.max(match m { 2 => 28, 4 | 6 | 9 | 11 => 30, _ => 31 }));
                match d.with_day(1).and_then(|x| x.with_year(y)).and_then(|x| x.with_month(m)).and_then(|x| x.with_day(day)) {
                    Some(x) => x,
                    None => return None,
                }
            }
            _ => return None,
        };
        if d.timestamp_millis() > after {
            return Some(d.timestamp_millis());
        }
    }
    None
}

/// « Enregistrer en texte » : écrit le texte d'une note là où l'utilisateur l'a choisi.
#[tauri::command]
fn export_note_text(path: String, text: String) -> Result<(), String> {
    fs::write(&path, text.replace('\n', "\r\n")).map_err(|e| format!("Écriture impossible : {e}"))
}

/// Un fichier glissé dans une note est copié dans <données>/fichiers et son chemin est renvoyé.
#[tauri::command]
fn save_attachment(st: S, name: String, data: Vec<u8>) -> Result<String, String> {
    let dir = st.dir.join("fichiers");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let clean: String = name.chars().map(|c| if r#"\/:*?"<>|"#.contains(c) { '_' } else { c }).collect();
    let p = dir.join(format!("{}-{}", &uuid::Uuid::new_v4().simple().to_string()[..6], clean));
    fs::write(&p, data).map_err(|e| e.to_string())?;
    Ok(p.to_string_lossy().into_owned())
}

#[tauri::command]
fn open_attachment(app: AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if !std::path::Path::new(&path).exists() {
        return Err("fichier introuvable".into());
    }
    app.opener().open_path(path, None::<&str>).map_err(|e| e.to_string())
}

fn reminder_loop(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(15));
        let due: Vec<Note> = {
            let st = app.state::<Store>();
            let mut db = st.db.lock().unwrap();
            let t = now();
            let mut v = vec![];
            for n in db.notes.iter_mut() {
                if matches!(n.reminder, Some(r) if r <= t) && !n.reminded && !n.trashed {
                    // rappel qui revient : on prévient puis on programme le suivant (pas d'état « en retard »)
                    match next_occurrence(n.reminder.unwrap_or(t), &n.repeat, t) {
                        Some(next) => n.reminder = Some(next),
                        None => n.reminded = true,
                    }
                    n.open = true;
                    n.archived = false;
                    v.push(n.clone());
                }
            }
            if !v.is_empty() {
                st.persist(&db);
            }
            v
        };
        for n in due {
            let body: String = n.text.lines().find(|l| !l.trim().is_empty()).unwrap_or("Note").chars().take(120).collect();
            let _ = app.notification().builder().title("⏰ Rappel").body(body).show();
            let (h, n2) = (app.clone(), n.clone());
            let _ = app.run_on_main_thread(move || open_note_window(&h, &n2));
            let _ = app.emit_to(format!("note-{}", n.id).as_str(), "note-external", ());
            let title: String = n.text.lines().find(|l| !l.trim().is_empty()).unwrap_or("Note").chars().take(80).collect();
            let _ = app.emit_to("plumo", "reminder-fired", serde_json::json!({ "id": n.id, "title": title, "repeat": n.repeat }));
            let _ = app.emit("notes-changed", ());
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(deprecated)] // même fournisseur TLS que le module de mise à jour
    let _ = rustls::crypto::ring::default_provider().install_default();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_hub(app)))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--autostart"])))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, sc, ev| {
                    if ev.state() != ShortcutState::Pressed {
                        return;
                    }
                    if sc.matches(Modifiers::CONTROL | Modifiers::ALT, Code::KeyN) {
                        create_note(app);
                    } else if sc.matches(Modifiers::CONTROL | Modifiers::ALT, Code::KeyK) {
                        show_hub(app);
                    }
                })
                .build(),
        )
        .setup(|app| {
            let h = app.handle().clone();
            let dir = resolve_dir(&h);
            import_legacy(&dir);
            backup(&dir);
            app.manage(PendingUpdate::default());
            app.manage(MotionState::default());
            app.manage(Store::load(dir));
            app.manage(sync::SyncState::default());
            build_tray(&h)?;
            let gs = h.global_shortcut();
            let _ = gs.register(Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyN));
            let _ = gs.register(Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyK));

            let first = {
                let st = h.state::<Store>();
                let mut db = st.db.lock().unwrap();
                let first = !db.settings.initialized;
                if first {
                    db.settings.initialized = true;
                    let mut n = Note::default();
                    n.content = WELCOME.into();
                    n.text = "Bienvenue dans Plume".into();
                    n.w = 360.0;
                    n.h = 430.0;
                    db.notes.push(n);
                }
                st.persist(&db);
                first
            };
            if first {
                let _ = h.autolaunch().enable();
            }
            show_all(&h);
            if h.state::<Store>().db.lock().unwrap().settings.show_plumo {
                open_plumo(&h);
            }
            let autostart = std::env::args().any(|a| a == "--autostart");
            let any_open = h.webview_windows().keys().any(|l| l.starts_with("note-"));
            if first || (!autostart && !any_open) {
                show_hub(&h);
            }
            let hu = h.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(10));
                loop {
                    let _ = tauri::async_runtime::block_on(check_updates(&hu));
                    std::thread::sleep(Duration::from_secs(6 * 3600));
                }
            });
            sync::sync_loop(h.clone());
            reminder_loop(h);
            Ok(())
        })
        .on_window_event(|w, e| {
            if let tauri::WindowEvent::Moved(p) = e {
                on_moved(w.app_handle(), w.label(), p.x, p.y);
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_notes, get_note, update_note, new_note, open_note, set_note_state, delete_note,
            empty_trash, show_hub_cmd, show_all_cmd, hide_all_cmd, get_settings, set_settings,
            get_autostart, set_autostart, fx_enabled, data_dir, check_update, pending_update, install_update,
            reopen_last, duplicate_note, arrange_notes, snap_note, unlink_note,
            get_projects, save_project, delete_project, focus_project,
            ai_status, ai_warmup, ai_run, ai_pull, ai_install, plumo_bounds, ai_delete, ai_stop, ai_set_models_dir, shift_below, save_attachment, open_attachment, export_note_text, sync::sync_info, sync::set_sync_dir, sync::open_onedrive,
            list_backups, export_notes, import_notes, restore_backup, backup_now, set_plumo, unlink_group
        ])
        .build(tauri::generate_context!())
        .expect("erreur au lancement de Plume")
        .run(|_app, e| {
            if let RunEvent::ExitRequested { api, code, .. } = e {
                if code.is_none() {
                    api.prevent_exit();
                }
            }
        });
}

#[cfg(test)]
mod repeat_tests {
    use super::next_occurrence;
    use chrono::{Datelike, Local, TimeZone, Timelike};
    fn at(y: i32, m: u32, d: u32, h: u32) -> i64 { Local.with_ymd_and_hms(y, m, d, h, 0, 0).unwrap().timestamp_millis() }
    fn show(t: i64) -> (u32, u32, u32, chrono::Weekday) { let d = Local.timestamp_millis_opt(t).unwrap(); (d.month(), d.day(), d.hour(), d.weekday()) }

    #[test]
    fn rappels_qui_reviennent() {
        let ven = at(2026, 12, 11, 9); // vendredi 9 h
        assert_eq!(show(next_occurrence(ven, "day", ven).unwrap()), (12, 12, 9, chrono::Weekday::Sat));
        assert_eq!(show(next_occurrence(ven, "weekdays", ven).unwrap()), (12, 14, 9, chrono::Weekday::Mon));
        assert_eq!(show(next_occurrence(ven, "week", ven).unwrap()), (12, 18, 9, chrono::Weekday::Fri));
        assert_eq!(show(next_occurrence(at(2027, 1, 31, 9), "month", at(2027, 1, 31, 9)).unwrap()).1, 28); // 31 janv → 28 févr
        // PC éteint 3 jours : on saute directement à la prochaine occurrence future
        let n = next_occurrence(ven, "day", at(2026, 12, 14, 10)).unwrap();
        assert_eq!(show(n), (12, 15, 9, chrono::Weekday::Tue));
        assert_eq!(next_occurrence(ven, "", ven), None);
    }
}
