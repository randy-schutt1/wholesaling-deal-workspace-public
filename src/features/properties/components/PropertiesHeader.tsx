/**
 * Page header: title, subtitle, and the three record-level actions.
 *
 * Only one control is amber. Export and Import move data that already exists; Add Property
 * is the one that starts new work, so it is the one that gets the accent.
 */

import { PageHeader } from '../../../components/PageHeader';
import { Icon } from '../../../components/icons';
import { DownloadIcon } from './listIcons';
import { PropertiesViewToggle } from './PropertiesViewToggle';

export function PropertiesHeader({ onExport, onImport, onAdd }: {
  onExport: () => void;
  onImport: () => void;
  onAdd: () => void;
}) {
  return (
    <PageHeader
      title="Properties"
      subtitle="All your leads and properties in one place."
      actions={
        <>
          <PropertiesViewToggle />
          <button type="button" className="pp-btn" onClick={onExport}>
            <DownloadIcon size={15} />
            Export
          </button>
          <button type="button" className="pp-btn" onClick={onImport}>
            <Icon name="upload" size={15} />
            Import
          </button>
          <button type="button" className="pp-btn primary" onClick={onAdd}>
            <span aria-hidden="true">+</span>
            Add Property
          </button>
        </>
      }
    />
  );
}
