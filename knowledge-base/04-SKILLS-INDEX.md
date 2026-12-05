# Skills Index — all 80 skills in `skills-collection`

> Every skill in the private `Braco3326/skills-collection` repo, read from its
> `SKILL.md`, grouped by purpose. **Relevance** = usefulness to GoCivique (a React
> civic-exam SaaS). `[L]` = ships its own LICENSE file. Attach the repo to a session
> to use these; several auto-start, so attach deliberately.

## ⭐ High relevance to GoCivique (web UI / design / writing / reasoning)

| Skill | What it does | Rel. |
|---|---|---|
| **glassmorphism** | Frosted-glass / Apple "liquid glass" UI, nav bars, modals | ⭐⭐⭐ (used this session) |
| **micro-interaction** | Hover/press/toggle/toast/drawer/list motion (Framer Motion, CSS) | ⭐⭐⭐ |
| **gsap-web** | GSAP + ScrollTrigger, pinning, scrub, hero timelines, split-text | ⭐⭐ |
| **svg-animation** | Line draw-on, signature, morph, motion-along-path, icon/logo anim | ⭐⭐ |
| **60fps-animation** | Fix janky CSS, compositor-friendly transforms, stop layout thrash | ⭐⭐ |
| **accessible-animation** | `prefers-reduced-motion`, WCAG 2.3.3, gate GSAP/Framer | ⭐⭐⭐ (matches our a11y rule) |
| **page-transition-animation** | Route/view transitions, View Transitions API, Next App Router | ⭐⭐ |
| **lottie-animation** | Lottie/dotLottie integration + playback control | ⭐ |
| **ui-ux-pro-max** | UI/UX design intelligence: pages, components, design systems, a11y | ⭐⭐⭐ |
| **impeccable** | Design/redesign/critique/audit/polish/animate frontends & design systems | ⭐⭐⭐ |
| **hallmark** `[L]` | New sites/pages that "look designed, not generated" | ⭐⭐ |
| **taste-skill** (`design-taste-frontend`) | Anti-slop company sites at figma.com level (huge: 1,631 files) | ⭐⭐ |
| **image-to-code** | Generate design image first, then implement to match | ⭐⭐ |
| **imagegen-frontend-web** | One design-reference image per website section | ⭐ |
| **imagegen-frontend-mobile** | Mobile app screen concepts | ⭐ |
| **scroll-craft** | Premium scroll-driven landing pages | ⭐ |
| **brandkit** | Brand-guideline boards, logo systems, identity decks (image gen) | ⭐ |
| **figma** | Bring Figma frames/tokens in (needs Figma connector) | ⭐ |
| **diagram-design** | ~50 branded diagram kinds (architecture, sequence, ERD, flow) as HTML/SVG | ⭐⭐ |
| **archify** `[L]` | Validated architecture/sequence/ERD/timeline diagrams as explorable HTML | ⭐⭐ |
| **anatomy** `[L]` | Interactive isometric SVG figures explaining a technical object; A4 PDF | ⭐ |
| **frontend-slides** | Animation-rich HTML decks; PPT→web | ⭐ (pitches/grants) |
| **slideshow** | Present live (HyperFrames: fragments, presenter notes) | ⭐ |
| **stop-slop** `[L]` | Remove AI writing tells from prose | ⭐⭐ (FR: apply by meaning) |
| **humanizer** `[L]` | Rewrite AI-sounding text, keep meaning | ⭐⭐ |
| **deep-scan** | Multi-pass gap hunter / completeness engine | ⭐⭐⭐ (installed in-repo) |
| **expert-council** | Multi-agent expert council for hard architecture/design/debug calls | ⭐⭐ |
| **find-skills** | Discover/install skills on demand | ⭐⭐ |

## 🎬 Video & motion engines (low relevance — media production, not the product)

HyperFrames family: **hyperframes**, **hyperframes-cli**, **hyperframes-registry** (~450 blocks), **media-use**, **slideshow**, **figma**, **remotion-to-hyperframes**, **duo**, **vox-explainer**, **prod-by-claude**, **session-story**, **day-in-my-life**, **x-posting-license**, **camera-3d-captions**.
Remotion family: **remotion-best-practices** `[L]` (router), **-create**, **-render**, **-studio**, **-captions**, **-interactivity**, **-elements**, **-markup**, **-multimedia**, **-maps**, **-docs**, **-license**, **-saas**, **-upgrade**.
Other engines: **cinetic** `[L]` (premium motion films from code, 939 files), **motion-canvas** `[L]` (TS vector animation), **manim-skill** (math explainers), **ffmpeg-skill** `[L]` (local video/audio editing), **p5-paint-animation**, **ascii-animation**.

## 📱 Short-form video / captions / titles (low relevance)

**short-form-video**, **caption-animation**, **lower-thirds**, **countdown-video**, **watch** (download a video → frames+transcript Q&A).

## 🧊 3D (low relevance — no 3D in GoCivique)

**img2threejs** `[L]` (image→Three.js model, 370 files) + the Three.js reference set: **threejs-fundamentals**, **-geometry**, **-materials**, **-lighting**, **-textures**, **-loaders**, **-animation**, **-interaction**, **-shaders**, **-postprocessing**, **-performance**, **-asset-pipeline**, **-react-three-fiber**.

## 🎵 Audio (not product-relevant)

**audio-to-midi** `[L]` (MP3/WAV → MIDI/MusicXML + analysis).

## Takeaways for GoCivique

- The **⭐⭐⭐** set (glassmorphism, micro-interaction, accessible-animation,
  ui-ux-pro-max, impeccable, deep-scan, expert-council, find-skills, stop-slop/
  humanizer) is what the redesign work (Epic 3) will actually lean on.
- The large 3D/video/Remotion majority is **dead weight for this product** — which
  is exactly why the collection lives in a *separate attachable repo*, not in
  `citizen-prep-pro`. Attach it only when doing design/media work.
- Licensing: `[L]` skills ship a licence; many others state none — fine inside the
  private repo, **do not** copy the unlicensed ones into the public product repo
  (only `deep-scan`, a single self-authored instruction file, was installed in-repo).
</content>
