// Registry of station sources, in display order. Ecowitt, Tempest and Netatmo (Task 7) slot in between Ambient and Weather Underground.
import ambient from './ambient.js';
import wu from './wu.js';
import file from './file.js';

export { StationError } from './errors.js';

export const SOURCES = [ambient, wu, file];

export function getSource(id) {
  return SOURCES.find((s) => s.id === id);
}
