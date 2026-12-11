/**
 * Parsing the whitelist textarea. Kept separate from the tree code so it can be
 * unit-tested without a chain connection: pasted lists carry blank lines,
 * trailing spaces, duplicates and the odd `#` comment.
 */
export function parseAddressLines(text: string): string[] {
  const seen = new Set<string>();
  const addresses: string[] = [];

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    if (seen.has(line)) continue;
    seen.add(line);
    addresses.push(line);
  }

  return addresses;
}
