#!/usr/bin/env node
import http from "node:http";
import { parseArgs, styleText } from "node:util";

import { checkName, checkPackage } from "./index.ts";

try {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Missing before Node.js 24.14
  http.setGlobalProxyFromEnv?.();

  const { positionals: names, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      "ignore-private": { type: "boolean", default: false },
    },
  });

  if (values.help) {
    console.log(`Usage:
  npm-publishable            Check the package in the current directory
  npm-publishable <name>...  Check names for new packages

Results:
  taken    The name is in use
  refused  npm is known to refuse it
  likely   npm will probably refuse it
  maybe    npm might refuse it
  clear    Nothing found, though only publishing can confirm it

Options:
  --ignore-private  Check the package even if it is private
  -h, --help        Show this help

Exits with 1 if anything is taken, refused or likely to be refused, and 2 if the check fails.`);
    process.exit();
  }

  const targets = names.length ? names : ["."];
  const width = Math.max(...targets.map((target) => target.length));
  for (const target of targets) {
    const { name, reasons, verdict } =
      names.length ?
        await checkName(target)
      : await checkPackage(target, { ignorePrivate: values["ignore-private"] });
    const color =
      verdict === "clear" ? "green"
      : verdict === "maybe" ? "yellow"
      : "red";
    console.log(`${name.padEnd(width)}  ${styleText(color, verdict)}`);
    for (const reason of reasons) console.log(`  ${reason}`);
    if (verdict !== "clear" && verdict !== "maybe") process.exitCode = 1;
  }
} catch (error) {
  const { cause, message } = error as Error & { cause?: NodeJS.ErrnoException };
  console.error(cause ? `${message}: ${cause.message || cause.code}` : message);
  process.exitCode = 2;
}
