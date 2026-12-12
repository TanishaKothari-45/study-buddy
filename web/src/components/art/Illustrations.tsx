/* Small line-art scenes in the app's own colours (they read the theme
   variables, so dark mode works). Motion lives in globals.css under
   "Illustrations": it only runs on hover, drag or a parent's data-state,
   never on its own, and stops when the phone asks for less motion. */

const ink = "hsl(var(--text))";
const paper = "hsl(var(--card))";
const rule = "hsl(var(--card-border))";
const accent = "hsl(var(--accent))";
const red = "hsl(var(--danger))";
const amber = "hsl(var(--warning))";

function Spark({ x, y, s = 1, fill = accent, n = 0 }: { x: number; y: number; s?: number; fill?: string; n?: number }) {
    // Position on the outer group; the inner path twinkles around its own centre.
    return (
        <g transform={`translate(${x} ${y}) scale(${s})`}>
            <path
                className="ev-art-spark"
                style={{ ["--n" as string]: n }}
                d="M0 -7 L1.8 -1.8 L7 0 L1.8 1.8 L0 7 L-1.8 1.8 L-7 0 L-1.8 -1.8Z"
                fill={fill}
            />
        </g>
    );
}

/** An answer sheet with a red-pen tick and an orange pen. For the upload area. */
export function AnswerSheetArt({ className }: { className?: string }) {
    return (
        <svg viewBox="0 0 160 110" className={className} aria-hidden fill="none">
            <ellipse cx="80" cy="102" rx="52" ry="5" fill={rule} opacity=".6" />
            <g className="ev-art-sheet" style={{ transformOrigin: "70px 90px" }}>
                <g transform="rotate(-5 70 55)">
                    <rect x="38" y="10" width="64" height="84" rx="6" fill={paper} stroke={ink} strokeWidth="2" />
                    <path d="M47 18v68" stroke={red} strokeWidth="1" opacity=".5" />
                    <path d="M52 26h38M52 36h42M52 46h30M52 56h40M52 66h26" stroke={rule} strokeWidth="3" strokeLinecap="round" />
                    <path className="ev-art-tick" d="M74 74l6 6 12-14" stroke={red} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                </g>
            </g>
            <g className="ev-art-pen" style={{ transformOrigin: "118px 84px" }}>
                <g transform="rotate(32 118 60)">
                    <rect x="112" y="22" width="11" height="52" rx="3" fill={accent} stroke={ink} strokeWidth="2" />
                    <path d="M112 30h11" stroke={ink} strokeWidth="2" />
                    <path d="M112 74l5.5 12 5.5-12z" fill={paper} stroke={ink} strokeWidth="2" strokeLinejoin="round" />
                </g>
            </g>
            <Spark x={22} y={30} n={0} />
            <Spark x={136} y={16} s={0.7} fill={amber} n={1} />
            <Spark x={28} y={78} s={0.55} fill={amber} n={2} />
            <circle className="ev-art-spark" style={{ ["--n" as string]: 3 }} cx="14" cy="54" r="2.5" fill={accent} />
        </svg>
    );
}

/** A small stack of checked copies with a bookmark. For empty "My answers". */
export function EmptyStackArt({ className }: { className?: string }) {
    return (
        <svg viewBox="0 0 160 110" className={className} aria-hidden fill="none">
            <ellipse cx="80" cy="102" rx="56" ry="5" fill={rule} opacity=".6" />
            <rect x="40" y="70" width="84" height="22" rx="4" fill={paper} stroke={ink} strokeWidth="2" transform="rotate(3 82 81)" />
            <rect x="36" y="52" width="88" height="22" rx="4" fill={paper} stroke={ink} strokeWidth="2" transform="rotate(-3 80 63)" />
            <g className="ev-art-sheet" style={{ transformOrigin: "80px 50px" }}>
                <rect x="44" y="14" width="72" height="40" rx="5" fill={paper} stroke={ink} strokeWidth="2" />
                <path d="M54 26h36M54 36h44M54 46h22" stroke={rule} strokeWidth="3" strokeLinecap="round" />
                <path d="M100 14v18l5-4 5 4V14" fill={accent} stroke={ink} strokeWidth="2" strokeLinejoin="round" />
            </g>
            <Spark x={26} y={28} n={0} />
            <Spark x={138} y={44} s={0.7} fill={amber} n={1} />
        </svg>
    );
}
