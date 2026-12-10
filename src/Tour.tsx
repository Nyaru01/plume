import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Plus, Search, Magnet, Pin, FolderKanban, ShieldCheck, Keyboard, Image as ImageIcon } from "lucide-react";
import Mascot from "./Mascot";
import { PlumoIcon } from "./Ai";

type Step = { title: string; text: React.ReactNode; art: React.ReactNode };

const K = ({ children }: { children: React.ReactNode }) => <kbd className="tk">{children}</kbd>;

/* petites illustrations en CSS, animées */
const ArtNote = ({ title, lines, checks }: { title?: string; lines?: string[]; checks?: [string, boolean][] }) => (
  <div className="ta-note">
    <div className="ta-bar"><i /><span /></div>
    {title && <b>{title}</b>}
    {lines?.map((l) => <p key={l}>{l}</p>)}
    {checks?.map(([l, on], i) => <div key={l} className={`ta-chk ${on ? "on" : ""}`} style={{ animationDelay: `${0.5 + i * 0.35}s` }}><i />{l}</div>)}
  </div>
);

const STEPS: Step[] = [
  {
    title: "Bienvenue dans Plume !",
    text: <>Des post-it sur ton bureau Windows, qui se sauvegardent tout seuls. Voici l'essentiel en <b>1 minute</b>.</>,
    art: <div className="ta-hello"><Mascot mood="happy" size={110} onPoke={() => {}} /></div>,
  },
  {
    title: "Une note, où que tu sois",
    text: <>Appuie sur <K>Ctrl</K>+<K>Alt</K>+<K>N</K> depuis n'importe quel logiciel : une note apparaît sous ta souris. Tu peux aussi cliquer sur Plumo ou sur le <b>+</b> d'une note.</>,
    art: <div className="ta-keys"><span>Ctrl</span><span>Alt</span><span className="hit">N</span><div className="ta-pop"><ArtNote lines={["Penser à…"]} /></div></div>,
  },
  {
    title: "Écris, coche, illustre",
    text: <><K>Ctrl</K>+<K>1</K> ajoute une case à cocher, <K>Ctrl</K>+<K>T</K> un titre. Colle ou glisse une image directement dans la note. Tout est enregistré à chaque lettre.</>,
    art: <div className="ta-row"><ArtNote title="Courses" checks={[["Pain et œufs", true], ["Cadeau pour Julie", true], ["Appeler le plombier", false]]} /><div className="ta-badge"><ImageIcon size={18} /></div></div>,
  },
  {
    title: "Organise ton bureau",
    text: <>Attrape une note par sa barre pour la déplacer. <b>Double-clic</b> sur la barre pour la replier, <Pin size={13} className="ti" /> pour la garder au premier plan. Rapproche deux notes : elles s'<b>aimantent</b> <Magnet size={13} className="ti" /> et bougent ensemble (survole l'aimant pour les détacher).</>,
    art: <div className="ta-magnet"><div className="ta-mini a" /><div className="ta-mini b" /></div>,
  },
  {
    title: "Retrouve tout en une seconde",
    text: <><K>Ctrl</K>+<K>Alt</K>+<K>K</K> ou un clic sur la plume près de l'horloge ouvre <b>toutes tes notes</b> : recherche, tri par date, projets <FolderKanban size={13} className="ti" /> (glisse une note sur un projet), archives et corbeille.</>,
    art: <div className="ta-hub"><div className="ta-search"><Search size={13} /> courses|</div><div className="ta-cards"><i /><i className="hl" /><i /><i /></div></div>,
  },
  {
    title: "Plumo t'aide à écrire",
    text: <>Clique sur <PlumoIcon size={13} /> en bas d'une note : corriger l'orthographe, résumer, transformer en checklist, traduire… L'IA tourne <b>sur ton PC</b>, gratuitement (à activer une fois dans les réglages).</>,
    art: <div className="ta-ai"><div className="ta-typed">Les enfants <s>on</s> <b>ont</b> piscine <s>a</s> <b>à</b> 17h</div><div className="ta-plumo"><Mascot mood="idle" size={58} onPoke={() => {}} /></div></div>,
  },
  {
    title: "Rien à perdre",
    text: <>Plume sauvegarde tout seul et garde une copie de sécurité par jour. Pour changer de PC : <b>Réglages → Exporter mes notes</b>, puis Importer sur l'autre PC. Les mises à jour arrivent en un clic.</>,
    art: <div className="ta-safe"><ShieldCheck size={64} strokeWidth={1.5} /></div>,
  },
];

export default function Tour({ onClose }: { onClose: (createNote: boolean) => void }) {
  const [i, setI] = useState(0);
  const last = i === STEPS.length - 1;
  const s = STEPS[i];
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === "Enter") last ? onClose(true) : setI(i + 1);
      else if (e.key === "ArrowLeft" && i > 0) setI(i - 1);
      else if (e.key === "Escape") onClose(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [i, last]);

  return (
    <div className="tour-back" onMouseDown={(e) => e.target === e.currentTarget && onClose(false)}>
      <div className="tour" role="dialog" aria-label="Visite guidée">
        <div className="tour-art" key={i}>{s.art}</div>
        <div className="tour-body">
          <div className="tour-step">Étape {i + 1} sur {STEPS.length}</div>
          <h2 key={"t" + i}>{s.title}</h2>
          <p key={"p" + i}>{s.text}</p>
        </div>
        <div className="tour-foot">
          <div className="tour-dots">
            {STEPS.map((_, k) => <button key={k} className={k === i ? "on" : k < i ? "done" : ""} onClick={() => setI(k)} aria-label={`Étape ${k + 1}`} />)}
          </div>
          <div className="tour-btns">
            {last && <button className="tour-skip" onClick={() => onClose(false)}>Terminer</button>}
            {i === 0 ? <button className="tour-skip" onClick={() => onClose(false)}>Passer</button>
              : <button className="tour-prev" onClick={() => setI(i - 1)}><ArrowLeft size={15} /></button>}
            {last
              ? <button className="tour-next" onClick={() => onClose(true)}><Plus size={15} /> Créer ma première note</button>
              : <button className="tour-next" onClick={() => setI(i + 1)}>{i === 0 ? "C'est parti" : "Suivant"} <ArrowRight size={15} /></button>}
          </div>
        </div>
        <div className="tour-kbd"><Keyboard size={12} /> ← → pour naviguer · Échap pour fermer</div>
      </div>
    </div>
  );
}
