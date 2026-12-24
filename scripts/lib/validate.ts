import type { Network, Op } from '../../src/core/types.ts';

const OPS: Op[] = ['kmb', 'ctb', 'gmb', 'nlb', 'mtrbus', 'lrt', 'mtr', 'tram', 'peak', 'ferry', 'resbus'];

/** Reasons not to publish this data. Empty = safe. */
export function problems(net: Network): string[] {
  const out: string[] = [];
  if (net.patterns.length < 3000) out.push(`only ${net.patterns.length} routes (expected 3000+)`);
  for (const op of OPS) if (!net.patterns.some((p) => p.op === op)) out.push(`no routes for ${op}`);
  const unknown = new Set(net.patterns.flatMap((p) => p.freq ?? []).map((f) => f[0]).filter((s) => s !== '*' && !net.services[s]));
  if (unknown.size) out.push(`unknown service days: ${[...unknown].slice(0, 5).join(', ')}`);
  if (!net.walk || net.walk.lines.length < 200_000) out.push('streets to walk along are missing: is public/map complete?');
  return out;
}
