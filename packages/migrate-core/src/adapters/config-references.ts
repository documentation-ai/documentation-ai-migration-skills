/**
 * References inside a JSON config split across files (`{ "$ref": "./fr.json" }`), read by one rule
 * wherever a config is read: the Mintlify adapter, and the source manifest that counts its pages.
 */
import { posix } from 'node:path';

/**
 * docs.json split across files: an object `{ "$ref": "./fr.json" }` stands for that file's content,
 * wherever it appears (Mintlify's own docs keep each language and the redirects in files of their
 * own), read relative to the file that names it, or to the repository's root when it starts with `/`;
 * keys beside the reference override the file's. `file` is the naming file's path in the repository,
 * and `read` gives a file's content by that path, or undefined when the repository has no such file.
 * A reference outside the repository, to a file that is not there, or back to one already being read
 * is left out and listed in `unresolved`. The adapter and the source manifest read references by
 * this one rule.
 */
export function withReferences(value: unknown, file: string, read: (path: string) => unknown, unresolved: string[], reading: readonly string[] = [file]): unknown {
  if (Array.isArray(value)) return value.map((item) => withReferences(item, file, read, unresolved, reading));
  if (!value || typeof value !== 'object') return value;
  const { $ref: reference, ...rest } = value as Record<string, unknown>;
  const resolved = Object.fromEntries(Object.entries(rest).map(([key, item]) => [key, withReferences(item, file, read, unresolved, reading)]));
  if (typeof reference !== 'string') return resolved;
  const target = posix.normalize(reference.startsWith('/') ? reference.slice(1) : posix.join(posix.dirname(file), reference));
  const content = target === '..' || target.startsWith('../') || reading.includes(target) ? undefined : read(target);
  if (content === undefined) { unresolved.push(reference); return resolved; }
  const loaded = withReferences(content, target, read, unresolved, [...reading, target]);
  return Object.keys(resolved).length && loaded && typeof loaded === 'object' && !Array.isArray(loaded) ? { ...loaded, ...resolved } : loaded;
}
