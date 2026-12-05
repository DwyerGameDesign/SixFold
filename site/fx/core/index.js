// pixelfx core, trimmed for Sixfold: the frame, painter, colors and particle sim that the bundled
// effects use. Characters, acts and backdrops are left out. From https://github.com/patch-gg/pixelfx (MIT, see ../LICENSE).

export * from "./math.js";
export * from "./color.js";
export * from "./particles.js";
export * from "./shapes.js";
export { Particles, Bits, Lights, Blazes, P, PF, B, GRAVITY, FIRE_RAMP, SMOKE_RAMP, sparkle, flare, band, crystal } from "./sim.js";
export { Painter } from "./painter.js";
export { FONTS, textWidth } from "./font.js";
export { createFrame, clearFrame, createFx, composite, painterFor, resolveOptions } from "./fx.js";
