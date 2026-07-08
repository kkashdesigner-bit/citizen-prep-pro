import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Html, Environment, Lightformer, OrbitControls, Billboard } from '@react-three/drei';
import * as THREE from 'three';

export interface ParcoursMilestone {
  key: string;
  label: string;
  /** emoji shown in the hover tooltip */
  icon?: string;
  /** 0–100 module completion */
  percent: number;
  /** every class of the module completed */
  done?: boolean;
  /** the module holding the learner's next class — gold "you are here" */
  current?: boolean;
  /** not reachable yet at the learner's tier/progression */
  locked?: boolean;
}

interface CivicParcoursCanvasProps {
  milestones: ParcoursMilestone[];
  /** click on a marble — receives the milestone key */
  onSelect?: (key: string) => void;
  className?: string;
}

/* ── Palette (Verre & Lumière) — red stays sacred for the pass bar, so no red here ── */
const C = {
  pathBright: '#2E63E7',
  pathFaint: '#9FB4DD',
  done: '#059669',
  doneDeep: '#04785A',
  gold: '#F5A93F',
  goldDeep: '#D98A1B',
  blue: '#7DB8FF',
  blueDeep: '#2E63E7',
  locked: '#C7D2E8',
};

/* The winding journey — an elongated S through light space, room for 10 marbles */
function useJourneyCurve() {
  return useMemo(
    () =>
      new THREE.CatmullRomCurve3(
        [
          new THREE.Vector3(-3.4, -0.5, 0.3),
          new THREE.Vector3(-2.0, 0.3, -0.5),
          new THREE.Vector3(-0.6, -0.4, 0.45),
          new THREE.Vector3(0.8, 0.45, -0.5),
          new THREE.Vector3(2.2, -0.25, 0.4),
          new THREE.Vector3(3.4, 0.55, -0.2),
        ],
        false,
        'catmullrom',
        0.6
      ),
    []
  );
}

/** Faint full road + luminous progress segment + a light pulse traveling the done part */
function JourneyPath({ curve, cut, reduced }: { curve: THREE.CatmullRomCurve3; cut: number; reduced: boolean }) {
  const faintGeo = useMemo(() => new THREE.TubeGeometry(curve, 160, 0.02, 10, false), [curve]);
  const brightGeo = useMemo(() => {
    if (cut <= 0.001) return null;
    const N = Math.max(2, Math.ceil(120 * cut));
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= N; i++) pts.push(curve.getPoint((i / N) * cut));
    const sub = new THREE.CatmullRomCurve3(pts);
    return new THREE.TubeGeometry(sub, Math.max(8, Math.ceil(150 * cut)), 0.03, 10, false);
  }, [curve, cut]);
  const dot = useRef<THREE.Mesh>(null);

  useFrame(({ clock }) => {
    if (reduced || !dot.current || cut <= 0.02) return;
    const t = (clock.elapsedTime * 0.045) % cut;
    dot.current.position.copy(curve.getPoint(t));
  });

  return (
    <>
      <mesh geometry={faintGeo}>
        <meshStandardMaterial color={C.pathFaint} transparent opacity={0.35} roughness={0.6} metalness={0.05} />
      </mesh>
      {brightGeo && (
        <mesh geometry={brightGeo}>
          <meshStandardMaterial
            color={C.pathBright}
            emissive={C.pathBright}
            emissiveIntensity={1.1}
            transparent
            opacity={0.85}
            roughness={0.35}
            metalness={0.2}
            toneMapped={false}
          />
        </mesh>
      )}
      {!reduced && cut > 0.02 && (
        <mesh ref={dot}>
          <sphereGeometry args={[0.05, 16, 16]} />
          <meshBasicMaterial color="#BFD7FF" toneMapped={false} />
        </mesh>
      )}
    </>
  );
}

function Marble({
  position,
  milestone,
  index,
  reduced,
  onSelect,
}: {
  position: THREE.Vector3;
  milestone: ParcoursMilestone;
  index: number;
  reduced: boolean;
  onSelect?: (key: string) => void;
}) {
  const ref = useRef<THREE.Mesh>(null);
  const halo = useRef<THREE.Mesh>(null);
  const [hover, setHover] = useState(false);
  const target = useMemo(() => new THREE.Vector3(), []);

  const { done, current, locked } = milestone;
  const color = done ? C.done : current ? C.gold : locked ? C.locked : C.blue;
  const attenuation = done ? C.doneDeep : current ? C.goldDeep : locked ? '#AEBDDD' : C.blueDeep;
  const chipColor = done ? C.done : current ? C.goldDeep : locked ? '#8493B5' : '#41507A';

  useFrame(({ clock }) => {
    if (ref.current) {
      const s = hover ? 1.3 : 1;
      if (reduced) ref.current.scale.setScalar(s);
      else {
        target.set(s, s, s);
        ref.current.scale.lerp(target, 0.12);
      }
    }
    if (halo.current && !reduced) {
      const p = 1 + Math.sin(clock.elapsedTime * 2.2) * 0.1;
      halo.current.scale.setScalar(p);
      (halo.current.material as THREE.MeshBasicMaterial).opacity = 0.45 + Math.sin(clock.elapsedTime * 2.2) * 0.2;
    }
  });

  return (
    <group position={position}>
      <mesh
        ref={ref}
        onPointerOver={(e) => { e.stopPropagation(); setHover(true); document.body.style.cursor = 'pointer'; }}
        onPointerOut={() => { setHover(false); document.body.style.cursor = ''; }}
        onClick={(e) => { e.stopPropagation(); onSelect?.(milestone.key); }}
      >
        <sphereGeometry args={[current ? 0.19 : 0.155, 48, 48]} />
        <meshPhysicalMaterial
          transmission={locked ? 0.3 : 0.75}
          roughness={locked ? 0.4 : 0.08}
          thickness={0.6}
          clearcoat={1}
          clearcoatRoughness={0.06}
          ior={1.45}
          color={color}
          attenuationColor={attenuation}
          attenuationDistance={1.2}
          envMapIntensity={locked ? 0.5 : 1.2}
          emissive={current ? C.gold : '#000000'}
          emissiveIntensity={current ? 0.22 : 0}
        />
      </mesh>

      {/* gold beacon ring on the current module */}
      {current && (
        <Billboard>
          <mesh ref={halo}>
            <ringGeometry args={[0.26, 0.295, 48]} />
            <meshBasicMaterial color={C.gold} transparent opacity={0.55} toneMapped={false} side={THREE.DoubleSide} />
          </mesh>
        </Billboard>
      )}

      {/* module number under the marble */}
      <Html center position={[0, -0.34, 0]} distanceFactor={9} style={{ pointerEvents: 'none' }} zIndexRange={[10, 0]}>
        <div style={{ fontSize: 11, fontWeight: 800, color: chipColor, fontVariantNumeric: 'tabular-nums', textShadow: '0 1px 3px rgba(255,255,255,.8)' }}>
          {index + 1}
        </div>
      </Html>

      {hover && (
        <Html center distanceFactor={7} style={{ pointerEvents: 'none' }} zIndexRange={[50, 0]}>
          <div
            className="vl-glass"
            style={{
              borderRadius: 12,
              padding: '7px 12px',
              whiteSpace: 'nowrap',
              color: 'var(--vl-ink)',
              fontSize: 12,
              fontWeight: 700,
              transform: 'translateY(-48px)',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {milestone.icon ? `${milestone.icon} ` : ''}{milestone.label}
            <span style={{ marginLeft: 8, color: done ? C.done : current ? C.goldDeep : 'var(--vl-mut)' }}>
              {done ? '✓ ' : ''}{Math.round(milestone.percent)} %
            </span>
          </div>
        </Html>
      )}
    </group>
  );
}

function Scene({
  milestones,
  reduced,
  active,
  onSelect,
}: {
  milestones: ParcoursMilestone[];
  reduced: boolean;
  active: boolean;
  onSelect?: (key: string) => void;
}) {
  const curve = useJourneyCurve();
  const points = useMemo(
    () => milestones.map((_, i) => curve.getPoint(milestones.length < 2 ? 0.5 : i / (milestones.length - 1))),
    [curve, milestones]
  );
  // luminous road reaches the current marble; full if everything is done
  const cut = useMemo(() => {
    if (milestones.length < 2) return 0;
    const firstNotDone = milestones.findIndex((m) => !m.done);
    return firstNotDone === -1 ? 1 : firstNotDone / (milestones.length - 1);
  }, [milestones]);

  return (
    <>
      <ambientLight intensity={0.35} />
      <directionalLight position={[4, 6, 3]} intensity={1.2} color="#FFFFFF" />
      <directionalLight position={[-5, -2, -3]} intensity={0.4} color="#2E63E7" />
      <JourneyPath curve={curve} cut={cut} reduced={reduced} />
      {milestones.map((m, i) => (
        <Marble key={m.key} position={points[i]} milestone={m} index={i} reduced={reduced} onSelect={onSelect} />
      ))}
      {/* local tricolore studio — same reflections language as the dashboard sphere, zero network */}
      <Environment resolution={256} frames={1}>
        <Lightformer intensity={3} position={[0, 4, 0]} rotation-x={Math.PI / 2} scale={[7, 1.5, 1]} />
        <Lightformer color="#38BDF8" intensity={2} position={[-5, 0, 0]} rotation-y={Math.PI / 2} scale={[6, 4, 1]} />
        <Lightformer color="#8B5CF6" intensity={1.6} position={[5, 0, -1]} rotation-y={-Math.PI / 2} scale={[6, 4, 1]} />
        <Lightformer color="#EF4135" intensity={0.7} position={[0, -4, 1]} rotation-x={-Math.PI / 2} scale={[3, 1, 1]} />
        <Lightformer form="ring" color="#DBE6FF" intensity={1.4} position={[0, 0.5, 6]} scale={[4, 4, 1]} />
      </Environment>
      <OrbitControls
        enableZoom={false}
        enablePan={false}
        maxPolarAngle={Math.PI / 2}
        minPolarAngle={Math.PI / 3}
        autoRotate={!reduced && active}
        autoRotateSpeed={0.5}
      />
    </>
  );
}

/**
 * Le Parcours in 3D — the 10 modules as glass marbles strung along a luminous
 * bleu-de-France road, floating in light (Verre & Lumière). Emerald = module
 * terminé, gold beacon = you are here, frosted = still ahead. Clicking a marble
 * scrolls to that module. Pauses off-screen and when the tab hides; renders a
 * still frame under prefers-reduced-motion. Desktop-only (parent gates).
 */
export default function CivicParcoursCanvas({ milestones, onSelect, className }: CivicParcoursCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(true);
  const [tabVisible, setTabVisible] = useState(true);
  const reduced = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, []);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.05 });
    io.observe(el);
    const onVis = () => setTabVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVis);
    // R3F's initial measure is lost when this mounts lazily inside an absolute
    // container (canvas stays 300×150) — its ResizeObserver misses the first
    // tick, but react-use-measure also listens to window resize, so kick that.
    const raf = requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    const kick = window.setTimeout(() => window.dispatchEvent(new Event('resize')), 350);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(kick);
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const active = inView && tabVisible;
  const frameloop = reduced ? 'demand' : active ? 'always' : 'never';

  return (
    <div ref={wrapRef} className={className}>
      <Canvas
        dpr={[1, 1.75]}
        frameloop={frameloop}
        camera={{ position: [0, 1.4, 6.4], fov: 42 }}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      >
        <Scene milestones={milestones} reduced={reduced} active={active} onSelect={onSelect} />
      </Canvas>
    </div>
  );
}
