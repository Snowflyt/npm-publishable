import { readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

/**
 * - `taken`: The name is in use.
 * - `refused`: npm is known to refuse it.
 * - `likely`: npm will probably refuse it, going by the refusals people have reported.
 * - `maybe`: The same, but reports go either way.
 * - `clear`: Nothing found. Only publishing can confirm it.
 */
export type Verdict = "taken" | "refused" | "likely" | "maybe" | "clear";

export interface Check {
  name: string;
  verdict: Verdict;
  reasons: string[];
}

interface Snapshot {
  /** Published packages with 500 or more dependents on ecosyste.ms, which counts devDependencies. */
  dependents: Record<string, number>;
  /** npm will probably refuse a name close to a package with this many dependents. */
  likely: number;
  /** Refusals reported on GitHub since April 2026. */
  refusals: { name: string; similarTo: string[]; date: string; url: string }[];
}

/**
 * Find which of these packages are on npm, leaving out unpublished ones.
 * npm returns at most 1,000 matches.
 */
async function findPublished(names: readonly string[]): Promise<Set<string>> {
  const response = await fetch("https://replicate.npmjs.com/_all_docs", {
    method: "POST",
    headers: { "content-type": "application/json", "content-encoding": "gzip" },
    body: gzipSync(JSON.stringify({ keys: names })), // Long names have thousands of variants
  });
  if (!response.ok) throw new Error(`npm’s package index answered ${response.status}`);
  const { rows } = (await response.json()) as { rows: { id: string }[] };
  return new Set(rows.map(({ id }) => id));
}

/**
 * Download the data that names are checked against. CI updates it every day.
 * It stays out of the package so that an old version doesn’t clear names npm now refuses.
 */
async function fetchSnapshot(): Promise<Snapshot> {
  const response = await fetch(
    "https://github.com/Snowflyt/npm-publishable/releases/download/data/snapshot.json.gz",
  );
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for snapshot.json.gz`);
  return (await new Response(
    response.body!.pipeThrough(new DecompressionStream("gzip")),
  ).json()) as Snapshot;
}

/** Levenshtein distance. */
function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; ++i) {
    const current = [i];
    for (let j = 1; j <= b.length; ++j)
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    previous = current;
  }
  return previous[b.length]!;
}

/**
 * Predict whether npm will let you publish the package in a directory.
 * If it isn’t on npm yet, its name is checked with {@linkcode checkName}.
 *
 * @example
 * ```typescript
 * await checkPackage("packages/core");
 * // => { name: "my-core", verdict: "refused", reasons: ["1.2.0 has already been published"] }
 * ```
 */
export async function checkPackage(
  directory = ".",
  { ignorePrivate = false }: { ignorePrivate?: boolean } = {},
): Promise<Check> {
  const {
    name,
    private: isPrivate,
    version,
  } = JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as {
    name?: string;
    private?: boolean;
    version?: string;
  };
  if (!name || !version) throw new Error("package.json needs a name and a version");
  if (isPrivate && !ignorePrivate)
    return { name, verdict: "refused", reasons: ["package.json has “private” set"] };

  const response = await fetch(`https://registry.npmjs.org/${name.replace("/", "%2f")}`);
  if (response.status === 404) return checkName(name);
  if (!response.ok) throw new Error(`npm answered ${response.status} for ${name}`);

  const { maintainers, time, versions } = (await response.json()) as {
    maintainers?: { name: string }[];
    time: Record<string, unknown>;
    versions?: object;
  };

  // Unpublished versions stay in `time` and can’t be used again
  if (version in time)
    return { name, verdict: "refused", reasons: [`${version} has already been published`] };

  // Every version was unpublished, so npm treats the name as new
  if (!versions) return checkName(name);

  return {
    name,
    verdict: "clear",
    reasons: [`Already on npm, maintained by ${maintainers!.map((user) => user.name).join(", ")}`],
  };
}

/**
 * Predict whether npm will accept a new package name.
 *
 * @example
 * ```typescript
 * await checkName("socketio-client");
 * // => { name: "socketio-client", verdict: "refused", reasons: ["Same as socket.io-client apart from punctuation"] }
 * ```
 */
export async function checkName(name: string): Promise<Check> {
  const problem =
    name.length > 214 ? "Longer than 214 characters"
    : !/^(?:@[a-z0-9._-]+\/[a-z0-9_-]|[a-z0-9])[a-z0-9._-]*$/.test(name) ?
      "Not a valid name: use lowercase letters, digits, hyphens, dots and underscores, and start with a letter or digit"
    : isBuiltin(name) ? "Name of a Node.js module"
    : name === "node_modules" || name === "favicon.ico" ? "Reserved name"
    : undefined;
  if (problem) return { name, verdict: "refused", reasons: [problem] };

  if (name.startsWith("@"))
    return (await findPublished([name])).has(name) ?
        { name, verdict: "taken", reasons: [] }
      : { name, verdict: "clear", reasons: ["npm doesn’t compare scoped names"] };

  const [published, { likely, refusals, ...snapshot }] = await Promise.all([
    findPublished([name]),
    fetchSnapshot(),
  ]);
  const dependents = new Map(Object.entries(snapshot.dependents));

  if (published.has(name)) return { name, verdict: "taken", reasons: [] };

  const refusal = refusals.find((refusal) => refusal.name === name);
  if (refusal)
    return {
      name,
      verdict: "refused",
      reasons: [`Refused on ${refusal.date} for ${refusal.similarTo.join(", ")}: ${refusal.url}`],
    };

  // Up to three marks, like react-native-gesture-handler
  const stripped = name.replace(/[-._]/g, "");
  const variants = new Set([stripped]);
  for (const mark of "-._")
    for (let i = 1; i < stripped.length; ++i) {
      const one = stripped.slice(0, i) + mark + stripped.slice(i);
      variants.add(one);
      for (let j = i + 2; j < one.length; ++j) {
        const two = one.slice(0, j) + mark + one.slice(j);
        variants.add(two);
        for (let k = j + 2; k < two.length; ++k)
          variants.add(two.slice(0, k) + mark + two.slice(k));
      }
    }
  // Popular packages can have more marks or mix them, like socket.io-client
  for (const other of dependents.keys())
    if (other.replace(/[-._]/g, "") === stripped) variants.add(other);
  variants.delete(name);
  const sameLetters = await findPublished(Array.from(variants));

  // Unpublished packages count too, but npm only shows them one at a time.
  // Try the variants with at most one mark.
  const queue = Array.from(variants).filter((variant) => variant.length <= stripped.length + 1);
  while (queue.length)
    await Promise.all(
      queue.splice(0, 20).map(async (variant) => {
        const { ok, status } = await fetch(`https://registry.npmjs.org/${variant}`, {
          method: "HEAD",
        });
        if (ok) sameLetters.add(variant);
        else if (status !== 404) throw new Error(`npm answered ${status} for ${variant}`);
      }),
    );

  // Packages npm named for being close to a refused name.
  // It named them again whenever another close name came up, even the ones with few dependents.
  const blockers = new Map(
    refusals
      .filter(
        ({ name, similarTo }) =>
          !similarTo.some((other) => other.replace(/[-._]/g, "") === name.replace(/[-._]/g, "")),
      )
      .flatMap((refusal) => refusal.similarTo.map((blocker) => [blocker, refusal] as const)),
  );
  const close = Array.from(new Set(dependents.keys()).union(blockers))
    .filter((other) => !sameLetters.has(other) && distance(name, other) <= 2)
    .sort((a, b) => (dependents.get(b) ?? 0) - (dependents.get(a) ?? 0));

  return {
    name,
    verdict:
      sameLetters.size || close.some((other) => blockers.has(other)) ? "refused"
      : close.some((other) => dependents.get(other)! >= likely) ? "likely"
      : close.length ? "maybe"
      : "clear",
    reasons: Array.from(sameLetters, (other) => `Same as ${other} apart from punctuation`).concat(
      close.map((other) =>
        blockers.has(other) ?
          `Edit distance ${distance(name, other)} from ${other}, which blocked ${blockers.get(other)!.name}`
        : `Edit distance ${distance(name, other)} from ${other}, which has ${dependents.get(other)} dependents`,
      ),
    ),
  };
}
