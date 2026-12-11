//! Synchronisation entre plusieurs PC via un dossier partagé (OneDrive, Dropbox…).
//!
//! Chaque PC garde son propre notes.json ; un fichier commun `plume-sync.json` dans le dossier
//! partagé contient les notes, les projets et les suppressions. Toutes les 3 s on fusionne :
//! la version la plus récente d'une note gagne pour son contenu, mais la position, la taille et
//! l'état « ouverte sur le bureau » restent propres à chaque PC (écrans différents).

use super::*;
use std::sync::atomic::Ordering;

const FILE: &str = "plume-sync.json";
const TOMB_DAYS: i64 = 90;

#[derive(Serialize, Deserialize, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Tomb {
    pub id: String,
    pub at: i64,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Shared {
    notes: Vec<Note>,
    projects: Vec<Project>,
    deleted: Vec<Tomb>,
}

/// Mémorise une suppression pour qu'elle se propage aux autres PC (projets : id préfixé par "p:").
pub fn tomb(db: &mut Db, id: &str) {
    if !db.deleted.iter().any(|t| t.id == id) {
        db.deleted.push(Tomb { id: id.to_string(), at: now() });
    }
}

pub fn onedrive() -> Option<String> {
    ["OneDriveCommercial", "OneDrive", "OneDriveConsumer"]
        .iter()
        .filter_map(|k| std::env::var(k).ok())
        .find(|p| !p.is_empty() && std::path::Path::new(p).is_dir())
}

/// Lance une commande Windows sans fenêtre et renvoie sa sortie.
fn quiet(cmd: &str, args: &[&str]) -> String {
    let mut c = std::process::Command::new(cmd);
    c.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    c.output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default()
}

/// Dossiers des comptes OneDrive réellement connectés (vide si personne n'est connecté).
fn onedrive_accounts() -> Vec<String> {
    quiet("reg", &["query", r"HKCU\Software\Microsoft\OneDrive\Accounts", "/s", "/v", "UserFolder"])
        .lines()
        .filter_map(|l| l.split_once("REG_SZ").map(|(_, v)| v.trim().to_string()))
        .filter(|v| !v.is_empty())
        .collect()
}

fn onedrive_running() -> bool {
    quiet("tasklist", &["/FI", "IMAGENAME eq OneDrive.exe", "/NH"]).to_lowercase().contains("onedrive.exe")
}

/// État du cloud pour le dossier choisi : "ok", "signed_out" (OneDrive pas connecté),
/// "stopped" (OneDrive arrêté) ou "" (autre dossier : on ne sait pas vérifier).
fn cloud_state(dir: &str) -> String {
    let d = dir.to_lowercase();
    let under = |p: &str| !p.is_empty() && d.starts_with(&p.to_lowercase());
    let accounts = onedrive_accounts();
    if accounts.iter().any(|a| under(a)) {
        return if onedrive_running() { "ok" } else { "stopped" }.into();
    }
    if ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"].iter().filter_map(|k| std::env::var(k).ok()).any(|p| under(&p)) {
        return "signed_out".into();
    }
    String::new()
}

/// Ouvre OneDrive (fenêtre de connexion s'il n'y a pas de compte).
#[tauri::command]
pub fn open_onedrive() -> Result<(), String> {
    let mut paths = vec![];
    if let Ok(l) = std::env::var("LOCALAPPDATA") {
        paths.push(PathBuf::from(l).join(r"Microsoft\OneDrive\OneDrive.exe"));
    }
    for k in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Ok(p) = std::env::var(k) {
            paths.push(PathBuf::from(p).join(r"Microsoft OneDrive\OneDrive.exe"));
        }
    }
    let exe = paths.into_iter().find(|p| p.exists()).ok_or("OneDrive n'est pas installé sur ce PC.")?;
    std::process::Command::new(exe).spawn().map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Default)]
pub struct SyncState {
    pub last: Mutex<i64>,
    pub error: Mutex<Option<String>>,
    pub seen: Mutex<Option<SystemTime>>,
}

/// Fusionne le fichier partagé dans la base locale.
/// Renvoie (base modifiée, notes dont le contenu a changé, notes à fermer).
fn merge(db: &mut Db, sh: &Shared) -> (bool, Vec<String>, Vec<String>) {
    let (mut changed, mut refreshed, mut close) = (false, vec![], vec![]);
    for t in &sh.deleted {
        match db.deleted.iter_mut().find(|u| u.id == t.id) {
            Some(u) if t.at > u.at => u.at = t.at,
            Some(_) => {}
            None => db.deleted.push(t.clone()),
        }
    }
    let dead = |db: &Db, id: &str, updated: i64| db.deleted.iter().any(|t| t.id == id && t.at >= updated);
    let before = db.notes.len();
    let gone: Vec<String> = db.notes.iter().filter(|n| dead(db, &n.id, n.updated)).map(|n| n.id.clone()).collect();
    db.notes.retain(|n| !gone.contains(&n.id));
    close.extend(gone);
    changed |= db.notes.len() != before;

    for r in &sh.notes {
        if dead(db, &r.id, r.updated) {
            continue;
        }
        match db.notes.iter_mut().find(|l| l.id == r.id) {
            Some(l) if r.updated > l.updated => {
                l.content = r.content.clone();
                l.text = r.text.clone();
                l.color = r.color.clone();
                l.tags = r.tags.clone();
                l.reminder = r.reminder;
                l.reminded = r.reminded;
                l.repeat = r.repeat.clone();
                l.project = r.project.clone();
                l.archived = r.archived;
                l.trashed = r.trashed;
                l.updated = r.updated;
                if l.archived || l.trashed {
                    if l.open {
                        close.push(l.id.clone());
                    }
                    l.open = false;
                } else {
                    refreshed.push(l.id.clone());
                }
                changed = true;
            }
            Some(_) => {}
            None => {
                let mut n = r.clone();
                n.open = false;
                n.group = None;
                db.notes.push(n);
                changed = true;
            }
        }
    }

    let pdead = |db: &Db, id: &str| db.deleted.iter().any(|t| t.id == format!("p:{id}"));
    let pb = db.projects.len();
    let dead_projects: Vec<String> = db.projects.iter().filter(|p| pdead(db, &p.id)).map(|p| p.id.clone()).collect();
    db.projects.retain(|p| !dead_projects.contains(&p.id));
    for p in &sh.projects {
        if !pdead(db, &p.id) && !db.projects.iter().any(|q| q.id == p.id) {
            db.projects.push(p.clone());
        }
    }
    changed |= db.projects.len() != pb || !dead_projects.is_empty();

    let limit = now() - TOMB_DAYS * 86_400_000;
    db.deleted.retain(|t| t.at > limit);
    (changed, refreshed, close)
}

fn run_once(app: &AppHandle, dir: &str) -> Result<(), String> {
    let folder = PathBuf::from(dir);
    fs::create_dir_all(&folder).map_err(|_| "Dossier de synchronisation inaccessible.".to_string())?;
    let path = folder.join(FILE);
    let raw = fs::read_to_string(&path).ok();
    let shared: Shared = match &raw {
        // fichier en cours d'écriture par OneDrive : on réessaie au prochain tour, sans rien écraser
        Some(s) => serde_json::from_str(s).map_err(|_| "Fichier de synchronisation en cours de mise à jour…".to_string())?,
        None => Shared::default(),
    };
    let st = app.state::<Store>();
    let (changed, refreshed, close, out) = {
        let mut db = st.db.lock().unwrap();
        let (changed, refreshed, close) = merge(&mut db, &shared);
        if changed {
            st.persist(&db);
        }
        let mut notes = db.notes.clone();
        for n in notes.iter_mut() {
            n.open = false;
            n.group = None;
        }
        let out = Shared { notes, projects: db.projects.clone(), deleted: db.deleted.clone() };
        (changed, refreshed, close, serde_json::to_string(&out).map_err(|e| e.to_string())?)
    };
    st.dirty.store(false, Ordering::SeqCst);
    if raw.as_deref() != Some(out.as_str()) {
        let tmp = folder.join(format!("{FILE}.tmp"));
        fs::write(&tmp, &out).map_err(|e| format!("Écriture impossible : {e}"))?;
        fs::rename(&tmp, &path).map_err(|e| format!("Écriture impossible : {e}"))?;
    }
    let ss = app.state::<SyncState>();
    *ss.seen.lock().unwrap() = fs::metadata(&path).and_then(|m| m.modified()).ok();
    *ss.last.lock().unwrap() = now();
    if changed {
        for id in close {
            if let Some(w) = app.get_webview_window(&format!("note-{id}")) {
                let _ = w.close();
            }
        }
        for id in refreshed {
            let _ = app.emit_to(format!("note-{id}").as_str(), "note-remote", ());
        }
        let _ = app.emit("notes-changed", ());
        let _ = app.emit("note-external", ());
    }
    Ok(())
}

pub fn sync_loop(app: AppHandle) {
    std::thread::spawn(move || loop {
        let dir = app.state::<Store>().db.lock().unwrap().settings.sync_dir.clone();
        if !dir.is_empty() {
            let ss = app.state::<SyncState>();
            let mtime = fs::metadata(PathBuf::from(&dir).join(FILE)).and_then(|m| m.modified()).ok();
            let remote_changed = mtime != *ss.seen.lock().unwrap();
            if remote_changed || app.state::<Store>().dirty.load(Ordering::SeqCst) {
                let r = run_once(&app, &dir);
                let mut e = ss.error.lock().unwrap();
                if *e != r.clone().err() {
                    *e = r.err();
                    let _ = app.emit("sync-changed", ());
                }
            }
        }
        std::thread::sleep(Duration::from_secs(3));
    });
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncInfo {
    dir: String,
    onedrive: Option<String>,
    last: i64,
    error: Option<String>,
    cloud: String,
}

#[tauri::command]
pub fn sync_info(app: AppHandle) -> SyncInfo {
    let ss = app.state::<SyncState>();
    let last = *ss.last.lock().unwrap();
    let error = ss.error.lock().unwrap().clone();
    let dir = app.state::<Store>().db.lock().unwrap().settings.sync_dir.clone();
    let cloud = if dir.is_empty() { String::new() } else { cloud_state(&dir) };
    SyncInfo { dir, onedrive: onedrive(), last, error, cloud }
}

/// Active (dossier donné) ou arrête (chaîne vide) la synchronisation, puis synchronise tout de suite.
#[tauri::command]
pub fn set_sync_dir(app: AppHandle, dir: String) -> Result<SyncInfo, String> {
    let dir = dir.trim().to_string();
    if !dir.is_empty() {
        fs::create_dir_all(&dir).map_err(|_| "Impossible de créer ce dossier.".to_string())?;
    }
    {
        let st = app.state::<Store>();
        let mut db = st.db.lock().unwrap();
        db.settings.sync_dir = dir.clone();
        st.persist(&db);
    }
    let ss = app.state::<SyncState>();
    *ss.error.lock().unwrap() = None;
    *ss.seen.lock().unwrap() = None;
    if !dir.is_empty() {
        if let Err(e) = run_once(&app, &dir) {
            *ss.error.lock().unwrap() = Some(e);
        }
    }
    Ok(sync_info(app))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(id: &str, content: &str, updated: i64) -> Note {
        Note { id: id.into(), content: content.into(), updated, ..Default::default() }
    }

    #[test]
    fn deux_pc() {
        // PC A : une note partagée ouverte à gauche, une note qui sera supprimée sur B
        let mut a = Db::default();
        let mut shared_a = note("n1", "v1", 100);
        shared_a.x = 10.0;
        shared_a.open = true;
        a.notes.push(shared_a);
        a.notes.push(note("n2", "à supprimer", 100));
        a.projects.push(Project { id: "p1".into(), name: "Perso".into(), color: "x".into() });

        // PC B (fichier partagé) : n1 modifiée plus tard ailleurs sur l'écran, n2 supprimée, n3 nouvelle, p1 supprimé
        let mut remote_n1 = note("n1", "v2 depuis B", 200);
        remote_n1.x = 999.0;
        let sh = Shared {
            notes: vec![remote_n1, note("n3", "nouvelle de B", 150)],
            projects: vec![Project { id: "p2".into(), name: "Boulot".into(), color: "y".into() }],
            deleted: vec![Tomb { id: "n2".into(), at: 300 }, Tomb { id: "p:p1".into(), at: now() }],
        };
        let (changed, refreshed, close) = merge(&mut a, &sh);
        assert!(changed);
        let n1 = a.notes.iter().find(|n| n.id == "n1").unwrap();
        assert_eq!(n1.content, "v2 depuis B");
        assert_eq!(n1.x, 10.0, "la position reste propre au PC");
        assert!(n1.open);
        assert_eq!(refreshed, vec!["n1".to_string()]);
        assert!(a.notes.iter().all(|n| n.id != "n2"));
        assert_eq!(close, vec!["n2".to_string()]);
        let n3 = a.notes.iter().find(|n| n.id == "n3").unwrap();
        assert!(!n3.open);
        assert_eq!(a.projects.len(), 1);
        assert_eq!(a.projects[0].id, "p2");

        // Une version plus ancienne ne doit jamais écraser la récente
        let old = Shared { notes: vec![note("n1", "vieux", 50)], ..Default::default() };
        let (changed, _, _) = merge(&mut a, &old);
        assert!(!changed);
        assert_eq!(a.notes.iter().find(|n| n.id == "n1").unwrap().content, "v2 depuis B");

        // Une note modifiée APRÈS sa suppression ailleurs survit
        let mut b = Db::default();
        b.notes.push(note("n4", "édité après", 500));
        let sh = Shared { deleted: vec![Tomb { id: "n4".into(), at: 400 }], ..Default::default() };
        merge(&mut b, &sh);
        assert_eq!(b.notes.len(), 1);

        // Mise à la corbeille sur B -> fermée sur A
        let mut c = Db::default();
        let mut open = note("n5", "x", 100);
        open.open = true;
        c.notes.push(open);
        let mut trashed = note("n5", "x", 200);
        trashed.trashed = true;
        let (_, refreshed, close) = merge(&mut c, &Shared { notes: vec![trashed], ..Default::default() });
        assert!(c.notes[0].trashed && !c.notes[0].open);
        assert_eq!(close, vec!["n5".to_string()]);
        assert!(refreshed.is_empty());
    }
}
