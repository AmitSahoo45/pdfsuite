import type { CSSProperties, ReactNode } from 'react';

import type { ToolId } from '@/types/tool';

/** Small page drawings that act out what a tool does when their host is hovered or focused. */

interface Pose {
    x?: number;
    y?: number;
    r?: number;
    s?: number;
    sx?: number;
    sy?: number;
    o?: number;
}

const poseVars = (prefix: 'f' | 't', pose: Pose = {}): Record<string, string | number> => ({
    [`--${prefix}x`]: `${pose.x ?? 0}px`,
    [`--${prefix}y`]: `${pose.y ?? 0}px`,
    [`--${prefix}r`]: `${pose.r ?? 0}deg`,
    [`--${prefix}sx`]: pose.sx ?? pose.s ?? 1,
    [`--${prefix}sy`]: pose.sy ?? pose.s ?? 1,
    [`--${prefix}o`]: pose.o ?? 1,
});

const Part = ({ from, to, origin, children }: { from?: Pose; to?: Pose; origin?: string; children: ReactNode }) => (
    <g
        className="glyph-part"
        style={{ ...poseVars('f', from), ...poseVars('t', to), ...(origin ? { '--o': origin } : {}) } as CSSProperties}
    >
        {children}
    </g>
);

const SHEET = 'var(--glyph-sheet)';
const INK = 'var(--glyph-ink)';
const TINT = 'var(--glyph-tint)';
/** For lines beside the sheet. In the dark theme the ink would not be seen there. */
const LINE = 'var(--glyph-line)';
const W = 2.6;
/** For dark shapes beside the sheet. On the dark theme they would sink into a menu or a sheet without this rim. */
const RIM = 'dark:stroke-(--glyph-line)';

const Sheet = ({ x, y, w = 42, h = 54, fold = 11, fill = SHEET }: { x: number; y: number; w?: number; h?: number; fold?: number; fill?: string }) => (
    <g>
        <path
            d={`M${x} ${y}h${w - fold}l${fold} ${fold}v${h - fold}h${-w}z`}
            fill={fill}
            stroke={INK}
            strokeWidth={W}
            strokeLinejoin="round"
        />
        <path d={`M${x + w - fold} ${y}v${fold}h${fold}z`} fill={INK} stroke={INK} strokeWidth={W} strokeLinejoin="round" />
    </g>
);

/** Text lines: each entry is a length. */
const Lines = ({ x, y, lengths, gap = 8, color = INK }: { x: number; y: number; lengths: number[]; gap?: number; color?: string }) => (
    <g stroke={color} strokeWidth={W} strokeLinecap="round">
        {lengths.map((length, index) => (
            <path key={index} d={`M${x} ${y + (index * gap)}h${length}`} />
        ))}
    </g>
);

/** A line that runs over the edge of the sheet. In the dark theme a light one lies under it, so it shows on both sides. */
const EdgeLine = ({ d, width = W }: { d: string; width?: number }) => (
    <g fill="none" strokeLinecap="round">
        <path d={d} stroke={LINE} strokeWidth={width + 4.4} className="hidden dark:inline" />
        <path d={d} stroke={INK} strokeWidth={width} />
    </g>
);

const Letter = ({ x, y, children, size = 22, color = SHEET }: { x: number; y: number; children: string; size?: number; color?: string }) => (
    <text
        x={x}
        y={y}
        fill={color}
        fontSize={size}
        textAnchor="middle"
        style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontVariationSettings: "'wdth' 112" }}
    >
        {children}
    </text>
);

const Block = ({ x, y, letter, w = 36, h = 42 }: { x: number; y: number; letter: string; w?: number; h?: number }) => (
    <g>
        <rect x={x} y={y} width={w} height={h} rx={3} fill={INK} stroke={INK} strokeWidth={W} className={RIM} />
        <Letter x={x + (w / 2)} y={y + (h / 2) + 8}>{letter}</Letter>
    </g>
);

const Photo = ({ x, y }: { x: number; y: number }) => (
    <g>
        <rect x={x} y={y} width={46} height={36} rx={3} fill={SHEET} stroke={INK} strokeWidth={W} />
        <circle cx={x + 33} cy={y + 11} r={4.5} fill={INK} />
        <path d={`M${x + 1} ${y + 32}l14 -16l10 11l7 -7l13 12v1a2 2 0 0 1 -2 2h-40a2 2 0 0 1 -2 -2z`} fill={INK} />
    </g>
);

/** PDF on the left turns into something on the right. */
const TurnInto = ({ children }: { children: ReactNode }) => (
    <>
        <Part from={{ x: -6 }} to={{ x: 8 }}>{children}</Part>
        <Part from={{ x: 0 }} to={{ x: -3 }}>
            <Sheet x={14} y={12} />
            <Lines x={22} y={32} lengths={[26, 26, 26, 16]} />
        </Part>
    </>
);

/** Something on the left becomes a PDF on the right. */
const Become = ({ children }: { children: ReactNode }) => (
    <>
        <Part from={{ x: 0 }} to={{ x: 13, s: 0.96 }}>{children}</Part>
        <Part from={{ x: 0 }} to={{ x: 0, y: -2 }}>
            <Sheet x={54} y={16} />
            <Lines x={62} y={36} lengths={[26, 26, 26, 16]} />
        </Part>
    </>
);

const Padlock = ({ x, y, closing }: { x: number; y: number; closing: boolean }) => {
    // At rest the lock shows how the file ends up; the motion overdoes it a little.
    const from: Pose = closing ? {} : { y: -5, r: 14 };
    const to: Pose = closing ? { y: 3 } : { y: -9, r: 26 };
    return (
        <g>
            <Part from={from} to={to} origin="100% 100%">
                <EdgeLine d={`M${x + 6} ${y + 15}v-7a7 7 0 0 1 14 0v7`} width={3.6} />
            </Part>
            <rect x={x} y={y + 14} width={26} height={21} rx={3} fill={INK} strokeWidth={W} className={RIM} />
            <circle cx={x + 13} cy={y + 23} r={2.8} fill={SHEET} />
            <path d={`M${x + 13} ${y + 24}v5`} stroke={SHEET} strokeWidth={2.4} strokeLinecap="round" />
        </g>
    );
};

const DRAWINGS: Record<ToolId | 'workflows', ReactNode> = {
    merge: (
        <>
            <Part from={{ x: 0 }} to={{ x: 15, y: 1 }}>
                <Sheet x={10} y={20} />
                <Lines x={18} y={40} lengths={[26, 26, 18]} />
            </Part>
            <Part from={{ x: 0 }} to={{ x: -19, y: -2 }}>
                <Sheet x={60} y={14} />
                <Lines x={68} y={34} lengths={[26, 26, 18]} />
            </Part>
        </>
    ),
    split: (
        <>
            <Part from={{ y: -1 }} to={{ x: -9, y: -4, r: -5 }}>
                <path d="M34 14h31l11 11v16h-42z" fill={SHEET} stroke={INK} strokeWidth={W} strokeLinejoin="round" />
                <path d="M65 14v11h11z" fill={INK} stroke={INK} strokeWidth={W} strokeLinejoin="round" />
                <Lines x={42} y={33} lengths={[26]} />
            </Part>
            <path d="M22 46h68" stroke={LINE} strokeWidth={W} strokeDasharray="1 6.5" strokeLinecap="round" />
            <Part from={{ y: 1 }} to={{ x: 9, y: 4, r: 5 }}>
                <path d="M34 51h42v24h-42z" fill={SHEET} stroke={INK} strokeWidth={W} strokeLinejoin="round" />
                <Lines x={42} y={60} lengths={[26, 15]} />
            </Part>
        </>
    ),
    organize: (
        <>
            <Part from={{ x: 0 }} to={{ x: 34 }}>
                <Sheet x={7} y={25} w={29} h={38} fold={8} />
                <Letter x={21} y={53} size={20} color={INK}>2</Letter>
            </Part>
            <Part from={{ x: 0, y: 0 }} to={{ x: -34, y: 0 }}>
                <Sheet x={41} y={25} w={29} h={38} fold={8} />
                <Letter x={55} y={53} size={20} color={INK}>1</Letter>
            </Part>
            <Sheet x={75} y={25} w={29} h={38} fold={8} />
            <Letter x={89} y={53} size={20} color={INK}>3</Letter>
        </>
    ),
    rotate: (
        <>
            <Part from={{ r: -90 }} to={{ r: 0 }}>
                <Sheet x={35} y={17} />
                <Lines x={43} y={37} lengths={[26, 26, 26, 16]} />
            </Part>
            <path d="M89 57a35 35 0 0 1 -14 18" fill="none" stroke={LINE} strokeWidth={W} strokeLinecap="round" />
            <path d="M85 57l5 -3l2 6" fill="none" stroke={LINE} strokeWidth={W} strokeLinecap="round" strokeLinejoin="round" />
        </>
    ),
    crop: (
        <>
            <Sheet x={33} y={13} w={46} h={60} />
            <Part from={{ s: 1 }} to={{ s: 0.86 }}>
                <rect x={41} y={31} width={30} height={34} fill={TINT} />
            </Part>
            <Lines x={46} y={40} lengths={[20, 20, 12]} />
            <Part from={{ x: 0, y: 0 }} to={{ x: 3, y: 3 }}>
                <EdgeLine d="M41 21v10h-20" />
            </Part>
            <Part from={{ x: 0, y: 0 }} to={{ x: -3, y: -3 }}>
                <EdgeLine d="M71 75v-10h20" />
            </Part>
        </>
    ),
    'page-numbers': (
        <>
            <Part from={{ x: 0 }} to={{ x: 12, y: 1, r: 3 }}>
                <Sheet x={42} y={13} />
                <Letter x={74} y={61} size={14} color={INK}>2</Letter>
            </Part>
            <Part from={{ x: 0 }} to={{ x: -9 }}>
                <Sheet x={32} y={19} />
                <Lines x={40} y={38} lengths={[26, 26]} />
                <circle cx={53} cy={61} r={8} fill={INK} />
                <Letter x={53} y={66} size={13}>1</Letter>
            </Part>
        </>
    ),
    compress: (
        <>
            <Part from={{ s: 1 }} to={{ sx: 0.8, sy: 0.62 }}>
                <Sheet x={35} y={17} />
                <Lines x={43} y={37} lengths={[26, 26, 26, 16]} />
            </Part>
            <Part from={{ y: 0 }} to={{ y: 8 }}>
                <path d="M96 12v14m-6 -6l6 6l6 -6" fill="none" stroke={LINE} strokeWidth={W} strokeLinecap="round" strokeLinejoin="round" />
                <path d="M16 12v14m-6 -6l6 6l6 -6" fill="none" stroke={LINE} strokeWidth={W} strokeLinecap="round" strokeLinejoin="round" />
            </Part>
            <Part from={{ y: 0 }} to={{ y: -8 }}>
                <path d="M96 76v-14m-6 6l6 -6l6 6" fill="none" stroke={LINE} strokeWidth={W} strokeLinecap="round" strokeLinejoin="round" />
                <path d="M16 76v-14m-6 6l6 -6l6 6" fill="none" stroke={LINE} strokeWidth={W} strokeLinecap="round" strokeLinejoin="round" />
            </Part>
        </>
    ),
    repair: (
        <>
            <Part from={{ x: -5, r: -5 }} to={{ x: 0, r: 0 }}>
                <path d="M35 17h20l-5 12l8 10l-9 13l5 19h-19z" fill={SHEET} stroke={INK} strokeWidth={W} strokeLinejoin="round" />
                <Lines x={41} y={34} lengths={[8, 12, 7, 9]} />
            </Part>
            <Part from={{ x: 6, y: 2, r: 6 }} to={{ x: 0, r: 0 }}>
                <path d="M55 17h11l11 11v43h-23l-5 -19l9 -13l-8 -10z" fill={SHEET} stroke={INK} strokeWidth={W} strokeLinejoin="round" />
                <path d="M66 17v11h11z" fill={INK} stroke={INK} strokeWidth={W} strokeLinejoin="round" />
                <Lines x={62} y={42} lengths={[8, 8, 8]} />
            </Part>
        </>
    ),
    ocr: (
        <>
            <Sheet x={33} y={13} w={46} h={60} />
            <Part from={{ sx: 0.12 }} to={{ sx: 1 }} origin="0% 50%">
                <rect x={39} y={33} width={34} height={20} fill={TINT} />
            </Part>
            <Letter x={56} y={50} size={20} color={INK}>Aa</Letter>
            <Lines x={41} y={63} lengths={[30]} />
            <g fill="none" stroke={LINE} strokeWidth={W} strokeLinecap="round">
                <path d="M22 36v-7h7M90 36v-7h-7M22 50v7h7M90 50v7h-7" />
            </g>
        </>
    ),
    protect: (
        <>
            <Sheet x={28} y={14} w={44} h={58} />
            <Lines x={36} y={35} lengths={[28, 28, 16, 12]} />
            <Padlock x={60} y={40} closing />
        </>
    ),
    unlock: (
        <>
            <Sheet x={28} y={14} w={44} h={58} />
            <Lines x={36} y={35} lengths={[28, 28, 16, 12]} />
            <Padlock x={60} y={40} closing={false} />
        </>
    ),
    redact: (
        <>
            <Sheet x={33} y={13} w={46} h={60} />
            <Lines x={41} y={33} lengths={[30]} />
            <Part from={{ sx: 0.45 }} to={{ sx: 1 }} origin="0% 50%">
                <rect x={40} y={39} width={32} height={8} fill={INK} />
            </Part>
            <Lines x={41} y={54} lengths={[22]} />
            <Part from={{ sx: 0.3 }} to={{ sx: 1 }} origin="0% 50%">
                <rect x={40} y={60} width={24} height={8} fill={INK} />
            </Part>
        </>
    ),
    'pdf-to-jpg': <TurnInto><Photo x={56} y={32} /></TurnInto>,
    'pdf-to-word': <TurnInto><Block x={60} y={26} letter="W" /></TurnInto>,
    'pdf-to-excel': <TurnInto><Block x={60} y={26} letter="X" /></TurnInto>,
    'pdf-to-powerpoint': <TurnInto><Block x={54} y={30} w={46} h={34} letter="P" /></TurnInto>,
    'pdf-to-markdown': <TurnInto><Block x={60} y={26} letter="#" /></TurnInto>,
    'pdf-to-pdfa': (
        <>
            <Part from={{ y: -4 }} to={{ y: 13 }}>
                <Sheet x={35} y={10} />
                <Letter x={54} y={42} size={20} color={INK}>A</Letter>
            </Part>
            <path d="M20 46h72v28a3 3 0 0 1 -3 3h-66a3 3 0 0 1 -3 -3z" fill={INK} stroke={INK} strokeWidth={W} strokeLinejoin="round" className={RIM} />
            <path d="M46 58h20" stroke={SHEET} strokeWidth={3.6} strokeLinecap="round" />
        </>
    ),
    'jpg-to-pdf': <Become><Photo x={10} y={30} /></Become>,
    'word-to-pdf': <Become><Block x={16} y={26} letter="W" /></Become>,
    'excel-to-pdf': <Become><Block x={16} y={26} letter="X" /></Become>,
    'powerpoint-to-pdf': <Become><Block x={8} y={30} w={46} h={34} letter="P" /></Become>,
    'html-to-pdf': (
        <Become>
            <rect x={8} y={26} width={48} height={40} rx={3} fill={SHEET} stroke={INK} strokeWidth={W} />
            <path d="M8 36h48v-7a3 3 0 0 0 -3 -3h-42a3 3 0 0 0 -3 3z" fill={INK} />
            <path d="M22 45l-5 6l5 6M32 45l5 6l-5 6" fill="none" stroke={INK} strokeWidth={W} strokeLinecap="round" strokeLinejoin="round" />
        </Become>
    ),
    'scan-to-pdf': (
        <>
            <Sheet x={36} y={18} w={40} h={52} />
            <Lines x={44} y={37} lengths={[24, 24, 24, 14]} />
            <g fill="none" stroke={LINE} strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 22v-12h13M92 22v-12h-13M20 66v12h13M92 66v12h-13" />
            </g>
            <Part from={{ y: -20 }} to={{ y: 24 }}>
                <EdgeLine d="M26 42h60" width={3.4} />
            </Part>
        </>
    ),
    edit: (
        <>
            <Sheet x={28} y={13} w={46} h={60} />
            <Lines x={36} y={33} lengths={[30, 30]} />
            <path className="glyph-draw" pathLength={1} d="M37 57c5 -9 8 5 13 -2s7 -4 12 1" fill="none" stroke={INK} strokeWidth={W} strokeLinecap="round" />
            <Part from={{ x: 0, y: 0 }} to={{ x: 5, y: -1 }}>
                <path d="M63 57l2 -9l23 -23l7 7l-23 23z" fill={SHEET} stroke={INK} strokeWidth={W} strokeLinejoin="round" />
                <path d="M63 57l2 -9l7 7z" fill={INK} stroke={INK} strokeWidth={W} strokeLinejoin="round" />
                <path d="M82 31l7 7" stroke={INK} strokeWidth={W} />
            </Part>
        </>
    ),
    sign: (
        <>
            <Sheet x={26} y={13} w={60} h={60} />
            <Lines x={34} y={32} lengths={[32, 44]} />
            <path d="M34 65h44" stroke={INK} strokeWidth={W} strokeLinecap="round" />
            <path
                className="glyph-draw"
                pathLength={1}
                d="M36 60c4 -14 10 -16 9 -8s-5 9 -1 6s6 -9 9 -8s-2 9 2 8s5 -7 8 -7s1 7 5 6s5 -4 8 -5"
                fill="none"
                stroke={INK}
                strokeWidth={3}
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </>
    ),
    forms: (
        <>
            <Sheet x={27} y={13} w={56} h={60} />
            {[31, 45, 59].map((y, index) => (
                <g key={y}>
                    <rect x={35} y={y - 5} width={10} height={10} rx={1.5} fill={TINT} stroke={INK} strokeWidth={W} />
                    <Part from={{ s: index === 0 ? 1 : 0 }} to={{ s: 1 }}>
                        <path d={`M37 ${y}l3 3l6 -7`} fill="none" stroke={INK} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
                    </Part>
                    <Lines x={52} y={y} lengths={[index === 1 ? 16 : 23]} />
                </g>
            ))}
        </>
    ),
    watermark: (
        <>
            <Sheet x={33} y={13} w={46} h={60} />
            <Lines x={41} y={33} lengths={[30, 30, 30, 30, 18]} />
            <Part from={{ r: -24, s: 1.12, o: 0.94 }} to={{ r: -24, s: 0.96 }}>
                <rect x={20} y={35} width={72} height={19} rx={2} fill={INK} strokeWidth={W} className={RIM} />
                <Letter x={56} y={50} size={15}>DRAFT</Letter>
            </Part>
        </>
    ),
    compare: (
        <>
            <Sheet x={9} y={16} w={44} h={56} />
            <Lines x={17} y={36} lengths={[28]} />
            <Part from={{ sx: 0.6 }} to={{ sx: 1 }} origin="0% 50%">
                <rect x={15} y={42} width={32} height={9} fill={TINT} />
                <rect x={15} y={42} width={32} height={9} fill={INK} opacity={0.2} />
            </Part>
            <Lines x={17} y={46.5} lengths={[20]} />
            <Lines x={17} y={57} lengths={[24]} />
            <Sheet x={59} y={16} w={44} h={56} />
            <Lines x={67} y={36} lengths={[28]} />
            <Part from={{ sx: 0.6 }} to={{ sx: 1 }} origin="0% 50%">
                <rect x={65} y={42} width={32} height={9} fill={INK} />
            </Part>
            <Lines x={67} y={57} lengths={[24]} />
        </>
    ),
    summarize: (
        <>
            <Part from={{ sy: 1 }} to={{ sy: 0.8 }} origin="50% 0%">
                <Sheet x={12} y={9} w={42} h={70} />
                <Lines x={20} y={28} lengths={[26, 26, 20, 26, 26, 18]} />
            </Part>
            <Part from={{ x: 0, s: 0.94 }} to={{ x: 0, s: 1.06 }}>
                <rect x={62} y={26} width={40} height={36} rx={3} fill={INK} strokeWidth={W} className={RIM} />
                <g fill={SHEET}>
                    <circle cx={70} cy={35} r={2.2} /><circle cx={70} cy={44} r={2.2} /><circle cx={70} cy={53} r={2.2} />
                </g>
                <Lines x={77} y={35} lengths={[17, 13, 17]} gap={9} color={SHEET} />
            </Part>
        </>
    ),
    translate: (
        <>
            <Part from={{ x: 0, y: 0 }} to={{ x: 34, y: 8 }}>
                <Sheet x={18} y={12} w={42} h={48} />
                <Letter x={37} y={48} size={26} color={INK}>A</Letter>
            </Part>
            <Part from={{ x: 0, y: 0 }} to={{ x: -34, y: -8 }}>
                <rect x={52} y={28} width={42} height={46} rx={3} fill={INK} strokeWidth={W} className={RIM} />
                <text x={73} y={60} fill={SHEET} fontSize={27} fontWeight={700} textAnchor="middle" style={{ fontFamily: "'Noto Sans Devanagari', 'Nirmala UI', 'Kohinoor Devanagari', sans-serif" }}>अ</text>
            </Part>
        </>
    ),
    workflows: (
        <>
            <path d="M24 44h64" stroke={LINE} strokeWidth={W} strokeDasharray="1 6.5" strokeLinecap="round" />
            <Sheet x={7} y={27} w={26} h={34} fold={8} />
            <Sheet x={43} y={27} w={26} h={34} fold={8} />
            <Sheet x={79} y={27} w={26} h={34} fold={8} />
            <Part from={{ x: 0 }} to={{ x: 72 }}>
                <circle cx={20} cy={46} r={6} fill={INK} />
            </Part>
        </>
    ),
};

interface ToolGlyphProps {
    id: ToolId | 'workflows';
    className?: string;
    /** Repeat the movement, for the "working" screen. */
    loop?: boolean;
}

const ToolGlyph = ({ id, className, loop = false }: ToolGlyphProps) => (
    <svg
        viewBox="0 0 112 88"
        className={`${loop ? 'glyph-loop ' : ''}${className ?? ''}`}
        aria-hidden="true"
        focusable="false"
        overflow="visible"
    >
        {DRAWINGS[id]}
    </svg>
);

export default ToolGlyph;
