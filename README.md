<!-- repo-hero -->
<a href="https://noisemaker.graphics/"><img src="docs/hero.jpg" alt="Noisemaker for Hydra" width="100%"></a>

<sub>Open source from <a href="https://noisefactor.io">Noise Factor</a> &middot; <a href="https://github.com/noisefactorllc">more projects</a></sub>

# Noisemaker for Hydra

Noisemaker for Hydra is an experimental demo fork of the Hydra web editor. It allows mixed native use of Hydra and [Noisemaker](https://noisemaker.graphics/) in the same programs. The Noisemaker engine takes Hydra from WebGL 1 to 2, adds a WebGPU render target, and mixes in a library of 100+ effects including stateful simulations and particle systems.

The fork replaces Hydra's renderer and editor. It ports Hydra's built-in effects to Noisemaker definition format. Noisemaker programs are written in Polymorphic DSL, a similar but more verbose live coding dialect.

This is intended to be an interesting tech demo only, illustrating how Noisemaker engine can be dropped in to other projects for interoperability. In this example, Noisemaker and Hydra are able to share a native shader graph.

## Status

The current measured support is the [compatibility report](https://github.com/noisefactorllc/noisemaker-for-hydra/issues/5). Known qualification limits are the [issues labelled `gap`](https://github.com/noisefactorllc/noisemaker-for-hydra/issues?q=is%3Aissue+label%3Agap). The earlier `docs/COMPATIBILITY.md` and `docs/COMPLETION_GAPS.md` are historical records of past audits; they were removed in 634d374 and remain in the Git history.

## Run locally

```sh
npm install
npm run dev
```

Open <http://localhost:5173/>.

## A Hydra sketch using Polymorphic DSL

```text
search hydra, render

noise(scale: 5)
  .write(o0)

render(o0)
```

## Chain Hydra's noise to complex effects from Noisemaker

```text
search hydra, points, render

noise(scale: 5)
  .pointsEmit()
  .flow()
  .pointsRender()
  .write(o0)

render(o0)
```

## Verify

```sh
npm run build
npm test
```

The test suite covers editor evaluation, Noisemaker AST mutation, renderer lifecycle, removal of legacy execution paths, and browser compilation of default and URL-encoded sketches.

Rendered parity runs every effect in the published Noisemaker catalog through the raw engine and through this fork's runtime, at the engine release pinned in `scripts/generate-parity-cases.mjs`, and requires the frames to match exactly. It needs Chrome on a GPU host, and CI runs it on every push (`.github/workflows/parity-gate.yml`):

```sh
CHROME=/path/to/chrome GATE_GL_BACKEND=native npm run test:parity
```

## Engine bundle

The browser loads the companion engine bundle from `public/_engine/hydra-synth.js`. The historical bundle filename is retained as an internal runtime path. The repository and package are named `noisemaker-for-hydra` and `noisemaker-for-hydra-synth`.

## Upstream

This fork is based on the [Hydra web editor](https://github.com/hydra-synth/hydra) and retains its AGPL license and attribution history.
