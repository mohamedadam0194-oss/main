import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_ITEMS, FUNCTIONAL, EDGE } from './matrix';

const root = join(__dirname, '../..');
describe('acceptance matrix integrity', () => {
  it('tracks F01–F20 and E01–E13 individually, once each', () => {
    expect(FUNCTIONAL.map((i) => i.id)).toEqual(Array.from({ length: 20 }, (_, n) => `F${String(n + 1).padStart(2, '0')}`)); expect(EDGE.map((i) => i.id)).toEqual(Array.from({ length: 13 }, (_, n) => `E${String(n + 1).padStart(2, '0')}`));
  });
  it('every locator names a real test file containing that exact test title fragment (a renamed or deleted test breaks this)', () => {
    const bad: string[] = [];
    for (const i of ALL_ITEMS) for (const l of i.locators) { const f = join(root, l.file); if (!existsSync(f)) { bad.push(`${i.id}: no file ${l.file}`); continue; } if (!readFileSync(f, 'utf8').includes(l.match)) bad.push(`${i.id}: "${l.match}" not in ${l.file}`); }
    expect(bad).toEqual([]);
  });
  it('an item with no automated evidence is blocked with a stated need, and nothing is claimed that has neither', () => {
    for (const i of ALL_ITEMS) { if (i.locators.length === 0) expect(i.blocked, `${i.id} has neither tests nor a blocked reason`).toBeTruthy(); if (i.blocked) { expect(i.blocked.reason.length).toBeGreaterThan(20); expect(i.blocked.needs.length).toBeGreaterThan(10); } expect(i.expected.length).toBeGreaterThan(20); }
  });
});
