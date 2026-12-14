# GoCivique creative compass

Kept by 🎨 GoCreative. The owner decides brand-level taste (new colour, logo, slogan, voice, brand font); everything else is decided here and logged below. Items marked « proposal » wait for the owner through the Master.

## Who we talk to
People preparing a mandatory French civic exam (naturalisation, carte de résident, CSP). Many are anxious, many read French as a second language, many are on a phone. The product's job: make them feel *ready*, honestly.

## Voice
- French is the source; then en · ar (RTL) · es · pt · zh · tr. Every string goes through `t('key')`, same key set in all 7 languages.
- Always « vous ». Warm, calm, plain. Short sentences, common words (B1 level French).
- Honest urgency only: a real exam date, a real score, a real gap (« Il vous manque 3 bonnes réponses »). Never invented counters, ratings or scarcity.
- Never blame. Failure is « Entraînement nécessaire », not « Échoué ». Always say *why* an answer is right.
- Numbers: French typography (« 80 % », « 6,99 € », espace insécable before « : ? ! »).

## Visual rules
- **Colour:** tokens only. Primary #0055A4 (`--primary`), accent #EF4135 (red, for the pass bar, errors and one highlight per screen, never for large fills). Tricolore is an accent (hairline, notch), never a full gradient background behind text. No hex or `[#…]` arbitrary values in components; no raw Tailwind palette (`blue-600`, `slate-500`) where a semantic token exists.
- **Type:** Inter only (body and display), weights 400/500/600/700. No second display font. (« proposal », see decision log.)
- **Surfaces:** flat cards on a light neutral background; one elevation level. Glass (`.glass-card` today) only for chrome and overlays — nav, sticky bars, modals — never under dense reading content.
- **Icons:** lucide-react only, 1.5–2 px stroke, no emoji as icons.
- **Motion:** framer-motion, 150–300 ms, ease-out; motion explains a change (score fills, step advances), never decorates. Every animation respects `prefers-reduced-motion`.
- **Theme:** light default, full dark through tokens (a hex colour breaks dark mode).
- **Access:** WCAG AA contrast, 44 px touch targets, visible focus, RTL mirrored for Arabic.
- **Layout:** designed at 375 first, then 768 / 1024 / 1440. One primary action per screen, in the thumb zone on mobile.

## Do / Don't
| Do | Don't |
|---|---|
| « Il vous manque 4 bonnes réponses pour atteindre 80 % » | « Examen échoué ! » |
| Show the readiness score next to the 80 % bar | Show a fake progress timeline or invented stats |
| One primary button per screen | Three equal CTAs fighting each other |
| `text-primary`, `bg-card`, `border-border` | `text-[#0055A4]`, `bg-blue-600`, `border-[#E6EAF0]` |
| Upsell at a moment of need, with the real benefit | An upsell card on every module |
| lucide icon + short label | Emoji, mascot or confetti as the main message |
| Real counts from the database, or no number | « +2000 utilisateurs par semaine », « 4,8/5 (412 avis) » without a source |

## Examples
- **Good:** Results page after the July rewrite — calm headline, score ring with the red 80 % notch, the gap in plain words, one next action. *Why:* honest, one decision, explains the gap.
- **Good:** Jour J band — real exam date, real countdown. *Why:* urgency that comes from the user's own facts.
- **Bad:** Landing « +2000 utilisateurs par semaine » and the 4.8/412 rating schema. *Why:* unsourced claims; breaks trust (and Google's rich-result rules) the day someone checks.
- **Bad:** Dashboard journey timeline with hardcoded « completed / current / locked ». *Why:* shows the same fake progress to everyone.

## Decision log
| Date | Decision | Why | Asked by |
|---|---|---|---|
| 2026-12-14 | Compass filled: Do/Don't, examples, honesty rule for numbers | First task in role card | 🧭 Master (owner's go relayed) |
| 2026-12-14 | Type = Inter only; drop Lexend from the compass — « proposal » | Lexend is not loaded anywhere; Inter is the only font Tailwind uses. Adding a font is a brand call for the owner | GoCreative, default taken |
| 2026-12-14 | Glass named by the class that exists (`.glass-card`), not `.glass-panel/.glass-nav/.glass-chip` | Those three classes do not exist in `src/index.css`; H3 decides the final set | GoCreative |
| 2026-12-14 | 7 languages, not 6 | Code has 7 blocks × 692 keys (zh included); rules say 7 | GoCreative (AGENTS.md fix belongs to the Master) |
