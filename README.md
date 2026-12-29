# npm-publishable

Check whether npm will let you publish a package, including whether its name is “too similar to existing packages”.

```console
$ npx npm-publishable socketio-client patios @you/patios
socketio-client  refused
  Same as socket.io-client apart from punctuation
patios           likely
  Edit distance 2 from axios, which has 257245 dependents
@you/patios      clear
  npm doesn’t compare scoped names
```

npm compares names only when you publish, and `npm publish --dry-run` skips it.

Requires Node.js 22 or later. Only npm’s public registry is supported.
The command follows `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` on Node.js 24.14 or later.

## Check a package

Without a name, it checks the `package.json` in the current directory.

```sh
npx npm-publishable && npm publish
```

It fails if the package is `private` or its version has already been published.
A package that isn’t on npm yet also gets its name checked.

| Option             | Meaning                                 |
| ------------------ | --------------------------------------- |
| `--ignore-private` | Check the package even if it is private |
| `-h`, `--help`     | Show help                               |

## Results

| Result    | Meaning                                                          |
| --------- | ---------------------------------------------------------------- |
| `taken`   | The name is in use.                                              |
| `refused` | npm is known to refuse it.                                       |
| `likely`  | Edit distance 1 or 2 from a package with 700 or more dependents. |
| `maybe`   | Edit distance 1 or 2 from a package with 500 to 699 dependents.  |
| `clear`   | Nothing found. Only publishing can confirm it.                   |

A name is `refused` if it is invalid or reserved, has been refused before, differs from another package only in punctuation, or is within [edit distance](https://en.wikipedia.org/wiki/Levenshtein_distance) 2 of a package that has blocked another name.

The command exits with 1 if anything is `taken`, `refused` or `likely`, and 2 if the check itself fails.

## How names are compared

npm documents [the punctuation rule](https://blog.npmjs.org/post/168978377570/new-package-moniker-rules) but not the edit distance one.
We worked it out from 141 refusals reported on GitHub from April to November 2026, which are listed in [`refusals.json`](data/refusals.json).

Unpublished packages count for the punctuation rule but not for edit distance.

Dependents are counted by [ecosyste.ms](https://packages.ecosyste.ms), which includes `devDependencies`.

The popular packages are updated daily in the [`data` release](https://github.com/Snowflyt/npm-publishable/releases/tag/data), and the names of unpublished packages every four hours on GitHub Pages.
Every check downloads the latest copy, so an old version of this tool still gives current results.

If your name is refused, use a scope, as in `@you/name`.
npm doesn’t compare scoped names.

## Use it from code

```typescript
import { checkName, checkPackage } from "npm-publishable";

await checkName("socketio-client");
// => { name: "socketio-client", verdict: "refused", reasons: ["Same as socket.io-client apart from punctuation"] }

await checkPackage("packages/core");
// => { name: "my-core", verdict: "refused", reasons: ["1.2.0 has already been published"] }
```

## License

MIT. The snapshot in the [`data` release](https://github.com/Snowflyt/npm-publishable/releases/tag/data) is derived from [ecosyste.ms](https://ecosyste.ms) data and licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
