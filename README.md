# sora

**A wind harp you can play in the browser.** Thirteen strings stand in a slate-blue sky. Wind made of fine streamlines moves across them, and the strongest gusts sound a string on their own. Sweep your hand across the strings to pluck them, drift slowly to bow, or press `1`–`0`. Each strike throws sparks and rings into the air, and the synthesised voice rings out into a generated room.

The page opens silent. Sound starts only when you press **Sound**, and the button says "on" only while audio is actually running.

## Controls and seeds

| Control | What it does |
| --- | --- |
| Pointer / touch | A fast, square crossing plucks; a slow drift bows. Your hand also stirs the wind particles. |
| `1`–`0`, `←` `→`, `Space` | Pluck strings, move focus, pluck the focused string |
| Weather | *Still*, *Night Breeze*, *Ridge*, *Monsoon*, plus gust intensity |
| Tuning | *Pentatonic*, *Hirajoshi*, *Lydian* |
| Seed | Fixes the wind field, gust timing, detuning, particle paths, sparks and noise |
| Copy link | The weather, tuning, intensity, seed and volume go into the URL hash, for example `#mode=lydian&wind=ridge&gust=0.70&seed=42&vol=0.70` |

The same seed gives the same wind, the same gust-sounded notes and the same detuning. Sound and pause are never stored in a link.

## Run it

```sh
npm ci            # install exact locked versions
npm run dev       # dev server with hot reload
npm run typecheck # tsc --noEmit
npm test          # vitest run (rng, state, physics, melody)
npm run build     # typecheck + production bundle in dist/
npm run preview   # serve dist/
npm run check     # typecheck + test + build
```

## Architecture

```
src/
  rng.ts       seeded PRNG streams, value noise, safeDt: the only randomness
  physics.ts   strings (Verlet wave equation), wind field, gesture crossing, cooldowns
  melody.ts    scales, seeded detune, sympathetic voicing, deterministic phrase
  audio.ts     Web Audio: unlock/mute gate, modal voices, room + delay, limiter, voice stealing, dispose
  state.ts     typed state, pure reduce() transitions and invariants, hash (de)serialisation
  flow.ts      curl-noise streamline particles (hero + weather panels)
  scene.ts     canvas sculpture: body, strings, glow, sparks, rings, hand trail, intro
  reveal.ts    scroll-entrance choreography (one IntersectionObserver)
  loop.ts      rAF loop with clamped dt and start/stop gating
  input.ts     pointer + keyboard → plain intents
  ui.ts        DOM controls, bound to the store
  main.ts      lifecycle wiring and teardown
tests/         vitest unit tests
docs/craft.md  design notes: palette, synthesis, melody rules, physics invariants
```

Data flows one way: **input → physics → strike events → scene + audio**. **state → modules** happens through `applyState`. Rendering code never touches DOM controls, and UI code never touches physics.

## Source archive

`node_modules/` and `dist/` are git-ignored. To export a clean source zip:

```sh
# inside a git checkout (respects .gitignore)
git archive --format=zip -o sora-src.zip HEAD

# without git: bsdtar (Windows 10+ C:\Windows\System32\tar.exe, macOS tar)
tar -a -cf ../sora-src.zip --exclude=node_modules --exclude=dist --exclude=*.zip .

# without git on Linux (GNU tar cannot write zip)
zip -r ../sora-src.zip . -x 'node_modules/*' 'dist/*' '*.zip'
```

## Author

Built by [@nirbhontop](https://github.com/nirbhontop).
