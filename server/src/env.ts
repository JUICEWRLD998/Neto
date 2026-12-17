import fs from "node:fs";

/**
 * Reads KEY=value lines from a file into process.env, so secrets such as the OpenRouter key can live in
 * server/.env without a dependency. A variable that is already set is never overridden, so a real
 * environment variable (a host's secret store, a shell export) always wins over the file.
 * Returns the names it set. A missing or unreadable file is not an error. Values are never logged.
 */
export function loadDotEnv(file = new URL("../.env", import.meta.url)): string[] {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const set: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const name = line.slice(0, eq).replace(/^export\s+/, "").trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || process.env[name] !== undefined) continue;
    let value = line.slice(eq + 1).trim();
    const quoted = value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.endsWith(value[0]);
    if (quoted) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, ""); // an unquoted value ends at a trailing comment
    process.env[name] = value;
    set.push(name);
  }
  return set;
}
