import { useEffect, useId, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api } from "./api";

export type Mood = "idle" | "happy" | "sleepy";
export type Kind = "plumo" | "chat" | "renard" | "hibou" | "nuage";

export const KINDS: { id: Kind; label: string }[] = [
  { id: "plumo", label: "Plumo" },
  { id: "chat", label: "Chat" },
  { id: "renard", label: "Renard" },
  { id: "hibou", label: "Hibou" },
  { id: "nuage", label: "Nuage" },
];

/** [clair, foncé, accent (houppe, oreilles, ventre)] */
export const HUES: Record<string, { label: string; c: [string, string, string] }> = {
  violet: { label: "Violet", c: ["#a497ff", "#5b4ee8", "#c9c2ff"] },
  corail: { label: "Corail", c: ["#ffb199", "#f2575b", "#ffd2c4"] },
  menthe: { label: "Menthe", c: ["#8ee6c4", "#1f9f86", "#c4f3e1"] },
  ciel: { label: "Ciel", c: ["#9fd3ff", "#3b7ff0", "#cfe8ff"] },
  soleil: { label: "Soleil", c: ["#ffd66b", "#f08c0a", "#ffeab0"] },
  rose: { label: "Rose", c: ["#ffb3d9", "#e0508f", "#ffd6ea"] },
  ardoise: { label: "Ardoise", c: ["#a8b3c7", "#4b5870", "#d3d9e4"] },
};

export type Avatar = { kind: Kind; hue: string; name: string };
const DEFAULT: Avatar = { kind: "plumo", hue: "violet", name: "Plumo" };

let cache: Avatar = DEFAULT;
const fromSettings = (s: { avatar?: string; avatarColor?: string; avatarName?: string }): Avatar => ({
  kind: (KINDS.some((k) => k.id === s.avatar) ? s.avatar : "plumo") as Kind,
  hue: s.avatarColor && HUES[s.avatarColor] ? s.avatarColor : "violet",
  name: s.avatarName?.trim() || "Plumo",
});

/** Le compagnon choisi dans les réglages, mis à jour en direct dans toutes les fenêtres. */
export function useAvatar(): Avatar {
  const [a, setA] = useState(cache);
  useEffect(() => {
    const load = () => api.settings().then((s) => { cache = fromSettings(s); setA(cache); });
    load();
    const u = listen("settings-changed", load);
    return () => { u.then((f) => f()); };
  }, []);
  return a;
}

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

const INK = "#201936";
const WHITE = "#fffdf9";
const BEAK = "#ffd079";

type BodyProps = { kind: Kind; dark: string; accent: string; fill: string };

function Body({ kind, dark, accent, fill }: BodyProps) {
  switch (kind) {
    case "plumo":
      return <>
        <g className="m-tuft">
          <path d="M56 30C49 21 49 12 54 7c1 6 4 9 7 11 4-7 11-10 19-9-5 4-9 10-10 18z" fill={dark} />
          <path d="M58 25c-4-4-5-8-4-12 2 4 5 7 8 8 3-5 8-8 13-9-4 4-6 8-7 12z" fill={accent} />
        </g>
        <path d="M39 95c-5 0-10 4-10 8 0 3 3 5 7 5h9c4 0 6-2 6-5 0-4-6-8-12-8Zm42 0c-6 0-12 4-12 8 0 3 2 5 6 5h9c4 0 7-2 7-5 0-4-5-8-10-8Z" fill={BEAK} />
        <path d="M60 22c25 0 43 20 43 49 0 23-16 34-43 34S17 94 17 71c0-29 18-49 43-49Z" fill={fill} />
        <path d="M27 67c-7-2-13 3-13 11 0 9 9 16 18 15 5-1 6-5 3-9-4-5-7-11-8-17Zm66 0c7-2 13 3 13 11 0 9-9 16-18 15-5-1-6-5-3-9 4-5 7-11 8-17Z" fill={dark} />
        <path d="M27 75c-3-1-6 1-7 4m73-4c3-1 6 1 7 4" stroke={accent} strokeWidth="2.5" strokeLinecap="round" fill="none" opacity=".65" />
        <path d="M33 44c5-7 12-11 20-12" stroke={WHITE} strokeWidth="3" strokeLinecap="round" fill="none" opacity=".45" />
      </>;
    case "chat":
      return <>
        <path d="M16 57 14 25c0-5 4-7 8-4l22 16c10-3 22-3 32 0l22-16c4-3 8-1 8 4l-2 32c5 7 8 15 8 23 0 18-21 27-52 27S8 98 8 80c0-8 3-16 8-23Z" fill={fill} />
        <path d="m23 29 15 12c-5 2-10 5-13 9zm74 0L82 41c5 2 10 5 13 9z" fill={accent} />
        <path d="M43 44c5-2 10-3 15-3" stroke={WHITE} strokeWidth="3" strokeLinecap="round" fill="none" opacity=".45" />
        <path d="m12 74 15 3M12 86l15-3m81-9-15 3m15 9-15-3" stroke={INK} strokeWidth="2.7" strokeLinecap="round" opacity=".65" />
      </>;
    case "renard":
      return <>
        <path d="M20 53 24 11c0-3 3-4 5-2l28 22h6L91 9c2-2 5-1 5 2l4 42c7 7 12 15 15 24-11 2-19 6-27 13-10 9-17 17-28 17s-18-8-28-17c-8-7-16-11-27-13 3-9 8-17 15-24Z" fill={fill} />
        <path d="m30 18 18 16c-7 2-13 6-19 11zm60 0L72 34c7 2 13 6 19 11z" fill={INK} opacity=".68" />
        <path d="M8 77c12-6 23-6 33-1 7 4 13 1 19-7 6 8 12 11 19 7 10-5 21-5 33 1-10 3-17 7-24 13-10 9-17 17-28 17s-18-8-28-17c-7-6-14-10-24-13Z" fill={WHITE} />
        <path d="M38 43c5-4 11-6 17-7" stroke={WHITE} strokeWidth="3" strokeLinecap="round" fill="none" opacity=".45" />
      </>;
    case "hibou":
      return <>
        <path d="M33 98c-5 1-8 4-8 7 0 2 2 3 5 3h13c3 0 5-1 5-4 0-4-9-7-15-6Zm54 0c5 1 8 4 8 7 0 2-2 3-5 3H77c-3 0-5-1-5-4 0-4 9-7 15-6Z" fill={BEAK} />
        <path d="M21 45 18 22c0-3 3-5 6-3l19 11c10-4 24-4 34 0l19-11c3-2 6 0 6 3l-3 23c5 8 8 17 8 27 0 23-19 34-47 34S13 95 13 72c0-10 3-19 8-27Z" fill={fill} />
        <path d="M25 29l11 6-9 6zm70 0-11 6 9 6z" fill={accent} />
        <path d="M29 70c-10-4-17 3-16 12 1 9 9 16 21 18 3 0 5-3 3-6-5-7-8-16-8-24Zm62 0c10-4 17 3 16 12-1 9-9 16-21 18-3 0-5-3-3-6 5-7 8-16 8-24Z" fill={dark} />
        <path d="M60 77c11 0 20 8 20 17 0 6-9 10-20 10s-20-4-20-10c0-9 9-17 20-17Z" fill={accent} />
        <path d="M49 89q4 5 8 0m6 0q4 5 8 0m-15 7q4 5 8 0" fill="none" stroke={dark} strokeWidth="2.2" strokeLinecap="round" opacity=".7" />
        <path d="M60 46c-11-13-34-10-37 8-3 17 17 27 37 19 20 8 40-2 37-19-3-18-26-21-37-8Z" fill={WHITE} />
      </>;
    case "nuage":
      return <>
        <path d="M24 103C12 103 5 95 5 84c0-11 8-20 19-22 0-19 14-34 32-34 13 0 23 6 28 18 14-1 25 10 25 23 5 4 8 9 8 16 0 10-8 18-19 18Z" fill={fill} />
        <path d="M33 52c4-8 11-13 19-14M14 79c2-4 5-7 10-8m66-16c5 1 9 4 11 8" fill="none" stroke={WHITE} strokeWidth="3" strokeLinecap="round" opacity=".5" />
      </>;
  }
}

function Mouth({ kind, mood }: { kind: Kind; mood: Mood }) {
  if (kind === "plumo" || kind === "hibou") {
    const beak = kind === "hibou"
      ? "M52 68q8-10 16 0l-6 7q-2 2-4 0Z"
      : "M50 72q10-11 20 0-10 8-20 0Z";
    return <g transform={kind === "hibou" ? undefined : "translate(0 1)"}>
      {mood === "happy" && <>
        <path d={kind === "hibou" ? "M51 67q9-4 18 0-2 15-9 15t-9-15Z" : "M49 71q11-3 22 0-2 16-11 16T49 71Z"} fill={INK} />
        <path d={kind === "hibou" ? "M57 78q3-4 6 0-3 2-6 0Z" : "M54 81q6-5 12 0-6 5-12 0Z"} fill="#ff9b9e" />
      </>}
      <path d={mood === "happy" ? (
        kind === "hibou" ? "M51 67q9-10 18 0-9 6-18 0Z" : "M49 71q11-11 22 0-11 6-22 0Z"
      ) : beak} fill={BEAK} stroke={kind === "hibou" ? "#b77732" : "#b85d45"} strokeWidth="1.5" strokeLinejoin="round" />
    </g>;
  }

  if (kind === "chat" || kind === "renard") {
    const noseY = kind === "chat" ? 73 : 81;
    return <g transform={`translate(60 ${noseY})`}>
      {mood === "happy" ? <>
        <path d="M-11 5q5 3 11-1 6 4 11 1C9 13 5 17 0 17s-9-4-11-12Z" fill={INK} />
        <path d="M-5 13q5-4 10 0-5 4-10 0Z" fill="#ff9b9e" />
      </> : <path d="M0 1v4m-9 2c2 2 6 2 9-2 3 4 7 4 9 2" fill="none" stroke={INK} strokeWidth="2.7" strokeLinecap="round" />}
      <path d="M-5-3q5-2 10 0 2 2-3 6-2 2-4 0-5-4-3-6Z" fill={INK} />
    </g>;
  }

  return mood === "happy" ? <>
    <path d="M48 75q12 4 24 0c-1 10-6 15-12 15s-11-5-12-15Z" fill={INK} />
    <path d="M54 85q6-5 12 0-6 5-12 0Z" fill="#ff9b9e" />
  </> : <path d="M52 77q8 8 16 0" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" />;
}

/** Le compagnon dessiné, également utilisé dans le sélecteur. */
export function AvatarArt({ mood = "idle", size = 64, avatar }: { mood?: Mood; size?: number; avatar: Avatar }) {
  const grad = "m-body-" + useId().replace(/:/g, "");
  const [light, dark, accent] = HUES[avatar.hue]?.c ?? HUES.violet.c;
  const { kind } = avatar;
  const eyeY = kind === "hibou" ? 56 : kind === "renard" ? 60 : 59;
  const blushX = kind === "chat" ? 34 : 31;

  return (
    <svg viewBox="0 0 120 120" width={size} height={size}>
      <defs>
        <linearGradient id={grad} x1="20%" y1="0%" x2="75%" y2="100%">
          <stop offset="0%" stopColor={light} />
          <stop offset="100%" stopColor={dark} />
        </linearGradient>
      </defs>
      <ellipse cx="60" cy="112" rx="33" ry="3.5" fill={INK} opacity=".14" className="m-shadow" />
      <Body kind={kind} dark={dark} accent={accent} fill={`url(#${grad})`} />
      {kind !== "renard" && <g fill="#ffb5ce" opacity=".78">
        <ellipse cx={blushX} cy={eyeY + 13} rx="6" ry="3.3" />
        <ellipse cx={120 - blushX} cy={eyeY + 13} rx="6" ry="3.3" />
      </g>}
      {mood === "idle" ? (
        <g className="m-eyes" fill={INK}>
          <ellipse cx="44" cy={eyeY} rx="5.6" ry="7.5" />
          <ellipse cx="76" cy={eyeY} rx="5.6" ry="7.5" />
          <circle cx="42.5" cy={eyeY - 2.5} r="1.8" fill={WHITE} />
          <circle cx="74.5" cy={eyeY - 2.5} r="1.8" fill={WHITE} />
        </g>
      ) : (
        <g transform={`translate(0 ${eyeY})`} stroke={INK} strokeWidth="3.6" strokeLinecap="round" fill="none">
          {mood === "happy"
            ? <path d="M37 2q7-10 14 0m18 0q7-10 14 0" />
            : <path d="M37-1q7 6 14 0m18 0q7 6 14 0" />}
        </g>
      )}
      <Mouth kind={kind} mood={mood} />
      {mood === "sleepy" && <text x="104" y="52" className="m-z" fill={dark} fontFamily="system-ui, sans-serif" fontSize="18" fontWeight="800">z</text>}
    </svg>
  );
}
/** Le compagnon (Plumo par défaut). Clic : une astuce, ou l'action donnée. */
export default function Mascot({ mood, size = 64, onPoke }: { mood: Mood; size?: number; onPoke?: () => void }) {
  const avatar = useAvatar();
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

  return (
    <div className="mascot-wrap">
      <button className={`mascot ${mood} ${hop ? "hop" : ""}`} onClick={poke} title={`${avatar.name} — clique pour une astuce`} style={{ width: size, height: size }}>
        <AvatarArt mood={mood} size={size} avatar={avatar} />
      </button>
      {say && <div className="bubble" key={tip}>{TIPS[tip]}</div>}
    </div>
  );
}
