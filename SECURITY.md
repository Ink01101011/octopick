# Security policy

## Reporting a vulnerability

Please report it privately, not in a public issue or pull request:
[report a vulnerability](https://github.com/Ink01101011/octopick/security/advisories/new)
(the repository's **Security** tab, **Report a vulnerability**).

Useful in a report: the version, the operating system and the Node or Python version, what an attacker controls, the
smallest steps or files that show it, and what happens. Leave out real keys, tokens and private data.

The report stays private between you and the maintainers until a fix is released. Fixes are described in the
[changelog](CHANGELOG.md) and, where it matters to users, in a GitHub security advisory that credits you unless you ask
otherwise.

## Supported versions

Fixes go into a new release of the `octopick` packages on npm and PyPI.
Only the latest release is supported, so please check that it still shows the problem.

## What counts

- The file index reads, or gives the text of, a file outside its root, or a file behind a link.
- It reads a file that it says it leaves out: one of the secret names in the
  [limits of the file index](README.md#limits-of-the-file-index), or a path you put in `ignore`.
- A file, a document, a query or stored data made by someone else runs code, or makes a call hang or take far more time
  or memory than its size explains.
- Damaged stored data is taken as a valid table and gives wrong rows.

The limits that the README lists are known and are not vulnerabilities: for example, the list of secret names is not
complete. Octopick does not decide who may see a document; the program that uses it does.
