# Craft notes

## Palette and type
- Paper `#f3efe7`, ink `#21292c`, stage `#cddde2`, sky `#7fa7b7`, a single accent `#2f6278` (slate blue).
  The accent appears only on resonance (string glow, rings, sparks) and on focus and selection.
- Instrument Serif for display, with one italic accent word per heading. Inter Tight for UI, JetBrains Mono for labels and live readouts.
- Paper grain is an inline SVG `feTurbulence` multiplied over the page.

## Physics invariants (`physics.ts`, tested)
- Each string has 32 points and is integrated at a fixed 120 Hz with Verlet steps. Tension c² = 0.45 is below 1, so the wave equation stays stable.
- The Laplacian reads the previous-step neighbour. An earlier in-place update was unstable.
- Displacement is clamped to ±42 px. If a non-finite value appears, the string resets to rest.
- Frame deltas go through `safeDt`: NaN, negative and infinite deltas count as 0, and spikes such as tab switches are capped at 50 ms.
- Cooldowns: pluck 70 ms, bow 180 ms, wind 1.6 s per string with a 420 ms gap across the whole harp.
- Wind load ∝ v², plus a small vortex-shedding term kept off the strings' natural frequency.

## Determinism (`rng.ts`)
- Every subsystem draws from `stream(seed, SALT.x)`, so extra draws in one subsystem never shift another.
- `freshSeed()` (crypto) is the only entropy, and it runs only when someone presses **New seed**.
- Seeded subsystems: wind noise, gust chimes, detune, flow-field waves and respawns, sparks, the audio noise buffer, the impulse response and per-note jitter.
- Two exceptions: the frame rate and pointer timing are not seeded. Visual particle positions therefore depend on how a session is played, but the wind field they follow does not.

## Melody rules (`melody.ts`)
- Strings follow scale degrees from bass to treble: Pentatonic from D3, Hirajoshi from E3, Lydian from F3.
- Each string has a seeded detune within ±3.5 cents.
- When a strong gust sounds a string, a quiet partner may join it. The partner is the first available string an octave, a fifth, an octave plus a fifth, or a fourth above.
- "Play a phrase" plays nine notes drifting upward in groups of three. It is a pure function of the seed.

## Synthesis (`audio.ts`)
- A voice is four sine partials (ratios 1, 2.004, 3.011 and 4.027), each with its own exponential decay. Low notes ring longer.
- Excitation for a pluck is a 45 ms band-passed noise burst whose brightness follows the crossing angle. A bow or wind note swells through a resonator with Q 28.
- Signal path: voices → stereo pan by string position → a dry bus plus a send to a 3.4 s generated convolution and a 0.37 s low-passed feedback delay → master → limiter.
- At most 18 voices play. When a new one is needed, the oldest fades out over 30 ms. Nodes disconnect when their sources end, and `dispose()` closes the context.
- Unlock and mute gate: the AudioContext is created on the first click of **Sound**. Muting fades out and then suspends. A hidden tab suspends audio, and the state reducer refuses to unmute while paused.

## Motion
- The loop runs only while the hero or weather panel is on screen and the tab is visible.
- Device tiers: coarse pointers and machines with four or fewer cores get a lower DPR and 60 % of the particles. Sustained slow frames remove another 30 % of the particles each time, down to a minimum of 30 %.
- Reduced motion (the OS setting or the footer toggle): ambient sway drops to 20 %, fewer and calmer particles, and no CSS animations or entrance transitions. Direct pluck feedback stays.
