import { describe, it, expect } from 'vitest';
import { listFlaggedOperations, listPlatformEndpointPaths } from '../src/openapi/graph.js';

/**
 * DAI-362: the platform's deployment step builds no page for an operation the spec marks `x-excluded`,
 * and a page reachable by URL for one it marks `x-hidden`. The URL plan predicts those pages the same way,
 * so redirects never point at an excluded endpoint's missing page.
 */

const SPEC = [
  'openapi: 3.0.3',
  'info: { title: Plants, version: 1.0.0 }',
  'paths:',
  '  /plants:',
  '    get: { summary: List plants }',
  '  /plants/{id}:',
  '    patch: { summary: Rename plant, x-hidden: "true" }',
  '    delete: { summary: Delete plant, x-hidden: true }',
  '  /plants/audit:',
  '    get: { summary: Audit plants, x-excluded: true }',
  '  /plants/both:',
  '    get: { summary: Both flags, x-hidden: true, x-excluded: true }',
  '  /plants/legacy:',
  '    x-hidden: true',
  '    get: { summary: Legacy plants }',
].join('\n');

describe('spec flags in the URL plan', () => {
  it('predicts no page for an x-excluded operation and keeps x-hidden ones', () => {
    expect(listPlatformEndpointPaths(SPEC, 'api/plants.yaml', [])).toEqual([
      'api/get-plants',
      'api/patch-plants-id',
      'api/delete-plants-id',
      'api/get-plants-legacy',
    ]);
  });

  it('lists the flagged operations for the report, excluded winning over hidden', () => {
    expect(listFlaggedOperations(SPEC, 'api/plants.yaml')).toEqual([
      { operation: 'PATCH /plants/{id}', flag: 'hidden' },
      { operation: 'DELETE /plants/{id}', flag: 'hidden' },
      { operation: 'GET /plants/audit', flag: 'excluded' },
      { operation: 'GET /plants/both', flag: 'excluded' },
    ]);
  });
});
