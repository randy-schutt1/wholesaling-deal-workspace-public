/**
 * Page header: product title, section subtitle, and the screen's own controls.
 *
 * The subtitle is a real heading rather than decorative text so the page announces which
 * section it is — screen readers and the e2e suite both look for it.
 */

import type { ReactNode } from 'react';

export function PageHeader({ title, subtitle, actions }: {
  title: string; subtitle: string; actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-header-titles">
        <h1>{title}</h1>
        <h2 className="page-subtitle">{subtitle}</h2>
      </div>
      {actions && <div className="page-header-actions">{actions}</div>}
    </header>
  );
}
