import { useId } from "react"
import { PIN_PATH, SYMBOL_PATH } from "./brandPaths"

// The Ganor loader IS the logo reveal on a 1.4 s loop (the full G is formed by 0.62 s): the route (ring) sweeps in from 12 o'clock,
// the pin's point swings round to 232 degrees, the G closes and holds, then fades and starts again.
// SMIL drives it so it runs without JavaScript; globals.css swaps in the still G under prefers-reduced-motion.
const DUR = "1.4s"
const SPL = "0.65 0 0.35 1"

export function Loader({ size = 24, label, className = "" }: { size?: number; label?: string; className?: string }) {
  const id = useId().replace(/:/g, "")
  const mask = `gl-${id}`
  return (
    <svg
      className={`loader ${className}`}
      width={size}
      height={size}
      viewBox="0 0 120 120"
      overflow="visible"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <defs>
        <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width="120" height="120">
          <rect width="120" height="120" fill="#fff" />
          <g>
            <path fill="#000" d={PIN_PATH} />
            <animateTransform attributeName="transform" type="rotate" dur={DUR} repeatCount="indefinite"
              values="142 60 60;142 60 60;-12 60 60;4 60 60;0 60 60;0 60 60" keyTimes="0;0.2286;0.3571;0.4071;0.4429;1"
              calcMode="spline" keySplines={`0 0 1 1;${SPL};${SPL};${SPL};0 0 1 1`} />
          </g>
        </mask>
      </defs>
      <g className="loader__anim" mask={`url(#${mask})`}>
        <circle cx="60" cy="60" r="43.5" fill="none" stroke="currentColor" strokeWidth="33" pathLength={1}
          strokeDasharray="1 1" strokeDashoffset="1" transform="rotate(-90 60 60)">
          <animate attributeName="stroke-dashoffset" dur={DUR} repeatCount="indefinite" values="1;0;0" keyTimes="0;0.2143;1"
            calcMode="spline" keySplines={`${SPL};0 0 1 1`} />
        </circle>
        <animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values="1;1;0;0" keyTimes="0;0.4429;0.5286;1" />
      </g>
      <path className="loader__still" fill="currentColor" fillRule="evenodd" d={SYMBOL_PATH} opacity="0">
        <animate attributeName="opacity" dur={DUR} repeatCount="indefinite" values="0;0;1;1;0" keyTimes="0;0.4429;0.5286;0.8857;1" />
      </path>
    </svg>
  )
}

export function GanorSymbol({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <path fill="currentColor" fillRule="evenodd" d={SYMBOL_PATH} />
    </svg>
  )
}

// Full-area loader for route transitions (loading.tsx).
export function PageLoader({ label = "Loading" }: { label?: string }) {
  return (
    <div className="pageloader" role="status" aria-live="polite">
      <Loader size={72} />
      <span>{label}…</span>
    </div>
  )
}
