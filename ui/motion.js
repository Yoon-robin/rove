// What the window's top and the layer over it both move by. How long and along which curve is said in
// robin-ui.css alone (--rk-t-…, --rk-ease); read when first needed, so opening the window does not wait for it.
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const said = {};
const token = (name) => said[name] ??= getComputedStyle(document.documentElement).getPropertyValue(`--rk-${name}`).trim();
// t: move (to another place), open (a box, what is in it), leave (what goes)
const timing = (t, more) => ({ duration: parseFloat(token(`t-${t}`)), easing: token("ease"), ...more });
