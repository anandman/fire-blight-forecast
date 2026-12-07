// Registry of station sources, in display order.
import ambient from './ambient.js';
import ecowitt from './ecowitt.js';
import tempest from './tempest.js';
import netatmo from './netatmo.js';
import wu from './wu.js';
import file from './file.js';

export { StationError } from './errors.js';

export const SOURCES = [ambient, ecowitt, tempest, netatmo, wu, file];

export function getSource(id) {
  return SOURCES.find((s) => s.id === id);
}
