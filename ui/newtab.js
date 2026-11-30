// Rove's new tab. What it shows comes from main (newtab.json: the search engine's name, whether it is a
// private window's (then what such a window keeps and what it does not, as Brave's says), the sites gone to most, config.cjs's links); what is typed goes to main (go?q=), which turns it into an address or a
// search the same way the address bar does.
const $ = (id) => document.getElementById(id);

$("find").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = $("q").value.trim();
  if (q) location.href = "go?q=" + encodeURIComponent(q);
});

function tile(s) {
  const a = document.createElement("a");
  a.href = s.url;
  a.title = s.url;
  const t = document.createElement("div");
  t.className = "tile";
  const globe = () => { t.innerHTML = '<svg class="rk-ico" aria-hidden="true"><use href="icons.svg#rk-i-globe"/></svg>'; };
  if (s.icon) {
    const img = document.createElement("img");
    img.alt = "";
    img.src = s.icon;
    img.onerror = globe;
    t.append(img);
  } else globe();
  const name = document.createElement("span");
  name.textContent = s.host;
  a.append(t, name);
  // × takes it off the tiles (main keeps it off, hide?host= as go?q= is taken from this page only)
  const x = document.createElement("button");
  x.type = "button";
  x.dataset.hide = s.host;
  x.title = "빼기";
  x.setAttribute("aria-label", `${s.host} 빼기`);
  x.innerHTML = '<svg class="rk-ico" aria-hidden="true"><use href="icons.svg#rk-i-close"/></svg>';
  x.addEventListener("click", () => { location.href = "hide?host=" + encodeURIComponent(s.host); });
  const site = document.createElement("div");
  site.className = "site";
  site.append(a, x);
  return site;
}

function undo(host) {
  const said = document.createElement("span");
  said.textContent = `${host} 뺐어요`;
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = "되돌리기";
  b.addEventListener("click", () => { location.href = "show?host=" + encodeURIComponent(host); });
  $("undo").append(said, b);
  $("undo").hidden = false;
}

function link([name, url, ic]) {
  const a = document.createElement("a");
  a.href = url;
  a.innerHTML = `<svg class="rk-ico" aria-hidden="true"><use href="icons.svg#rk-i-${/^[a-z]+$/.test(ic) ? ic : "globe"}"/></svg>`;
  a.append(name);
  return a;
}

fetch("newtab.json").then((r) => r.json()).then((d) => {
  $("q").placeholder = `${d.engine} 검색 또는 주소`;
  $("q").setAttribute("aria-label", $("q").placeholder);
  $("private").hidden = !d.private;
  if (d.sites?.length) { $("sites").append(...d.sites.map(tile)); $("sites").hidden = false; }
  if (d.undo) undo(d.undo);
  if (d.links?.length) { $("links").append(...d.links.map(link)); $("links").hidden = false; }
}).catch(() => {});
