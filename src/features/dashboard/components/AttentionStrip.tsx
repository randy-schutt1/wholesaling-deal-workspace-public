/**
 * Needs-Attention strip.
 *
 * The product brief lists things the dashboard must surface that no other card on this
 * screen owns — stalled pipeline stages, buyer-side risk, ranked opportunities missing key
 * analysis, offers nearing expiry. They are rendered here as a compact row rather than a
 * full card so the command centre keeps its calm: severity is a small dot plus a word, and
 * the strip disappears entirely when the engine finds nothing.
 *
 * Content comes from `needsAttentionService`; this component knows no rules of its own.
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AttentionSignal } from '../../../domain/dashboard';
import { Icon } from '../../../components/icons';

const SEVERITY_ICON = { CRITICAL: 'alert', WARNING: 'info', INFO: 'circle' } as const;

export function AttentionStrip({ signals, collapsedCount = 3 }: {
  signals: AttentionSignal[]; collapsedCount?: number;
}) {
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState(false);
  if (signals.length === 0) return null;

  const shown = expanded ? signals : signals.slice(0, collapsedCount);
  const hidden = signals.length - shown.length;

  return (
    <section className="attention-strip" aria-labelledby="attention-heading">
      <h3 id="attention-heading" className="attention-heading">
        <Icon name="search" size={14} />
        Needs attention
      </h3>
      <ul className="attention-list">
        {shown.map((s) => (
          <li key={s.id}>
            <button
              type="button" className={`attention-chip sev-${s.severity.toLowerCase()}`}
              onClick={() => navigate(s.href)} title={s.detail}
            >
              <Icon name={SEVERITY_ICON[s.severity]} size={13} />
              <span>{s.title}</span>
            </button>
          </li>
        ))}
        {hidden > 0 && (
          <li>
            <button type="button" className="attention-more" onClick={() => setExpanded(true)}>
              +{hidden} more
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}
