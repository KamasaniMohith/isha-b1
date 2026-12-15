import { statusTone } from "./presentation";
import type { Tone } from "./presentation";

export function StatusChip({ children, tone }: { children: string; tone?: Tone }) {
  return <span className={`chip tone-${tone ?? statusTone(children)}`}>{children}</span>;
}
