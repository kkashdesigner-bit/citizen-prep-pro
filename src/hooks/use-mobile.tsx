import * as React from "react";

const MOBILE_BREAKPOINT = 768;

/** true once the viewport is at least `px` wide — JS-gates desktop-only mounts
 *  (e.g. WebGL canvases) so phones never download or run them */
export function useMinWidth(px: number) {
  const [matches, setMatches] = React.useState(
    () => typeof window !== "undefined" && window.matchMedia(`(min-width: ${px}px)`).matches
  );

  React.useEffect(() => {
    const mql = window.matchMedia(`(min-width: ${px}px)`);
    const onChange = () => setMatches(mql.matches);
    mql.addEventListener("change", onChange);
    setMatches(mql.matches);
    return () => mql.removeEventListener("change", onChange);
  }, [px]);

  return matches;
}

export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(undefined);

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    const onChange = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    };
    mql.addEventListener("change", onChange);
    setIsMobile(window.innerWidth < MOBILE_BREAKPOINT);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return !!isMobile;
}
