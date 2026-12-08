<!-- What an engine's code must look like (the contract slot of engine_build/repair/improve.md). -->
Contract: define exactly one function
function createEngine(root, params, kit) {
  // Build the drawing ONCE here, e.g.  const { ctx, width, height } = kit.canvas(300);
  return {
    update(params) { /* redraw everything for these params; called after every control change */ },
    step() { /* ONLY for kind "stepper" or "simulation": advance one step, return true when finished */ },
    reset(params) { /* ONLY together with step(): go back to the start for these params */ },
    state() { return { /* the values listed under "state", plus anything useful */ }; },
    stepInterval: 600, // optional: ms between steps while playing (16 for smooth animation)
  };
}
The controls are built for you from the params (sliders, checkboxes, selects), plus ⏮ ▶/⏸ ⏭ when step() exists and a ↺ reset button. Never build your own controls for the params. `params` is ONE live object (the same one in createEngine, update, reset) that always holds the current values; state() should read from it.

kit (provided, use it):
- kit.canvas(height = 300) -> {canvas, ctx, width, height}: a crisp canvas as wide as root. Create it once in createEngine.
- kit.clear(ctx)
- kit.plot(ctx, {x: [min, max], y: [min, max], xLabel, yLabel}) -> p. p.x(value) and p.y(value) map data to pixels; p.axes(); p.line(fn or [[x, y], ...], color, lineWidth); p.area(fn, from, to, color); p.point(x, y, color, label); p.text(label, x, y, color). Each returns p, so calls chain.
- kit.bars(ctx, values, {highlights: {index: color}, pointers: {label: index}, height, maxValue}): an array drawn as labelled bars (for algorithms).
- kit.label(text) -> {set(text)}: a line of text under the drawing, e.g. "comparisons: 4".
- kit.colors.{chalk, dim, faint, pink, yellow, mint, lavender, orange, red}, kit.palette (a list), kit.font, kit.format(number, digits).
- kit.schema: the param list with each param's min/max/default (use it to choose fixed axes).

Look and rules:
- FIXED FRAME OF REFERENCE: the student must see the OBJECT change, not the axes. Choose the axes and scale ONCE in createEngine and never recompute them from the current params: a view that re-centres or rescales on every change shows nothing.
- Size that fixed view for the DEFAULT setting (kit.schema has each param's default/min/max), NOT for the extremes: the default should fill roughly half to two-thirds of the view, with room to move. Extreme settings may then run off the edges: draw what fits (clip) and add a short note such as "peak off the chart ↑". Example for a normal distribution with defaults mean 0, sd 1 and mean range -5..5: x from -6 to 6 and y from 0 to 0.6; moving the mean slides the bell, a bigger σ makes it visibly wider and lower, a small σ pokes out of the top.
- CORRECT NUMBERS: every number shown or returned by state() must be mathematically right. Double-check formulas and constants, and sanity-check against a known value (e.g. the area within ±1σ of any normal distribution is 0.6827, P = ½(erf(b/√2) − erf(a/√2)) for a standard normal).
- It is shown on a DARK GREEN chalkboard with a transparent background: light strokes and text (kit.colors), never dark colours. Text at least 13px.
- At most 360px tall; as wide as root.
- Robust for EVERY value inside and beyond the param ranges, including extremes such as 0, negative numbers, equal values and empty text: never divide by zero, never show NaN, never loop forever or recurse without bound. Show something sensible instead (e.g. sd = 0 -> a vertical spike plus a short note).
- No network (fetch, XMLHttpRequest and WebSocket are blocked), no external images, no alert/prompt/confirm, no storage, no document.write.
- A library from https://cdnjs.cloudflare.com/, https://cdn.jsdelivr.net/ or https://unpkg.com/ only if it really helps (the kit is usually enough), with an exact version in the URL.
- Plain modern JavaScript, under 8000 characters, readable variable names.
