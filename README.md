# signalk-camera-tracker

A Signal K server plugin that keeps boat-mounted pan-tilt-zoom (PTZ) cameras pointed at a chosen target: an AIS vessel, a radar/MARPA target (through [signalk-target-fusion](https://github.com/dirkwa/signalk-target-fusion)) or a position picked on the chart. It compensates for the boat's heading, roll and pitch.

**Status: early development.** Only the project scaffold exists: the plugin loads, reads its configuration and reports status. It does not control cameras yet.

- [SPEC.md](SPEC.md): what it does and why
- [ARCHITECTURE.md](ARCHITECTURE.md): how it is built
- [docs/plans/](docs/plans/README.md): milestones and implementation plans
- [IMPLEMENTATION_CHECKLIST.md](IMPLEMENTATION_CHECKLIST.md): the workflow for changes

## Development

Requires Node 22 or later.

```sh
npm install
npm test          # type-checks the tests, then runs Vitest
npm run build     # compiles TypeScript to dist/
npm run ci-lint   # ESLint and Prettier check
npm run format    # fix formatting and lint issues
```

Camera and Signal K credentials never go into the repository.

## License

Apache-2.0
