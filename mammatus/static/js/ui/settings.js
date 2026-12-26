// Settings: one short list in which every row says how things stand, and a page behind each. Units, the map,
// notifications (this device and the rules), account security and, for admins, people and the server.
import { h, copyText } from "../util.js";
import { icon } from "./icons.js";
import { get, post, patch, put, del } from "../api.js";
import { field, toggleRow, seg, confirmDialog } from "./modal.js";
import { toast, toastError } from "./toast.js";
import { units, setUnits } from "../units.js";
import { ago, full } from "../time.js";
import { logoSVG } from "./logo.js";
import * as pwa from "../pwa.js";

const fmtBytes = (b) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(0)} MB` : `${Math.round(b / 1e3)} kB`);
const when = (ts) => (ts ? ago(ts * 1000) : "never");

// ------------------------------------------------------------------ the list
// One short list where every row says how things stand, and a page behind each.
const ALIAS = { general: "units", notifications: "alerts", users: "people", system: "server", about: "about" };

export function openSettings(app, initial) {
  const back = h("div", { class: "modal-back sheet set", role: "dialog", "aria-modal": "true", "aria-label": "Settings" });
  const pane = h("div", { class: "pane" }), title = h("b", {}, "Settings");
  const bk = h("button", { class: "closex bk", "aria-label": "Back to Settings", html: icon("left", 18), onclick: () => show(null) });
  const modal = h("div", { class: "modal panel" }, h("div", { class: "mh" }, bk, title, h("button", { class: "closex", "aria-label": "Close", html: icon("x", 18), onclick: () => close() })), pane);
  back.append(modal);
  let at = null, top = 0;
  const onKey = (e) => { if (e.key === "Escape" && !document.querySelector(".modal-back:not(.set)")) (at ? show(null) : close()); };
  function close() { document.removeEventListener("keydown", onKey); back.classList.remove("open"); setTimeout(() => back.remove(), 220); }
  async function show(id) {
    if (!at) top = pane.scrollTop;
    const pg = PAGES[ALIAS[id] || id];
    at = pg ? ALIAS[id] || id : null;
    modal.classList.toggle("in", !!pg);
    title.textContent = pg ? pg.title : "Settings";
    pane.replaceChildren();
    if (!pg) { list(app, pane, show, close); pane.scrollTop = top; return; }
    pane.scrollTop = 0;
    if (pg.intro) pane.append(h("p", { class: "lead" }, pg.intro));
    const ctx = { refresh: () => show(at), close, show };
    try { await pg.render(app, pane, ctx); } catch (err) { pane.append(h("div", { class: "warnbox" }, err.message || String(err))); }
  }
  back.addEventListener("pointerdown", (e) => { if (e.target === back) close(); });
  document.addEventListener("keydown", onKey);
  document.body.append(back);
  requestAnimationFrame(() => back.classList.add("open"));
  show(initial || null);
  return { close, show };
}

const BASE = { esri: "Satellite pictures", s2: "Sentinel-2 pictures", classic: "Classic globe", dark: "Plain dark map" };
const unitWords = () => { const U = units(); return [`°${U.temp}`, U.precip === "mm" ? "mm" : "inches", { mph: "mph", kt: "knots", kmh: "km/h", ms: "m/s" }[U.wind], U.dist === "km" ? "km" : "miles"].join(", "); };

function list(app, pane, show, close) {
  const row = (ic, name, status, go, { tone = null, mark = "right" } = {}) => {
    const st = h("small", {}, tone ? h("i", { class: `dot ${tone}` }) : null, h("span", {}, status));
    const el = h("button", { class: "srow", onclick: typeof go === "string" ? () => show(go) : go }, h("span", { class: "sq", html: icon(ic, 19) }), h("span", { class: "tx" }, h("b", {}, name), st), h("span", { class: "chev", html: icon(mark, 17) }));
    el.say = (text, t) => st.replaceChildren(...[t ? h("i", { class: `dot ${t}` }) : null, h("span", {}, text)].filter(Boolean));
    return el;
  };
  // (a page with a single switch on it is one tap too many: the switch is in the row)
  const flip = (ic, name, status, on, fn) => {
    const st = h("span", {}, status(on)), sw = h("i", { class: `switch${on ? " on" : ""}` });
    const el = h("button", { class: "srow", role: "switch", "aria-checked": String(on), onclick: () => { on = !on; sw.classList.toggle("on", on); el.setAttribute("aria-checked", String(on)); st.textContent = status(on); fn(on); } }, h("span", { class: "sq", html: icon(ic, 19) }), h("span", { class: "tx" }, h("b", {}, name), h("small", {}, st)), sw);
    return el;
  };
  const group = (name, ...rows) => h("section", { class: "sgroup" }, h("h6", {}, name), h("div", { class: "scard" }, ...rows.filter(Boolean)));
  const notices = h("div", { class: "snotes" });
  const notice = (text, label, fn) => notices.append(h("div", { class: "snote" }, h("span", { html: icon("info", 18) }), h("span", {}, text), h("button", { class: "btn sm", onclick: fn }, label)));
  if (!app.points.length) notice("Save your place, and its forecast and sky open by themselves.", "Choose a place", () => { close(); app.choosePlace(); });

  const alerts = row("bell", "Notifications", "Checking…", "alerts"), acc = row("shield", "Account", `Signed in as ${app.user.username}`, "account");
  const me = app.user, n = app.points.length, low = app.renderer.lowPower;
  acc.say(me.totp ? `${me.username}, two-step sign-in on` : `${me.username}, two-step sign-in off`, me.totp ? "ok" : "warn");
  pane.append(notices,
    group("You", row("star", "Your places", n ? `${app.points.slice(0, 3).map((p) => p.name).join(", ")}${n > 3 ? ` and ${n - 3} more` : ""}` : "None yet", () => { close(); app.drawer.open("places"); }), alerts, acc),
    group("How things look", row("ruler", "Units", unitWords(), "units"),
      row("map", "Map", BASE[app.basemapId()] || "Satellite pictures", "map"), row("layers", "Forecast source", app.sourceWords(), () => { close(); app.go("map"); app.picker.toggle(true, "source"); })),
    group("This device", flip("battery", "Battery saver", (on) => (on ? "On: calmer pictures, gentler on the battery" : "Off: full detail"), !!(app.prefs.lowPower ?? low), (on) => { app.savePref("lowPower", on); toast("This starts after a reload", { action: { label: "Reload", fn: () => setTimeout(() => location.reload(), 1300) }, ms: 9000 }); }), pwa.canInstall() && !pwa.isStandalone() ? row("download", "Install Mammatus", "Full screen, faster start, notifications", () => pwa.install()) : null));
  let people, server;
  if (me.role === "admin") {
    people = row("users", "People", "Checking…", "people"); server = row("server", "Server", "Checking…", "server");
    pane.append(group("This server", people, server));
  }
  pane.append(group("Help", row("help", "Show me around", "A one-minute tour", () => { close(); app.startTour(); }), row("book", "Learn the weather", "Lessons, cloud atlas, weather words", () => { close(); app.learn.open(); }),
    matchMedia("(pointer: coarse)").matches ? null : row("grid", "Keyboard shortcuts", "For the desktop", "help"), row("info", "About", `Version ${app.catalog.version}, and where the data comes from`, "about")),
  h("p", { class: "sfoot" }, `Mammatus ${app.catalog.version} · `, h("a", { href: "https://github.com/au12/Mammatus", target: "_blank", rel: "noopener" }, "au12/Mammatus on GitHub")));

  // the states that take a question to the server fill in as they come
  const quiet = { quiet: true };
  Promise.all([get("/rules", quiet), pwa.pushSupport().ok ? pwa.currentSubscription().catch(() => null) : null]).then(([rules, sub]) => {
    const on = rules.filter((r) => r.enabled).length;
    alerts.say(`${on ? `${on} ${on > 1 ? "rules" : "rule"}` : "Nothing to watch for yet"}${pwa.pushSupport().ok ? `, this device ${sub ? "on" : "off"}` : ""}`, on && !sub ? "warn" : on ? "ok" : "off");
  }).catch(() => alerts.say("Couldn't check", "off"));
  if (people) {
    get("/admin/users", quiet).then((u) => people.say(`${u.length} ${u.length > 1 ? "people" : "person"} can sign in`)).catch(() => people.say("Couldn't check", "off"));
    get("/admin/system", quiet).then((y) => { const bad = Object.values(y.runs).filter((r) => r.error).length; server.say(bad ? `${bad} forecast ${bad > 1 ? "sources are" : "source is"} being retried` : `Running well, ${fmtBytes(y.cache.bytes)} of maps kept`, bad ? "warn" : "ok"); }).catch(() => server.say("Couldn't check", "off"));
  }
}

// a card at the top of a page: how things stand now
const stateCard = (tone, headText, text) => h("div", { class: "state" }, h("i", { class: `dot ${tone}` }), h("div", {}, h("b", {}, headText), h("p", {}, text)));
const saved = (what) => toast(what, { type: "ok", ms: 1600 });

const PAGES = {
  units: { title: "Units", intro: "How numbers are written everywhere in Mammatus. Changes show at once and follow you to your other devices.", render: unitsPage },
  map: { title: "Map", intro: "What lies under the weather, and what is drawn on top of it.", render: mapPage },
  alerts: { title: "Notifications", intro: "Mammatus can watch your places and tell this device when something is coming, even when it is closed.", render: notifications },
  account: { title: "Account", intro: null, render: account },
  people: { title: "People", intro: "Who can sign in to this server, and links to invite more.", render: users },
  server: { title: "Server", intro: null, render: system },
  help: { title: "Keyboard shortcuts", intro: null, render: keysPage },
  about: { title: "About", intro: null, render: about },
};

function unitsPage(app, p) {
  const U = units();
  const set = (o) => { const next = { ...units(), ...o }; setUnits(next); app.savePref("units", next); app.onUnitsChanged(); saved("Units changed"); };
  p.append(field("Temperature", seg([["F", "Fahrenheit"], ["C", "Celsius"]], U.temp, (v) => set({ temp: v }))),
    field("Rain and snow", seg([["in", "Inches"], ["mm", "Millimeters"]], U.precip, (v) => set({ precip: v, snow: v === "mm" ? "cm" : "in" })), "Snow is shown in inches or centimeters to match."),
    field("Wind", seg([["mph", "mph"], ["kmh", "km/h"], ["kt", "knots"], ["ms", "m/s"]], U.wind, (v) => set({ wind: v }))),
    field("Pressure", seg([["mb", "Millibars"], ["inHg", "Inches of mercury"]], U.pressure, (v) => set({ pressure: v }))),
    field("Distance", seg([["mi", "Miles"], ["km", "Kilometers"]], U.dist, (v) => set({ dist: v }))),
    field("Height", seg([["ft", "Feet"], ["m", "Meters"]], U.height, (v) => set({ height: v }))));
}

function mapPage(app, p) {
  p.append(field("Under the weather", seg([["esri", "Satellite"], ["s2", "Sentinel-2"], ["classic", "Classic"], ["dark", "Dark"]], app.basemapId(), (v) => { app.savePref("basemap", v); app.applyBasemap(v); saved("Map changed"); }), "Satellite pictures also dress the ground in the Sky view. Dark makes the weather stand out most."));
  const opacity = h("input", { type: "range", min: 40, max: 100, value: Math.round((app.prefs.opacity ?? 0.88) * 100) });
  opacity.addEventListener("input", () => { app.savePref("opacity", opacity.value / 100, true); app.applyOpacity(); });
  p.append(field("Strength of the colors", opacity));
  p.append(h("h4", {}, "Drawn on top"), ...app.overlayRows().map(([, name, sub, key, def, apply]) => toggleRow(name, sub, app.prefs[key] ?? def, (v) => { app.savePref(key, v); apply(v); })));
  p.append(h("h4", {}, "Movement"),
    toggleRow("Melt one hour into the next", "Off, the map jumps.", app.prefs.smooth !== false, (v) => app.savePref("smooth", v)),
    toggleRow("Flash lightning as it strikes", "Off shows still bolts. Also off when your system asks for less motion.", app.prefs.lightningAnim !== false, (v) => { app.savePref("lightningAnim", v); app.lightning.wake(); app.renderer.requestRender(); }),
    toggleRow("Open where I left off", "Off opens on your first place.", app.prefs.rememberView !== false, (v) => app.savePref("rememberView", v)));
}

function keysPage(app, p) {
  const t = (rows) => h("table", { class: "t" }, ...rows.map(([k, v]) => h("tr", {}, h("td", {}, h("span", { class: "kbd" }, k)), h("td", {}, v))));
  p.append(h("h4", {}, "Everywhere"), t([["/", "Search"], ["M", "Map"], ["F", "Forecast"], ["S", "Sky"], ["?", "Learn"], ["Space", "Play or pause"], ["← →", "An hour back or on"], ["Esc", "Close, or step out of one thing"]]),
    h("h4", {}, "On the map"), t([["L", "All maps"], ["G", "Globe or flat map"], ["+ −", "Zoom"]]),
    h("h4", {}, "In the sky"), t([["Shift ← →", "Five minutes back or on"], ["↑ ↓", "Higher or lower"], ["F", "Fly up over the clouds, or land"], ["G", "Side view, and back in"], ["N", "Now"], ["R", "Surprise me: another sky"], ["C", "Star map"], ["P", "Keep it as a postcard"], ["H", "Just the sky"]]));
}

// ------------------------------------------------------------------ notifications
async function notifications(app, p, ctx) {
  const support = pwa.pushSupport();
  const state = h("div");
  p.append(state);
  const renderState = async () => {
    state.replaceChildren();
    if (!support.ok) { state.append(h("div", { class: "warnbox" }, support.reason)); return; }
    const sub = await pwa.currentSubscription();
    state.append(stateCard(sub ? "ok" : "off", sub ? "This device is listening" : "This device is off", sub ? "Alerts arrive here even when Mammatus is closed." : "Turn it on to get alerts here. Your rules below still fill your inbox."));
    state.append(toggleRow("Notifications on this device", "Your browser will ask for permission the first time.", !!sub, async (on) => {
      try {
        if (on) { await pwa.subscribe(app.catalog.vapid); toast("Notifications on", { body: "This device is subscribed.", type: "ok" }); }
        else { await pwa.unsubscribe(); toast("Notifications off for this device"); }
      } catch (err) { toastError(err, "Couldn't change notifications"); }
      renderState(); renderDevices();
    }));
    if (sub) state.append(h("div", { class: "row", style: { marginTop: "8px" } }, h("button", { class: "btn sm", onclick: async () => {
      try { const r = await post("/push/test"); toast(r.sent ? "Test sent" : "No devices reached", { body: r.sent ? `Delivered to ${r.sent} device${r.sent > 1 ? "s" : ""}.` : "Try turning notifications off and on.", type: r.sent ? "ok" : "error" }); } catch (err) { toastError(err); }
    } }, h("span", { html: icon("send", 14) }), "Send a test")));
  };
  await renderState();

  const rulesHead = h("h4", {}, "What to watch for"), devHead = h("h4", {}, "Devices that get them");
  const devices = h("div", { class: "list" });
  const renderDevices = async () => {
    const list = await get("/push/devices");
    devices.replaceChildren(...(list.length ? list.map((d) => h("div", { class: "item" },
      h("div", {}, h("b", {}, d.label), h("small", {}, `${d.service} · added ${when(d.created)} · last delivery ${when(d.lastOk)}`)),
      h("button", { class: "closex", title: "Remove", html: icon("trash", 16), onclick: async () => { await del(`/push/devices/${d.id}`); renderDevices(); renderState(); } }))) : [h("div", { class: "note" }, "No devices subscribed yet.")]));
  };
  await renderDevices();

  const rulesBox = h("div", { class: "list" });
  p.append(rulesHead, rulesBox);
  const pointName = (id) => app.points.find((x) => x.id === id)?.name || "Removed place";
  const metrics = app.catalog.metrics;
  const describe = (r) => {
    const pp = r.params;
    if (r.kind === "nws") return [`Weather Service ${pp.types === "all" ? "alerts" : pp.types || "warnings"} at ${pointName(r.pointId)}`, `${pp.minSeverity || "Moderate"} or worse`];
    if (r.kind === "threshold") { const m = metrics[pp.metric]; return [`${m.label} ${pp.metric === "tmin" ? "≤" : "≥"} ${pp.value} ${m.unit} at ${pointName(r.pointId)}`, `Within ${pp.hours || 48} h, any of ${pp.models?.length || "the default"} models`]; }
    if (r.kind === "good_skies") return [`Good skies at ${pointName(r.pointId)}`, ["sunset", "dark", "aurora"].filter((k) => pp[k] !== false).map((k) => ({ sunset: "colorful sunsets", dark: "clear dark nights", aurora: "the aurora" })[k]).join(", ") || "Nothing ticked"];
    if (r.kind === "precip_soon") return [`Rain or snow about to start at ${pointName(r.pointId)}`, "About an hour ahead"];
    if (r.kind === "run") return [`New ${app.model(pp.model)?.short || pp.model} run`, pp.complete === false ? "When the first hours arrive" : "When the run finishes"];
    return [r.kind, ""];
  };
  // Good skies: one switch for home, and what counts as one
  const skiesBox = h("div");
  rulesHead.before(skiesBox);
  const renderSkies = (rule) => {
    const home = app.points.find((x) => x.id === rule?.pointId) || app.points[0];
    if (!home) { skiesBox.replaceChildren(h("div", { class: "subcard" }, h("b", {}, "Good skies"), h("p", { class: "note" }, "A colorful sunset, a clear dark night, the aurora: Mammatus can tell you beforehand. It needs to know where you are."), h("button", { class: "btn primary", onclick: () => { ctx.close?.(); app.choosePlace(() => app.openSettings("notifications")); } }, h("span", { html: icon("search", 15) }), "Choose a place"))); return; }
    const on = !!rule?.enabled, params = rule?.params || { sunset: true, dark: true, aurora: true };
    const put_ = async (o) => { try { rule = await app.goodSkiesOn(home, { quiet: true, rule, ...o }); renderSkies(rule); } catch (err) { toastError(err); } };
    skiesBox.replaceChildren(h("div", { class: "subcard skies" }, toggleRow(`Good skies at ${home.name}`, "A colorful sunset, a clear dark night, the aurora. At most one a day.", on, (v) => put_({ enabled: v })),
      on ? h("div", { class: "ticks" }, ...[["sunset", "Colorful sunset", "75 minutes before"], ["dark", "Clear dark night", "Around 5 PM"], ["aurora", "Aurora (northern or southern lights)", "As soon as it is known"]].map(([k, name, sub]) => h("label", {}, h("input", { type: "checkbox", checked: params[k] !== false, onchange: (e) => put_({ params: { ...params, [k]: e.currentTarget.checked } }) }), h("span", {}, h("b", {}, name), h("small", {}, sub))))) : null));
  };
  const renderRules = async () => {
    const rules = await get("/rules");
    renderSkies(rules.find((r) => r.kind === "good_skies") || null);
    const others = rules.filter((r) => r.kind !== "good_skies");
    rulesBox.replaceChildren(...others.map((r) => {
      const [t, s] = describe(r);
      const sw = h("button", { class: `switch${r.enabled ? " on" : ""}`, role: "switch", "aria-checked": String(!!r.enabled), "aria-label": t, onclick: async () => {
        r.enabled = !r.enabled; sw.classList.toggle("on", r.enabled); sw.setAttribute("aria-checked", String(r.enabled));
        await put(`/rules/${r.id}`, { kind: r.kind, pointId: r.pointId, params: r.params, enabled: r.enabled }).catch(toastError);
      } });
      return h("div", { class: "item", style: { gridTemplateColumns: "1fr auto auto" } }, h("div", {}, h("b", {}, t), h("small", {}, s)), sw,
        h("button", { class: "closex", title: "Delete", "aria-label": `Delete: ${t}`, html: icon("trash", 16), onclick: async () => { await del(`/rules/${r.id}`); renderRules(); } }));
    }));
    // one tap each, with home filled in, for what most people want; what is there already isn't offered again
    const home = app.points[0], has = (k, m) => others.some((r) => r.kind === k && (!m || r.params.metric === m));
    const offers = home ? [["Weather warnings", "nws", { types: "warnings", minSeverity: "Moderate" }], ["Rain about to start", "precip_soon", {}], ["Snow, two inches or more", "threshold", { metric: "snow", value: 2, hours: 72 }], ["A freeze", "threshold", { metric: "tmin", value: 32, hours: 24 }]].filter(([, k, q]) => !has(k, q.metric)) : [];
    if (offers.length) rulesBox.append(h("div", { class: "offers" }, h("small", {}, `At ${home.name}:`), ...offers.map(([name, kind, params]) => h("button", { class: "btn sm", onclick: async () => {
      try { await post("/rules", { kind, pointId: home.id, params, enabled: true }); toast(`Added: ${name.toLowerCase()}`, { type: "ok", body: (await pwa.currentSubscription().catch(() => null)) ? "" : "Turn on notifications on this device to get it when Mammatus is closed." }); renderRules(); } catch (err) { toastError(err); }
    } }, h("span", { html: icon("plus", 14) }), name))));
    // and what was set from a card in the Sky
    const due = await get("/reminders", { quiet: true }).catch(() => []);
    remBox.replaceChildren(...(due.length ? [h("h4", {}, "Reminders"), h("div", { class: "list" }, ...due.map((r) => h("div", { class: "item" }, h("div", {}, h("b", {}, r.title), h("small", {}, full(new Date(r.at * 1000)))), h("button", { class: "closex", title: "Delete", html: icon("trash", 16), onclick: async () => { await del(`/reminders/${r.id}`).catch(toastError); renderRules(); } }))))] : []));
  };

  const remBox = h("div");
  // anything else, spelled out
  const form = h("div", { class: "subcard" }), more = h("details", { class: "moreform" }, h("summary", {}, h("span", { html: icon("plus", 15) }), "Something else"), form);
  p.append(more, remBox);
  await renderRules();
  let kind = "nws";
  const drawForm = () => {
    form.replaceChildren(h("div", { style: { marginBottom: "10px" } }, seg([["nws", "Warnings"], ["precip_soon", "Rain soon"], ["threshold", "A number"], ["run", "New forecast"]], kind, (v) => { kind = v; drawForm(); })));
    const needsPoint = kind !== "run";
    if (needsPoint && !app.points.length) { form.append(h("p", { class: "note", style: { margin: "0 0 10px" } }, "For which place?"), h("button", { class: "btn primary", onclick: () => { ctx.close?.(); app.choosePlace(() => app.openSettings("notifications")); } }, h("span", { html: icon("search", 15) }), "Choose a place")); return; }
    const pointSel = h("select", { class: "input" }, ...app.points.map((x) => h("option", { value: x.id }, x.name)));
    const inputs = {};
    if (needsPoint) form.append(field("Place", pointSel));
    if (kind === "nws") {
      inputs.types = h("select", { class: "input" }, h("option", { value: "warnings" }, "Warnings"), h("option", { value: "watches" }, "Warnings and watches"), h("option", { value: "all" }, "Everything, advisories too"));
      inputs.minSeverity = h("select", { class: "input" }, ...["Minor", "Moderate", "Severe", "Extreme"].map((s) => h("option", { value: s, selected: s === "Moderate" }, s)));
      form.append(h("div", { class: "grid2" }, field("Which", inputs.types), field("At least this serious", inputs.minSeverity)));
    } else if (kind === "threshold") {
      inputs.metric = h("select", { class: "input" }, ...Object.entries(metrics).map(([k, m]) => h("option", { value: k }, `${m.label} (${m.unit})`)));
      inputs.value = h("input", { class: "input", type: "number", step: "any", value: "4" });
      inputs.hours = h("select", { class: "input" }, ...[[24, "24 hours"], [48, "2 days"], [72, "3 days"], [120, "5 days"], [168, "7 days"]].map(([v, l]) => h("option", { value: v, selected: v === 72 }, l)));
      form.append(h("div", { class: "grid2" }, field("What", inputs.metric), field("Reaches", inputs.value)), field("Within the next", inputs.hours, "You hear once when the models first agree, and again only if it gets worse."));
    } else if (kind === "precip_soon") {
      form.append(h("p", { class: "note", style: { margin: "0 0 10px" } }, "A heads-up when rain or snow is about to start, from 15-minute forecasts. Checked every 10 minutes."));
    } else if (kind === "run") {
      inputs.model = h("select", { class: "input" }, ...app.catalog.models.map((m) => h("option", { value: m.id }, m.name)));
      inputs.complete = h("select", { class: "input" }, h("option", { value: "1" }, "When the run is complete"), h("option", { value: "0" }, "When the first hours arrive"));
      form.append(h("div", { class: "grid2" }, field("Model", inputs.model), field("Tell me", inputs.complete)));
    }
    form.append(h("button", { class: "btn primary", onclick: async () => {
      const params = {};
      if (kind === "nws") Object.assign(params, { types: inputs.types.value, minSeverity: inputs.minSeverity.value });
      if (kind === "threshold") Object.assign(params, { metric: inputs.metric.value, value: +inputs.value.value, hours: +inputs.hours.value });
      if (kind === "run") Object.assign(params, { model: inputs.model.value, complete: inputs.complete.value === "1" });
      try {
        await post("/rules", { kind, pointId: needsPoint ? +pointSel.value : null, params, enabled: true });
        toast("Added", { type: "ok", body: (await pwa.currentSubscription()) ? "" : "Turn on notifications on this device to get it when Mammatus is closed." });
        renderRules();
      } catch (err) { toastError(err); }
    } }, h("span", { html: icon("plus", 15) }), "Add"));
  };
  drawForm();
  p.append(devHead, devices);
}

// ------------------------------------------------------------------ account
async function account(app, p, ctx) {
  const me = app.user;
  p.append(stateCard(me.totp ? "ok" : "warn", me.totp ? "Your account is well protected" : "A second step would protect your account", me.totp ? "Signing in takes your password and a code from your phone." : "Anyone with your password can sign in. Two-step verification below stops that."));
  const name = h("input", { class: "input", value: me.displayName || "", maxlength: 60 });
  p.append(h("h4", {}, "Profile"), h("div", { class: "row", style: { alignItems: "flex-end", flexWrap: "nowrap" } },
    h("div", { style: { flex: 1 } }, field("Display name", name)),
    h("button", { class: "btn", style: { marginBottom: "12px" }, onclick: async () => { await patch("/auth/me", { displayName: name.value }); me.displayName = name.value || me.username; app.renderAvatar(); toast("Saved", { type: "ok" }); } }, "Save")),
  h("p", { class: "note", style: { marginTop: "-6px" } }, `Signed in as ${me.username}${me.role === "admin" ? " (admin)" : ""}.`));

  // password
  const cur = h("input", { class: "input", type: "password", autocomplete: "current-password" });
  const nw = h("input", { class: "input", type: "password", autocomplete: "new-password" });
  p.append(h("h4", {}, "Password"), h("div", { class: "grid2" }, field("Current", cur), field("New", nw, "10+ characters.")),
    h("button", { class: "btn", onclick: async () => {
      try { await post("/auth/password", { current: cur.value, new: nw.value }); cur.value = nw.value = ""; toast("Password changed", { body: "Other sessions were signed out.", type: "ok" }); } catch (err) { toastError(err, "Password not changed"); }
    } }, "Change password"));

  // 2FA
  p.append(h("h4", {}, "Two-step verification"));
  const tf = h("div");
  p.append(tf);
  const renderTotp = () => {
    tf.replaceChildren();
    if (me.totp) {
      const pw = h("input", { class: "input", type: "password", placeholder: "Password" });
      const code = h("input", { class: "input codeinput", inputmode: "numeric", maxlength: 6, placeholder: "123456" });
      tf.append(h("div", { class: "row", style: { marginBottom: "10px" } }, h("span", { class: "pill ok" }, "On"), h("span", { class: "note" }, "Codes from your authenticator app are required at sign-in.")),
        h("div", { class: "grid2" }, field("Password", pw), field("Current code", code)),
        h("button", { class: "btn danger", onclick: async () => {
          try { await post("/auth/totp/disable", { code: code.value, password: pw.value }); me.totp = false; renderTotp(); toast("Two-step verification turned off"); } catch (err) { toastError(err); }
        } }, "Turn off"));
    } else {
      tf.append(h("p", { class: "note", style: { margin: "0 0 10px" } }, "Add a second step at sign-in with an authenticator app (1Password, Google Authenticator, Authy…). Strongly recommended for accounts reachable from the internet."),
        h("button", { class: "btn", onclick: async () => {
          try {
            const { secret, uri } = await post("/auth/totp/setup");
            const { default: qrcode } = await import("../vendor/qrcode.mjs");
            const qr = qrcode(0, "M"); qr.addData(uri); qr.make();
            const code = h("input", { class: "input codeinput", inputmode: "numeric", maxlength: 6, placeholder: "123456" });
            tf.replaceChildren(h("div", { style: { display: "grid", gridTemplateColumns: "auto 1fr", gap: "16px", alignItems: "start" } },
              h("div", { class: "qr", html: qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }) }),
              h("div", {}, h("p", { class: "note", style: { marginTop: 0 } }, "Scan with your authenticator app, or enter this key:"),
                h("div", { class: "copyline", style: { marginBottom: "10px" } }, h("input", { class: "input", readonly: true, value: secret.replace(/(.{4})/g, "$1 ").trim() }),
                  h("button", { class: "btn icon", title: "Copy", html: icon("copy", 16), onclick: () => copyText(secret).then(() => toast("Copied")) })),
                field("Then enter the 6-digit code", code),
                h("button", { class: "btn primary", onclick: async () => {
                  try { await post("/auth/totp/enable", { code: code.value }); me.totp = true; renderTotp(); toast("Two-step verification is on", { type: "ok" }); } catch (err) { toastError(err, "Code didn't match"); }
                } }, "Verify and turn on"))));
          } catch (err) { toastError(err); }
        } }, h("span", { html: icon("shield", 15) }), "Set up"));
    }
  };
  renderTotp();

  // sessions
  p.append(h("h4", {}, "Signed-in sessions"));
  const sess = h("div", { class: "list" });
  p.append(sess);
  const renderSessions = async () => {
    const list = await get("/auth/sessions");
    sess.replaceChildren(...list.map((s) => h("div", { class: "item" },
      h("div", {}, h("b", {}, deviceName(s.agent), s.current ? h("span", { class: "pill accent", style: { marginLeft: "8px" } }, "This device") : null),
        h("small", {}, `${s.ip || "unknown IP"} · active ${when(s.lastSeen)} · since ${when(s.created)}`)),
      s.current ? null : h("button", { class: "btn sm", onclick: async () => { await del(`/auth/sessions/${s.id}`); renderSessions(); } }, "Sign out"))));
  };
  await renderSessions();
  p.append(h("div", { class: "row", style: { marginTop: "18px" } }, h("button", { class: "btn danger", onclick: () => app.logout() }, h("span", { html: icon("logout", 15) }), "Sign out")));
}

function deviceName(ua = "") {
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Device";
  const br = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return `${br} on ${os}`;
}

// ------------------------------------------------------------------ admin: users & invites
async function users(app, p, ctx) {
  p.append(h("h4", {}, "Invite someone"));
  const note = h("input", { class: "input", placeholder: "Who is this for? (optional)", maxlength: 80 });
  const role = h("select", { class: "input" }, h("option", { value: "user" }, "User"), h("option", { value: "admin" }, "Admin"));
  const out = h("div");
  p.append(h("div", { class: "grid2" }, field("Note", note), field("Role", role)),
    h("button", { class: "btn primary", onclick: async () => {
      try {
        const r = await post("/admin/invites", { note: note.value || null, role: role.value, days: 7 });
        const inp = h("input", { class: "input", readonly: true, value: r.url });
        out.replaceChildren(h("div", { class: "copyline", style: { marginTop: "10px" } }, inp, h("button", { class: "btn", onclick: () => copyText(r.url).then(() => toast("Invite link copied", { type: "ok" })) }, h("span", { html: icon("copy", 15) }), "Copy")),
          h("p", { class: "note" }, `Single use, expires ${full(new Date(r.expires * 1000))}. Send it privately.`));
        if (navigator.share) out.append(h("button", { class: "btn sm", onclick: () => navigator.share({ title: "Join me on Mammatus", url: r.url }).catch(() => {}) }, h("span", { html: icon("share", 14) }), "Share…"));
        renderInvites();
      } catch (err) { toastError(err); }
    } }, h("span", { html: icon("plus", 15) }), "Create invite link"), out);

  const inv = h("div", { class: "list" });
  p.append(h("h4", {}, "Pending invites"), inv);
  const renderInvites = async () => {
    const list = (await get("/admin/invites")).filter((i) => !i.used && i.expires * 1000 > Date.now());
    inv.replaceChildren(...(list.length ? list.map((i) => h("div", { class: "item" }, h("div", {}, h("b", {}, i.note || "Invite"), h("small", {}, `${i.role} · expires ${full(new Date(i.expires * 1000))}`)),
      h("button", { class: "btn sm", onclick: async () => { await del(`/admin/invites/${i.id}`); renderInvites(); } }, "Revoke"))) : [h("div", { class: "note" }, "None.")]));
  };
  await renderInvites();

  p.append(h("h4", {}, "Users"));
  const tbl = h("table", { class: "t" });
  p.append(h("div", { style: { overflowX: "auto" } }, tbl));
  const renderUsers = async () => {
    const list = await get("/admin/users");
    tbl.replaceChildren(h("tr", {}, h("th", {}, "User"), h("th", {}, "Role"), h("th", {}, "Last seen"), h("th", {}, "")));
    for (const u of list) {
      const self = u.id === app.user.id;
      const menu = h("div", { class: "row", style: { justifyContent: "flex-end", flexWrap: "nowrap" } });
      if (!self) {
        menu.append(
          h("button", { class: "btn sm", title: "Create a password reset link", onclick: async () => {
            const r = await post(`/admin/users/${u.id}/reset`); await copyText(r.url); toast("Reset link copied", { body: "Valid for 2 days, single use.", type: "ok" });
          } }, "Reset"),
          h("button", { class: "btn sm", onclick: async () => { await patch(`/admin/users/${u.id}`, { disabled: !u.disabled }); renderUsers(); } }, u.disabled ? "Enable" : "Disable"),
          h("button", { class: "btn sm danger icon", title: "Delete user", html: icon("trash", 14), onclick: async () => {
            if (await confirmDialog(`Delete ${u.username}? Their places, rules and devices are removed too.`, { ok: "Delete", danger: true })) { await del(`/admin/users/${u.id}`); renderUsers(); }
          } }));
      }
      const roleSel = h("select", { class: "input", style: { height: "30px", width: "auto" }, disabled: self }, h("option", { value: "user", selected: u.role === "user" }, "User"), h("option", { value: "admin", selected: u.role === "admin" }, "Admin"));
      roleSel.addEventListener("change", async () => { try { await patch(`/admin/users/${u.id}`, { role: roleSel.value }); } catch (err) { toastError(err); renderUsers(); } });
      tbl.append(h("tr", {},
        h("td", {}, h("b", {}, u.displayName || u.username), h("div", { class: "note" }, `${u.username}${u.totp ? " · 2FA" : ""}${u.disabled ? " · disabled" : ""}`)),
        h("td", {}, roleSel), h("td", { class: "note" }, when(u.lastSeen || u.lastLogin)), h("td", {}, menu)));
    }
  };
  await renderUsers();
}

// ------------------------------------------------------------------ admin: system
async function system(app, p, ctx) {
  const s = await get("/admin/system");
  const hrs = (sec) => (sec > 86400 ? `${(sec / 86400).toFixed(1)} days` : `${(sec / 3600).toFixed(1)} h`);
  const rows = [
    ["Version", s.version], ["Uptime", hrs(s.uptime)], ["Users", s.users], ["Live connections", s.listeners],
    ["Frame cache", `${fmtBytes(s.cache.bytes)} of ${fmtBytes(s.cache.cap)}`],
    ["Terrain", !s.terrain ? "—" : s.terrain.enabled ? `${fmtBytes(s.terrain.bytes)} of ${fmtBytes(s.terrain.cap)} cached` : "off (MAMMATUS_TERRAIN_URL)"],
    ["Disk free", s.disk ? `${fmtBytes(s.disk.free)} of ${fmtBytes(s.disk.total)}` : "—"],
    ["Public URL", s.publicUrl || "not set (invite links use the request host)"], ["Open-Meteo", `${s.openMeteoUrl} · ${s.openMeteoCalls} calls`],
  ];
  const bad = Object.values(s.runs).filter((r) => r.error).length;
  p.append(stateCard(bad ? "warn" : "ok", bad ? "Some forecasts are late" : "Everything is running", bad ? `${bad} ${bad > 1 ? "sources aren't" : "source isn't"} answering and will be tried again.` : `Up for ${hrs(s.uptime)}, all forecast sources answering.`));
  p.append(h("h4", {}, "Server"), h("table", { class: "t" }, ...rows.map(([k, v]) => h("tr", {}, h("td", { class: "note" }, k), h("td", {}, String(v))))));
  p.append(h("h4", {}, "Model runs"), h("table", { class: "t" }, h("tr", {}, h("th", {}, "Model"), h("th", {}, "Latest"), h("th", {}, "Checked"), h("th", {}, "Status")),
    ...Object.entries(s.runs).map(([m, r]) => h("tr", {}, h("td", {}, app.model(m)?.short || m), h("td", { class: "num" }, r.latest ? `${r.latest.slice(0, 8)} ${r.latest.slice(8)}z` : "—"),
      h("td", { class: "note" }, r.polled ? ago(r.polled * 1000) : "—"), h("td", {}, r.error ? h("span", { class: "pill warn", title: r.error }, "Retrying") : h("span", { class: "pill ok" }, "OK"))))));
  const st = s.stats || {};
  p.append(h("h4", {}, "Frame pipeline"), h("p", { class: "note" }, Object.entries(st).map(([k, v]) => `${k}: ${typeof v === "number" ? (v > 1e6 ? fmtBytes(v) : Math.round(v * 100) / 100) : v}`).join(" · ")),
    h("button", { class: "btn", onclick: async () => {
      if (!(await confirmDialog("Clear all cached frames? They'll be rebuilt on demand.", { ok: "Clear cache", danger: true }))) return;
      await post("/admin/cache/clear"); toast("Cache cleared", { type: "ok" }); ctx.refresh();
    } }, h("span", { html: icon("trash", 15) }), "Clear frame cache"));
  const audit = await get("/admin/audit");
  p.append(h("h4", {}, "Security log"), h("div", { style: { maxHeight: "300px", overflow: "auto" } }, h("table", { class: "t" },
    ...audit.slice(0, 200).map((a) => h("tr", {}, h("td", { class: "note", style: { whiteSpace: "nowrap" } }, ago(a.ts * 1000)), h("td", {}, a.event), h("td", { class: "note" }, [a.user, a.ip, a.detail].filter(Boolean).join(" · ")))))));
}

// ------------------------------------------------------------------ about
function about(app, p) {
  p.append(h("div", { style: { display: "grid", justifyItems: "center", gap: "10px", padding: "10px 0 6px", textAlign: "center" } },
    h("div", { html: logoSVG({ size: 76, loop: true, cls: "mm-brief" }) }), h("h3", { style: { margin: 0, fontWeight: 650, letterSpacing: ".02em" } }, "Mammatus"),
    h("span", { class: "note" }, `Version ${app.catalog.version}`)),
  ...[["Weather", "Model data: NOAA HRRR, RRFS and GFS via the NOAA Open Data Dissemination program; ECMWF IFS and AIFS open data (CC BY 4.0). Radar: NOAA MRMS. Lightning: NOAA GOES-R Geostationary Lightning Mapper. Fronts: NWS Weather Prediction Center. Aurora: NOAA Space Weather Prediction Center. Satellite: courtesy of SSEC, University of Wisconsin–Madison (RealEarth). Alerts: National Weather Service. Point forecasts and soundings: Open-Meteo (CC BY 4.0)."],
    ["The Earth", "Basemap: Natural Earth and US Census via us-atlas. Earth imagery: NASA Blue Marble and Black Marble. Satellite base map: Esri World Imagery (Esri, Maxar, Earthstar Geographics, and the GIS User Community). Sentinel-2 base map: Sentinel-2 cloudless 2024 by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024). Terrain: Terrain Tiles on AWS (Mapzen/Tilezen Joerd, with data from USGS, NOAA and national surveys). Land cover: © ESA WorldCover project, contains modified Copernicus Sentinel data (2021) processed by the ESA WorldCover consortium (CC BY 4.0)."],
    ["The night", "Stars: Yale Bright Star Catalog. Constellation figures: d3-celestial by Olaf Frohn (BSD-3-Clause). Constellation borders: Roman 1987, CDS VI/42. Moon: NASA's Scientific Visualization Studio. Jupiter, Saturn and Mars: Solar System Scope (CC BY 4.0). Nebulae and galaxies: ESO, ESA/Hubble and NOIRLab (CC BY 4.0), each credited on its card. Satellite orbits: CelesTrak."]].flatMap(([t, words]) => [h("h4", {}, t), h("p", { class: "note" }, words)]),
  h("p", { class: "note" }, h("a", { href: "https://github.com/au12/Mammatus/blob/main/docs/credits.md", target: "_blank", rel: "noopener" }, "All of it, with licenses")));
}
