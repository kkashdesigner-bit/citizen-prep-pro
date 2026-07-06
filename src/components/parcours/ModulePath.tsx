import { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Check, Lock, Play, Crown, Star, Trophy } from 'lucide-react';

/**
 * Winding roadmap for one module's classes — v2 "Chemin".
 * Craft: the active track draws itself on scroll, an energy dot travels the
 * completed path, nodes spring in as they enter the viewport, the current node
 * is a beacon (expanding rings), completed nodes carry a 1–3 star arc, module
 * finales (class % 10 == 0) are milestone nodes, locked nodes shake on tap.
 * All infinite motion is disabled for prefers-reduced-motion users.
 */

export interface PathClass {
    id: string;
    class_number: number;
    title: string;
    estimated_minutes: number | null;
}

interface ModulePathProps {
    classes: PathClass[];
    color: string;
    isUnlocked: (clazz: PathClass) => boolean;
    isCompleted: (clazz: PathClass) => boolean;
    scoreOf: (clazz: PathClass) => number;
    nextClassId?: string;
    onClassClick: (clazz: PathClass) => void;
    nextClassRef?: React.RefObject<HTMLDivElement | null>;
}

const ROW_H = 96;          // vertical distance between node centers
const AMP = 80;            // zigzag amplitude in px
const NODE = 64;           // node diameter
const NODE_FINALE = 74;    // milestone (module finale) diameter

function xOffset(i: number): number {
    return Math.round(Math.sin(i * 0.95) * AMP);
}

function buildPath(points: { x: number; y: number }[]): string {
    if (points.length < 2) return '';
    let d = `M ${points[0].x} ${points[0].y}`;
    for (let i = 1; i < points.length; i++) {
        const prev = points[i - 1];
        const cur = points[i];
        const midY = (prev.y + cur.y) / 2;
        d += ` C ${prev.x} ${midY}, ${cur.x} ${midY}, ${cur.x} ${cur.y}`;
    }
    return d;
}

/** 1–3 mastery stars from the class score (completed implies >=60). */
function starCount(score: number): number {
    if (score >= 95) return 3;
    if (score >= 80) return 2;
    return 1;
}

export default function ModulePath({
    classes, color, isUnlocked, isCompleted, scoreOf, nextClassId, onClassClick, nextClassRef,
}: ModulePathProps) {
    const reduce = useReducedMotion();
    const [shakingId, setShakingId] = useState<string | null>(null);
    const height = classes.length * ROW_H + 56;

    const activeIndex = useMemo(() => {
        if (!nextClassId) return classes.length;
        const idx = classes.findIndex(c => c.id === nextClassId);
        return idx === -1 ? classes.length : idx;
    }, [classes, nextClassId]);

    const points = useMemo(
        () => classes.map((_, i) => ({ x: xOffset(i), y: i * ROW_H + NODE / 2 + 8 })),
        [classes]
    );
    const pathD = useMemo(() => buildPath(points), [points]);
    const activePathD = useMemo(
        () => (activeIndex <= 0 ? '' : buildPath(points.slice(0, activeIndex + 1))),
        [points, activeIndex]
    );

    const handleClick = (clazz: PathClass, unlocked: boolean) => {
        if (!unlocked) setShakingId(clazz.id);
        onClassClick(clazz);
    };

    return (
        <div className="relative mx-auto" style={{ width: Math.min(360, AMP * 2 + NODE + 120), height }}>
            {/* ─── Track ─── */}
            <svg
                className="absolute left-1/2 top-0 -translate-x-1/2 pointer-events-none"
                width={AMP * 2 + NODE}
                height={height - 56}
                viewBox={`${-(AMP + NODE / 2)} 0 ${AMP * 2 + NODE} ${height}`}
                aria-hidden="true"
            >
                {/* Depth + locked base track */}
                <path d={pathD} fill="none" stroke="var(--dash-card-border)" strokeWidth="16" strokeLinecap="round" />
                <path d={pathD} fill="none" stroke="#E5E7EB" strokeWidth="12" strokeLinecap="round" />

                {/* Active track — draws itself as the module scrolls into view */}
                {activePathD && (
                    <>
                        <motion.path
                            d={activePathD}
                            fill="none"
                            stroke={color}
                            strokeWidth="12"
                            strokeLinecap="round"
                            initial={reduce ? undefined : { pathLength: 0 }}
                            whileInView={reduce ? undefined : { pathLength: 1 }}
                            viewport={{ once: true, margin: '-60px' }}
                            transition={{ duration: 1.4, ease: 'easeInOut' }}
                        />
                        <motion.path
                            d={activePathD}
                            fill="none"
                            stroke="#FFFFFF"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeDasharray="6 8"
                            strokeOpacity="0.5"
                            initial={reduce ? undefined : { pathLength: 0 }}
                            whileInView={reduce ? undefined : { pathLength: 1 }}
                            viewport={{ once: true, margin: '-60px' }}
                            transition={{ duration: 1.4, ease: 'easeInOut' }}
                        />
                        {/* Energy dot traveling the completed path toward the current node */}
                        {!reduce && (
                            <>
                                <circle r="8" fill={color} opacity="0.25">
                                    <animateMotion dur="5.5s" repeatCount="indefinite" path={activePathD} />
                                </circle>
                                <circle r="4" fill="#FFFFFF" opacity="0.95">
                                    <animateMotion dur="5.5s" repeatCount="indefinite" path={activePathD} />
                                </circle>
                            </>
                        )}
                    </>
                )}
            </svg>

            {/* ─── Nodes ─── */}
            {classes.map((clazz, i) => {
                const completed = isCompleted(clazz);
                const unlocked = isUnlocked(clazz);
                const isNext = clazz.id === nextClassId;
                const score = scoreOf(clazz);
                const mastered = completed && score >= 86;
                const isFinale = clazz.class_number % 10 === 0;
                const size = isFinale ? NODE_FINALE : NODE;
                const x = xOffset(i);
                const stars = completed ? starCount(score) : 0;

                return (
                    <div
                        key={clazz.id}
                        ref={isNext ? (nextClassRef as React.RefObject<HTMLDivElement>) : undefined}
                        className="absolute left-1/2 flex flex-col items-center"
                        style={{ top: i * ROW_H + 8 - (isFinale ? (NODE_FINALE - NODE) / 2 : 0), transform: `translateX(calc(-50% + ${x}px))` }}
                    >
                        {/* Spring entrance wrapper (inner, so it never fights the positioning transform) */}
                        <motion.div
                            initial={reduce ? false : { scale: 0, opacity: 0 }}
                            whileInView={{ scale: 1, opacity: 1 }}
                            viewport={{ once: true, margin: '-40px' }}
                            transition={{ type: 'spring', stiffness: 260, damping: 18, delay: (i % 4) * 0.06 }}
                            className="flex flex-col items-center"
                        >
                            {/* "Commencer" bubble on the current node */}
                            {isNext && unlocked && (
                                <motion.div
                                    initial={{ opacity: 0, y: 4 }}
                                    animate={reduce ? { opacity: 1 } : { opacity: 1, y: [0, -5, 0] }}
                                    transition={{ y: { duration: 1.4, repeat: Infinity, ease: 'easeInOut' } }}
                                    className="absolute -top-11 z-20 flex items-center gap-1.5 px-3 py-1.5 rounded-2xl bg-white border-2 text-[10px] font-black uppercase tracking-wider shadow-lg whitespace-nowrap"
                                    style={{ borderColor: color, color }}
                                >
                                    <Play className="w-3 h-3 fill-current" />
                                    <span>Commencer</span>
                                    <span
                                        className="absolute left-1/2 -bottom-[7px] -translate-x-1/2 w-3 h-3 rotate-45 bg-white border-b-2 border-r-2"
                                        style={{ borderColor: color }}
                                    />
                                </motion.div>
                            )}

                            {/* Mastery star arc above completed nodes */}
                            {completed && (
                                <div className="absolute -top-4 z-20 flex items-end gap-0.5" aria-label={`${stars} étoile${stars > 1 ? 's' : ''} sur 3`}>
                                    {[0, 1, 2].map((s) => (
                                        <motion.span
                                            key={s}
                                            initial={reduce ? false : { scale: 0, y: 6 }}
                                            whileInView={{ scale: 1, y: s === 1 ? -3 : 0 }}
                                            viewport={{ once: true }}
                                            transition={{ type: 'spring', stiffness: 300, damping: 15, delay: 0.35 + s * 0.12 }}
                                        >
                                            <Star
                                                className={`${s === 1 ? 'w-4 h-4' : 'w-3 h-3'} ${
                                                    s < stars ? 'text-amber-400 fill-amber-400 drop-shadow-[0_1px_2px_rgba(217,119,6,0.4)]' : 'text-gray-200 fill-gray-200'
                                                }`}
                                            />
                                        </motion.span>
                                    ))}
                                </div>
                            )}

                            {/* Node button */}
                            <motion.button
                                type="button"
                                whileHover={unlocked && !reduce ? { scale: 1.08, rotate: isFinale ? 3 : 0 } : {}}
                                whileTap={unlocked ? { scale: 0.92 } : {}}
                                animate={shakingId === clazz.id ? { x: [0, -7, 7, -5, 5, 0] } : { x: 0 }}
                                onAnimationComplete={() => { if (shakingId === clazz.id) setShakingId(null); }}
                                transition={{ duration: 0.4 }}
                                onClick={() => handleClick(clazz, unlocked)}
                                aria-label={`Classe ${clazz.class_number} : ${clazz.title}${unlocked ? '' : ' (verrouillée)'}`}
                                className={`relative z-10 flex items-center justify-center rounded-full border-b-4 transition-colors duration-300 ${
                                    unlocked ? 'cursor-pointer' : 'cursor-not-allowed'
                                } ${
                                    completed
                                    ? 'bg-gradient-to-tr from-[#047857] via-[#059669] to-[#10B981] border-[#047857] shadow-[inset_0_4px_12px_rgba(255,255,255,0.45),_0_6px_12px_rgba(4,120,87,0.25),_inset_0_-4px_8px_rgba(0,0,0,0.15)] text-white'
                                    : isNext && unlocked
                                    ? 'border-[rgba(0,0,0,0.25)] shadow-[inset_0_4px_12px_rgba(255,255,255,0.4),_inset_0_-4px_8px_rgba(0,0,0,0.2)] text-white'
                                    : unlocked
                                    ? 'bg-gradient-to-tr from-[#F3F4F6] via-white to-[#F9FAFB] border-[#D1D5DB] shadow-[inset_0_3px_6px_rgba(255,255,255,0.9),_0_4px_8px_rgba(0,0,0,0.05),_inset_0_-3px_6px_rgba(0,0,0,0.05)]'
                                    : 'bg-gradient-to-tr from-[#E5E7EB] to-[#F9FAFB] border-[#E5E7EB] shadow-[inset_0_2px_4px_rgba(255,255,255,0.8),_inset_0_-2px_4px_rgba(0,0,0,0.05)] text-gray-300'
                                }`}
                                style={{
                                    width: size,
                                    height: size,
                                    ...(isNext && unlocked ? {
                                        background: `linear-gradient(135deg, ${color}dd, ${color}, ${color}ff)`,
                                        boxShadow: `inset 0 4px 12px rgba(255,255,255,0.45), 0 0 0 6px ${color}22, 0 8px 20px ${color}66, inset 0 -4px 8px rgba(0,0,0,0.2)`,
                                    } : {}),
                                    ...(isFinale && completed ? { boxShadow: `inset 0 4px 12px rgba(255,255,255,0.45), 0 0 0 5px rgba(251,191,36,0.35), 0 6px 16px rgba(217,119,6,0.35), inset 0 -4px 8px rgba(0,0,0,0.15)` } : {}),
                                }}
                            >
                                {/* Beacon rings on the current node */}
                                {isNext && unlocked && !reduce && (
                                    <>
                                        {[0, 1].map((ring) => (
                                            <motion.span
                                                key={ring}
                                                aria-hidden
                                                className="absolute inset-0 rounded-full border-2"
                                                style={{ borderColor: color }}
                                                initial={{ scale: 1, opacity: 0.55 }}
                                                animate={{ scale: 1.85, opacity: 0 }}
                                                transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut', delay: ring * 0.9 }}
                                            />
                                        ))}
                                    </>
                                )}
                                {/* Gloss sheen */}
                                <div className="absolute top-[2%] left-[5%] w-[90%] h-[45%] rounded-t-full bg-gradient-to-b from-white/30 to-transparent pointer-events-none" />

                                {completed ? (
                                    isFinale ? (
                                        <Trophy className="w-8 h-8 text-amber-300 fill-amber-300 drop-shadow-[0_2px_4px_rgba(0,0,0,0.25)]" />
                                    ) : mastered ? (
                                        <Crown className="w-7 h-7 text-amber-300 fill-amber-300 drop-shadow-[0_2px_4px_rgba(0,0,0,0.2)]" />
                                    ) : (
                                        <Check className="w-8 h-8 text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.15)]" strokeWidth={4} />
                                    )
                                ) : !unlocked ? (
                                    <Lock className="w-6 h-6 text-gray-300" />
                                ) : isNext ? (
                                    <Play className="w-7 h-7 text-white fill-white ml-1 drop-shadow-[0_2px_4px_rgba(0,0,0,0.15)]" />
                                ) : isFinale ? (
                                    <Trophy className="w-7 h-7 drop-shadow-[0_2px_4px_rgba(0,0,0,0.1)]" style={{ color }} />
                                ) : (
                                    <Star className="w-6 h-6 drop-shadow-[0_2px_4px_rgba(0,0,0,0.1)]" style={{ color }} />
                                )}

                                {/* Class number badge */}
                                <span
                                    className={`absolute -bottom-1.5 -right-1.5 z-20 min-w-[22px] h-[22px] px-1.5 rounded-full border text-[10px] font-black flex items-center justify-center shadow-md leading-none ${
                                        completed
                                        ? 'bg-[#059669] border-[#047857] text-white'
                                        : 'bg-white border-gray-200 text-gray-600'
                                    }`}
                                >
                                    {clazz.class_number}
                                </span>
                            </motion.button>

                            {/* Label */}
                            <div className="mt-2.5 max-w-[150px] text-center">
                                <p className={`text-[11px] font-bold leading-tight line-clamp-2 ${unlocked ? 'text-gray-700' : 'text-gray-400'}`}>
                                    {clazz.title}
                                </p>
                                {completed && (
                                    <span className={`inline-block mt-1 text-[10px] font-extrabold px-1.5 py-px rounded-full ${mastered ? 'bg-amber-400/15 text-amber-600 border border-amber-400/20' : 'bg-emerald-500/10 text-emerald-600 border border-emerald-500/20'}`}>
                                        {score}%
                                    </span>
                                )}
                            </div>
                        </motion.div>
                    </div>
                );
            })}
        </div>
    );
}
