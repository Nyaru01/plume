import { useEffect, useState } from "react";

export type Mood = "idle" | "happy" | "sleepy";

export const TIPS = [
  "Ctrl+Alt+N crée une note où que tu sois.",
  "Approche deux notes : elles s'aimantent et bougent ensemble.",
  "Ctrl+1 ajoute une case à cocher.",
  "Le mode fantôme rend une note discrète tant que tu ne la survoles pas.",
  "Ctrl+Maj+↑ replie toutes tes notes d'un coup.",
  "Range tes notes par projet, puis n'affiche que celui sur lequel tu bosses.",
  "Écris #idée dans une note pour la retrouver par tag.",
  "Ctrl+Maj+T rouvre la dernière note fermée.",
];

/** Plumo, the little feather-tuft mascot. Click it for a tip. */
export default function Mascot({ mood, size = 64, onPoke }: { mood: Mood; size?: number; onPoke?: () => void }) {
  const [tip, setTip] = useState(() => Math.floor(Math.random() * TIPS.length));
  const [hop, setHop] = useState(false);
  const [say, setSay] = useState(!onPoke);
  useEffect(() => { const t = setTimeout(() => setSay(false), 7000); return () => clearTimeout(t); }, [tip]);

  const poke = () => {
    setHop(true);
    setTimeout(() => setHop(false), 500);
    if (onPoke) { onPoke(); return; }
    setTip((t) => (t + 1) % TIPS.length);
    setSay(true);
  };

  const eyes = mood === "sleepy"
    ? <><path d="M38 52q6 4 12 0" /><path d="M70 52q6 4 12 0" /></>
    : mood === "happy"
      ? <><path d="M38 54q6-8 12 0" /><path d="M70 54q6-8 12 0" /></>
      : <g className="m-eyes"><ellipse cx="44" cy="52" rx="4.6" ry="6" /><ellipse cx="76" cy="52" rx="4.6" ry="6" /></g>;

  return (
    <div className="mascot-wrap">
      <button className={`mascot ${mood} ${hop ? "hop" : ""}`} onClick={poke} title="Plumo — clique pour une astuce" style={{ width: size, height: size }}>
        <svg viewBox="0 0 120 120" width={size} height={size}>
          <defs>
            <linearGradient id="m-body" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#a497ff" /><stop offset="1" stopColor="#5b4ee8" /></linearGradient>
          </defs>
          <path className="m-tuft" d="M60 22C58 8 70 2 80 6c-8 2-12 8-12 16" fill="#c9c2ff" />
          <path className="m-tuft" d="M56 22c-6-10-2-18 4-20-2 6 0 12 4 18" fill="#b3a9ff" />
          <ellipse cx="60" cy="112" rx="30" ry="4" fill="rgba(0,0,0,.12)" className="m-shadow" />
          <path d="M60 20c28 0 46 22 46 50 0 24-20 38-46 38S14 94 14 70c0-28 18-50 46-50z" fill="url(#m-body)" />
          <ellipse cx="46" cy="40" rx="14" ry="8" fill="#fff" opacity=".18" transform="rotate(-20 46 40)" />
          <g fill="#1e1b4b" stroke="#1e1b4b" strokeWidth="3.4" strokeLinecap="round">{eyes}</g>
          <ellipse cx="34" cy="68" rx="7" ry="4" fill="#ff9ec7" opacity=".55" />
          <ellipse cx="86" cy="68" rx="7" ry="4" fill="#ff9ec7" opacity=".55" />
          {mood === "happy"
            ? <path d="M50 70q10 12 20 0z" fill="#1e1b4b" />
            : <path d="M52 70q8 6 16 0" stroke="#1e1b4b" strokeWidth="3.2" fill="none" strokeLinecap="round" />}
          {mood === "sleepy" && <text x="92" y="30" className="m-z" fill="#a497ff" fontSize="16" fontWeight="700">z</text>}
        </svg>
      </button>
      {say && <div className="bubble" key={tip}>{TIPS[tip]}</div>}
    </div>
  );
}
