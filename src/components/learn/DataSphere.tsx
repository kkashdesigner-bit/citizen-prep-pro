import { useEffect, useRef } from 'react';
import * as THREE from 'three';

interface DataSphereProps {
  className?: string;
}

/**
 * Chrome sphere breaking into data streams — light-studio edition.
 * Decorative hero graphic for the dashboard (Verre & Lumière system).
 * Desktop-only (parent gates), reduced-motion renders a single still frame,
 * pauses when the tab hides, disposes fully on unmount.
 */
export default function DataSphere({ className }: DataSphereProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, el.clientWidth / el.clientHeight, 0.1, 60);
    camera.position.set(0, 0.1, 6.0);

    /* white-studio environment — chrome needs designed reflections */
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = new THREE.Scene();
    env.background = new THREE.Color(0xeef2fb);
    const softbox = (color: number, intensity: number, w: number, h: number, pos: [number, number, number], rot: [number, number, number], round = false) => {
      const geo = round ? new THREE.CircleGeometry(w / 2, 40) : new THREE.PlaneGeometry(w, h);
      const mat = new THREE.MeshBasicMaterial({ color });
      mat.color.multiplyScalar(intensity);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(...pos);
      m.rotation.set(...rot);
      env.add(m);
    };
    softbox(0xffffff, 3.6, 7, 1.4, [0, 4, 0], [Math.PI / 2, 0, 0]);        // white ceiling strip
    softbox(0x38bdf8, 2.2, 4, 8, [-5, 0, 0], [0, Math.PI / 2, 0]);         // cyan wall
    softbox(0x8b5cf6, 1.8, 4, 8, [5, 0, -1], [0, -Math.PI / 2, 0]);        // violet wall
    softbox(0xef4135, 0.8, 3, 0.7, [0, -4, 1], [-Math.PI / 2, 0, 0]);      // red kiss below
    softbox(0xdbe6ff, 1.5, 4.4, 4.4, [0, 0.4, 6.5], [0, Math.PI, 0], true); // round front fill
    scene.environment = pmrem.fromScene(env, 0.03).texture;

    const sphere = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.05, 6),
      new THREE.MeshPhysicalMaterial({
        color: 0xdfe6f5,
        metalness: 1,
        roughness: 0.07,
        clearcoat: 1,
        clearcoatRoughness: 0.1,
        iridescence: 0.85,
        iridescenceIOR: 1.35,
        iridescenceThicknessRange: [140, 460],
        envMapIntensity: 1.05,
      })
    );
    sphere.position.set(0.55, 0.1, 0);
    scene.add(sphere);

    /* data streams — normal blending so they read on white */
    const COUNT = reduced ? 0 : 1300;
    const pos = new Float32Array(COUNT * 3);
    const seed = new Float32Array(COUNT * 4);
    for (let i = 0; i < COUNT; i++) {
      seed[i * 4] = Math.random() * Math.PI * 2;
      seed[i * 4 + 1] = Math.acos(2 * Math.random() - 1);
      seed[i * 4 + 2] = 0.35 + Math.random() * 0.9;
      seed[i * 4 + 3] = Math.random();
    }
    const pgeo = new THREE.BufferGeometry();
    pgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const sprite = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d')!;
      const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, 'rgba(30,80,220,.95)');
      grad.addColorStop(0.4, 'rgba(46,99,231,.55)');
      grad.addColorStop(1, 'rgba(99,102,241,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    const pmat = new THREE.PointsMaterial({
      size: 0.05,
      map: sprite,
      transparent: true,
      depthWrite: false,
      color: 0xffffff,
      sizeAttenuation: true,
      opacity: 0.75,
    });
    const points = new THREE.Points(pgeo, pmat);
    scene.add(points);

    const place = (i: number, t: number) => {
      const th = seed[i * 4], ph = seed[i * 4 + 1], sp = seed[i * 4 + 2], off = seed[i * 4 + 3];
      const life = ((t * 0.11 * sp) + off) % 1;
      const e = life * life * 0.6 + life * 0.4;
      const dx = Math.abs(Math.sin(ph) * Math.cos(th));
      const dy = Math.cos(ph) * 0.85;
      const dz = Math.sin(ph) * Math.sin(th) * 0.65;
      const wob = Math.sin(t * 1.2 + off * 40) * 0.1 * e;
      const shell = 1.05 + e * 0.55;
      pos[i * 3] = sphere.position.x + dx * shell + e * 3.0;
      pos[i * 3 + 1] = sphere.position.y + dy * shell * (1 - e * 0.3) + wob;
      pos[i * 3 + 2] = dz * shell * (1 - e * 0.2);
    };

    let mx = 0, my = 0;
    const onMove = (e: PointerEvent) => {
      mx = (e.clientX / innerWidth - 0.5) * 0.35;
      my = (e.clientY / innerHeight - 0.5) * 0.2;
    };
    addEventListener('pointermove', onMove, { passive: true });

    let raf = 0;
    let running = !reduced;
    const frame = (t: number) => {
      const s = t / 1000;
      sphere.rotation.y = s * 0.12;
      sphere.rotation.x = Math.sin(s * 0.2) * 0.08;
      camera.position.x += (mx - camera.position.x) * 0.04;
      camera.position.y += (0.1 - my - camera.position.y) * 0.04;
      camera.lookAt(sphere.position.x + 0.5, 0.05, 0);
      for (let i = 0; i < COUNT; i++) place(i, s);
      pgeo.attributes.position.needsUpdate = true;
      renderer.render(scene, camera);
    };
    const loop = (t: number) => {
      if (!running) return;
      frame(t);
      raf = requestAnimationFrame(loop);
    };
    const onVis = () => {
      running = !document.hidden && !reduced;
      if (running) raf = requestAnimationFrame(loop);
    };
    document.addEventListener('visibilitychange', onVis);

    const ro = new ResizeObserver(() => {
      if (!el.clientWidth || !el.clientHeight) return;
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(el.clientWidth, el.clientHeight);
      if (reduced) frame(8000);
    });
    ro.observe(el);

    if (reduced) frame(8000);
    else raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      removeEventListener('pointermove', onMove);
      document.removeEventListener('visibilitychange', onVis);
      ro.disconnect();
      env.traverse(o => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
      pmrem.dispose();
      sphere.geometry.dispose();
      (sphere.material as THREE.Material).dispose();
      pgeo.dispose();
      pmat.dispose();
      sprite.dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
    };
  }, []);

  return <div ref={ref} className={className} aria-hidden="true" />;
}
