// SQEM-182 — self-host STUB. Self-host is BYOK and has no plan tiers, so the plan/"Managed" badge is not
// shipped. The public export's publish/ overlay replaces components/PlanBadge.tsx with this no-op.
// Props are accepted-and-ignored (not `{}`) so this stub's signature keeps matching whatever the
// real Cloud-side PlanBadge accepts (e.g. `workspace`) — `vite build` (esbuild) does not
// type-check, so a signature drift here was silently invisible until `tsc --noEmit` ran.
export default function PlanBadge(_props: Record<string, unknown>) {
  return null;
}
