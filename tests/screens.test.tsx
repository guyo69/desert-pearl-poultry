// The screens of 3 Dec 2026 render for the farm manager and the production clerk, from the fixture dashboards.
import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import manager from './fixtures/manager.json';
import clerk from './fixtures/clerk.json';
vi.mock('../src/lib/api', () => ({ rpc: vi.fn(async () => ({})), staffAdmin: vi.fn(), loadActivity: vi.fn(async () => []) }));
const { UIProvider } = await import('../src/ui/ui');
const Farm = await import('../src/views/Farm');
const Store = await import('../src/views/Store');
const M: any = { ...manager.dashboard, meters: [{ house_id: 'A', id: 1, d: manager.dashboard.today, recorded_at: new Date().toISOString(), reading: 13400, new_meter: false }],
  clerk_meds: [{ medicine_id: 1, name: 'Newcastle', unit: 'doses', category: 'Vaccine', received: 100, waiting: 20, given: 30, adjust: -5, stock: 65, counted_on: manager.dashboard.today }],
  feed_count: { id: 1, d: manager.dashboard.today, recorded_at: '', counted: 1000, diff: -12, by_name: 'Inventory Clerk' } };
const C: any = { ...clerk.dashboard, clerk_meds: M.clerk_meds, meters: M.meters };
const p = (D: any) => ({ D, version: 1, go: () => {}, signOut: () => {} });
describe('screens render', () => {
  for (const [name, D] of [['manager', M], ['clerk', C]] as const) {
    it(name, () => {
      for (const V of [Farm.ClerkHome, Farm.Water, Farm.Health, Farm.Feed, Store.StoreHome]) {
        const html = renderToString(<UIProvider><V {...p(D)} /></UIProvider>).replace(/<!-- -->/g, '');
        expect(html.length).toBeGreaterThan(100);
        if (V === Farm.ClerkHome && name === 'manager') expect(html).toContain('Entering for the production clerk');
        if (V === Farm.Water) expect(html).toContain('Water meters');
        if (V === Farm.Health) expect(html).toContain('Medicine with the production clerk');
      }
    });
  }
});
