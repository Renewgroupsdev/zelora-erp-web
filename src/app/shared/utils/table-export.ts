import { ApiDataService } from '../../core/http/api.service';
import { ExportFormat, TableColumn, TableRow } from '../models/common-components.model';
import { fileStamp, saveBlob } from './export.util';

/** Rows with their on-screen columns (no action buttons). `lead` cells become the name plus an ID column. */
export function exportTable(columns: TableColumn[], rows: TableRow[]): { headings: string[]; rows: string[][] } {
  const shown = columns.filter(c => c.type !== 'quickActions' && c.type !== 'rowActions' && c.type !== 'action');
  const hasLead = shown.some(c => c.type === 'lead');
  const text = (v: unknown) => String((v && typeof v === 'object' && 'name' in v ? (v as { name: string }).name : v) ?? '');
  return {
    headings: [...(hasLead ? ['ID / Details'] : []), ...shown.map(c => c.header)],
    rows: rows.map(row => {
      const lead = shown.map(c => c.type === 'lead' ? row[c.key] as { subtitle?: string } | undefined : undefined).find(Boolean);
      return [...(hasLead ? [lead?.subtitle ?? ''] : []), ...shown.map(c => text(row[c.key]))];
    }),
  };
}

/** Downloads the rows as Excel or PDF (built by the API). `failed` gets a readable message. */
export function downloadTable(
  api: ApiDataService, format: ExportFormat, title: string, columns: TableColumn[], rows: TableRow[], failed: (message: string) => void,
): void {
  if (!rows.length) return failed('Nothing to export.');
  const table = exportTable(columns, rows);
  const file = `${title.toLowerCase().replace(/\s+/g, '_')}_${fileStamp()}.${format}`;

  api.POST_BLOB('exports/table', { format, title, ...table }).subscribe({
    next: (blob: Blob) => saveBlob(blob, file),
    error: async (err: { error?: Blob }) => {
      let message = 'Could not export. Please try again.';
      try { message = JSON.parse(await err.error!.text()).message || message; } catch { /* not a JSON answer */ }
      failed(message);
    },
  });
}
