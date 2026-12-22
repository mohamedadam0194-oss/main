import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('next/link', () => ({ default: ({ href, children, ...r }: { href: string; children: React.ReactNode }) => <a href={href} {...r}>{children}</a> }));
import { ExportLinks } from '@/components/ui/export-links';
import { ImportWizard } from '@/components/orders/import-wizard';

const html = (e: React.ReactElement) => renderToStaticMarkup(e);

describe('export links', () => {
  it('keep every filter, drop paging and view state, and add the format', () => {
    const h = html(<ExportLinks endpoint="/api/export/orders" params={{ q: 'ali', status: 'New', page: '4', ppage: '2', size: '10', cols: 'order_number', sort: 'customer_name', dir: 'asc' }} extra={{ scope: 'all' }} />);
    expect(h).toContain('href="/api/export/orders?q=ali&amp;status=New&amp;sort=customer_name&amp;dir=asc&amp;scope=all&amp;format=xlsx"'); expect(h).toContain('format=csv');
    for (const dropped of ['page=', 'ppage=', 'size=', 'cols=']) expect(h).not.toContain(dropped);
    expect(h).toContain('download'); expect(h).toContain('role="group"');
  });
  it('works with no filters', () => { expect(html(<ExportLinks endpoint="/api/export/pending" params={{}} />)).toContain('href="/api/export/pending?format=csv"'); });
});

describe('import wizard (first step)', () => {
  it('offers the templates, accepts only xlsx/csv, explains that nothing is saved yet, and shows no commit control before a file is checked', () => {
    const h = html(<ImportWizard />);
    expect(h).toContain('/api/import/template?format=xlsx'); expect(h).toContain('/api/import/template?format=csv'); expect(h).toContain('accept=".xlsx,.csv"');
    expect(h).toContain('Nothing is saved until you confirm'); expect(h).toContain('Read file'); expect(h).not.toContain('Import 0'); expect(h).not.toContain('4. Import');
    expect(h).toMatch(/type="file"[^>]*required|required[^>]*type="file"/);
  });
});
