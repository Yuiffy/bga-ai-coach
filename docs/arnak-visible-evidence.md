# Arnak visible-evidence regression

The Arnak mod intentionally reports only standalone English or Chinese round and active-player labels. Conflicting labels, invalid rounds (for example, `Round 20`), and labels that disappear on a subsequent snapshot are not reported as current facts. Event history remains available. Unrecognized widget fields are not interpreted.

From the repository root, run:

    pnpm test mods/arnak/tests/arnak-parser.test.ts
    pnpm check

The targeted run passed 13 tests; the repository check passed type checking, all 123 tests, and the userscript, devtools and server builds. These use synthetic fixtures: current BGA page markup, raw fields, and live table behavior are not verified. If flattened page text does not isolate a label, the parser may leave that fact unknown.
