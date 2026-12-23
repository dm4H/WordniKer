// WordniKer: pannello nativo che ospita l'interfaccia (webview) e parla con Premiere e Python.
const { entrypoints, storage, shell } = require("uxp");
const ppro = require("premierepro");
const fs = storage.localFileSystem;
const TAG = "[BL]", VERSION = "1.0.0";
const ENGINE = ["engine.py", "blacklist_matcher.py", "run.bat", "setup.bat", "uninstall.bat"];
const OLD = ["analizza_da_premiere.py", "trascrivi.py", "avvia_da_premiere.bat", "installa_dipendenze.bat"];
const LINKS = { reddit: "https://www.reddit.com/user/_H_OnYou/", instagram: "https://www.instagram.com/h.on.you/", github: "https://github.com/dm4H" };
const wv = document.getElementById("wv"), st = document.getElementById("st");
const post = (m) => wv.postMessage(m);
const errText = (e) => {
  if (e && e.message) return String(e.message);
  if (typeof e === "string") return e;
  try { return JSON.stringify(e) || String(e); } catch (x) { return String(e); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let data = null, busy = false, started = false;
let job = null, cancelled = false, engineState = null;
let loaded = [], range = null;   // clip e In/Out letti all'ultima ricarica: Start lavora solo su questi

// ---- modalita' sicura: se un passo blocca il pannello, alla riapertura viene disattivato e segnalato
const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignora */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch (e) { /* ignora */ } },
};
const SAFE_TAG = "r6";   // cambia a ogni nuova versione: azzera le disattivazioni della modalita' sicura
if (ls.get("wn_tag") !== SAFE_TAG) { ls.del("wn_skip"); ls.del("wn_inflight"); ls.del("wn_fit_pending"); ls.set("wn_tag", SAFE_TAG); }
const skipped = new Set((ls.get("wn_skip") || "").split(",").filter(Boolean));
const crashed = ls.get("wn_inflight");
if (ls.get("wn_fit_pending")) { skipped.add("fit"); ls.set("wn_skip", [...skipped].join(",")); ls.del("wn_fit_pending"); }
if (crashed) { skipped.add(crashed); ls.set("wn_skip", [...skipped].join(",")); ls.del("wn_inflight"); }
async function step(name, fn) {
  if (skipped.has(name)) return null;
  ls.set("wn_inflight", name);
  try { return await fn(); } finally { ls.del("wn_inflight"); }
}
async function init() {
  if (started) return;
  started = true;
  try {
    await step("install", () => install());
    await step("settings", async () => post({ type: "settings", settings: await loadSettings() }));
    await step("selection", () => pushSelection());
    await step("markers", () => pushMarkers());
    await pushLog();
    await pushEngine();
    setInterval(pushEngine, 2000);
  } catch (e) { st.style.display = "block"; st.textContent = "Init error: " + errText(e); }
}

entrypoints.setup({ panels: { wordniker: { show() {} } } });

if (skipped.size) { st.textContent = "Safe mode, disabled steps: " + [...skipped].join(", "); }
wv.addEventListener("loadstop", () => { if (!skipped.size) st.style.display = "none"; setTimeout(init, 600); });
wv.addEventListener("loaderror", (e) => { st.style.display = "block"; st.textContent = "WebView error " + e.code + ": " + e.message; });
setTimeout(() => { init(); }, 5000);

// ---------------------------------------------------- cartella dati + installazione
async function readText(folder, name) { try { return await (await folder.getEntry(name)).read(); } catch (e) { return null; } }
async function writeText(folder, name, text) { await (await folder.createFile(name, { overwrite: true })).write(text); }
async function removeFile(name) { try { await (await data.getEntry(name)).delete(); } catch (e) { /* assente */ } }

async function install() {
  if (data) return;
  data = await fs.getDataFolder();                       // cartella dati del plugin (in AppData\Roaming)
  const eng = await (await fs.getPluginFolder()).getEntry("engine");
  const bundled = async (n) => (await eng.getEntry(n)).read();
  await writeText(data, "stop.txt", "stop");                  // chiude il motore in background della 2.0.0
  for (const n of OLD) await removeFile(n);
  for (const n of ENGINE) await writeText(data, n, await bundled(n));
  if ((await readText(data, "blacklist.txt")) === null) await writeText(data, "blacklist.txt", await bundled("blacklist.txt"));
  if ((await readText(data, "settings.json")) === null) {   // conserva le impostazioni della versione precedente
    await writeText(data, "settings.json", (await readText(data, "impostazioni.json")) || (await bundled("settings.json")));
  }
  await writeText(data, "version.txt", VERSION);          
}

async function loadSettings() {
  let c = { model: "medium", denoise: "light", tolerance: 0.4, pad: 0.15, area: "inout" };
  try { Object.assign(c, JSON.parse(await readText(data, "settings.json"))); } catch (e) { /* predefiniti */ }
  const blacklist = ((await readText(data, "blacklist.txt")) || "").split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith("#"));
  return { model: c.model, denoise: c.denoise, language: c.language || "auto", tolerance: Math.round(c.tolerance * 100), padding: c.pad, area: c.area || "inout", blacklist };
}
async function saveSettings(s) {
  let c = {};
  try { c = JSON.parse(await readText(data, "settings.json")) || {}; } catch (e) { /* nuovo */ }
  Object.assign(c, { model: s.model, denoise: s.denoise, tolerance: s.tolerance / 100, pad: s.padding, area: s.area, language: s.language === "auto" ? null : s.language });
  await writeText(data, "settings.json", JSON.stringify(c, null, 1));
  await writeText(data, "blacklist.txt", "# Managed by WordniKer: one entry per line\n" + s.blacklist.join("\n") + "\n");
}

// ---------------------------------------------------- Premiere: selezione e marker
function computeSegment(clipStart, clipEnd, sourceIn, rs, re) {
  const a = Math.max(clipStart, rs), b = Math.min(clipEnd, re);
  if (!(b - a >= 0.05)) return null;
  return { source_start: sourceIn + (a - clipStart), source_end: sourceIn + (b - clipStart), timeline_start: a };
}
async function seq() {
  const project = await ppro.Project.getActiveProject();
  if (!project) throw new Error("No project is open.");
  const sequence = await project.getActiveSequence();
  if (!sequence) throw new Error("No active sequence. Open one in the timeline.");
  return { project, sequence };
}
async function readSelection() {
  const { sequence } = await seq();
  const sel = await sequence.getSelection();
  const items = sel ? await sel.getTrackItems() : [];
  const clips = [], notes = [], seen = new Set();
  for (const item of items || []) {
    let name = "clip";
    try {
      const clip = ppro.ClipProjectItem.cast(await item.getProjectItem());
      name = (clip && clip.name) || "clip";
      const path = clip ? await clip.getMediaFilePath() : "";
      if (!path) { notes.push('"' + name + '" has no source file (nested sequence?).'); continue; }
      const c = { name, path, start: (await item.getStartTime()).seconds, end: (await item.getEndTime()).seconds, sourceIn: (await item.getInPoint()).seconds };
      const key = [path, c.sourceIn.toFixed(3), c.start.toFixed(3)].join("|");
      if (!seen.has(key)) { seen.add(key); clips.push(c); }   // video e audio collegati: stesso tratto
    } catch (e) { notes.push('"' + name + '" is not readable (' + errText(e) + ")."); }
  }
  return { clips, notes };
}
async function toSegments(area) {
  let rs = -Infinity, re = Infinity;
  if (area === "inout" && range) { rs = range.in; re = range.out; }   // senza In/Out validi: clip interi
  const segments = [], notes = [];
  for (const c of loaded) {
    const part = computeSegment(c.start, c.end, c.sourceIn, rs, re);
    if (part) segments.push(Object.assign({ clip_name: c.name, media_path: c.path }, part));
    else notes.push('"' + c.name + '" is outside the in/out range.');
  }
  return { segments, notes };
}
async function pushSelection() {
  try { loaded = (await readSelection()).clips; } catch (e) { loaded = []; }
  range = null;
  try {
    const { sequence } = await seq();
    const a = (await sequence.getInPoint()).seconds, b = (await sequence.getOutPoint()).seconds;
    if (b > a) range = { in: a, out: b };
  } catch (e) { /* intervallo non disponibile */ }
  post({ type: "selection", clips: loaded.map((c) => ({ name: c.name, path: c.path, start: c.start, duration: c.end - c.start })), range });
}
async function pushLog() {
  let present = false;
  try { await (await data.getEntry("logs")).getEntry("transcription_log.txt"); present = true; } catch (e) { /* nessun log */ }
  post({ type: "log", present });
}
async function openLog() {
  const result = await shell.openPath(data.nativePath.replace(/[\\/]+$/, "") + "\\logs", "WordniKer wants to open the folder with your transcription log.");
  if (result) throw new Error(result);
}
async function ownMarkers() {
  const { project, sequence } = await seq();
  const markers = await ppro.Markers.getMarkers(sequence);
  const mine = [];
  for (const m of await markers.getMarkers()) { const n = await m.getName(); if (typeof n === "string" && n.startsWith(TAG)) mine.push(m); }
  return { project, markers, mine };
}
async function pushMarkers() {
  try { post({ type: "markers", present: (await ownMarkers()).mine.length > 0 }); } catch (e) { post({ type: "markers", present: false }); }
}
async function createMarkers(matches) {
  const { project, markers } = await ownMarkers();
  const type = ppro.Marker.MARKER_TYPE_COMMENT || "Comment";
  let ok = false;
  project.lockedAccess(() => {
    ok = project.executeTransaction((tx) => {
      for (const m of matches) {
        tx.addAction(markers.createAddMarkerAction(TAG + " " + m.detected, type,
          ppro.TickTime.createWithSeconds(Math.max(0, m.start)), ppro.TickTime.createWithSeconds(Math.max(0.04, m.end - m.start)),
          "Blacklist: " + m.blacklist_entry + " (score " + m.score + ")"));
      }
    }, "Add WordniKer markers");
  });
  if (!ok) throw new Error("Premiere refused to create the markers.");
  return matches.length;
}
async function removeMarkers() {
  const { project, markers, mine } = await ownMarkers();
  if (mine.length) {
    let ok = false;
    project.lockedAccess(() => { ok = project.executeTransaction((tx) => { for (const m of mine) tx.addAction(markers.createRemoveMarkerAction(m)); }, "Remove WordniKer markers"); });
    if (!ok) throw new Error("Premiere refused to remove the markers.");
  }
  await pushMarkers();
}

// ---------------------------------------------------- motore (Python: parte con Start e si chiude a fine lavoro)
const DEAD_MS = 5000;   // senza segnali da Python per questo tempo = finestra chiusa
const enginePath = (name) => data.nativePath.replace(/[\\/]+$/, "") + "\\" + name;
const installed = async () => (await readText(data, "installed.txt")) !== null;   // lo scrive setup.bat
async function pushEngine() {
  if (!data) return;
  const ready = await installed();
  if (ready !== engineState) { engineState = ready; post({ type: "engine", ready }); }
}
async function setup() {
  await install();
  const result = await shell.openPath(enginePath("setup.bat"), "WordniKer needs to install its analysis engine (only the first time).");
  if (result) throw new Error(result);
}
async function cancel() {
  if (!busy || !job) return;
  cancelled = true;
  await writeText(data, "cancel.txt", job);
}
async function waitResult() {
  const t0 = Date.now(); let beat = null, beatAt = 0;
  for (;;) {
    await sleep(500);
    if (cancelled) return null;
    const r = await readText(data, "result.json");
    if (r) { try { const res = JSON.parse(r); if (res.job_id === job) return res; } catch (e) { /* letto a meta' */ } }
    const st = await readText(data, "status.json");
    if (st) { try { const o = JSON.parse(st); if (o.job_id === job) post({ type: "progress", phase: o.phase, pct: o.pct }); } catch (e) { /* idem */ } }
    const b = await readText(data, "alive.txt");
    if (b && b.startsWith(job + ":") && b !== beat) { beat = b; beatAt = Date.now(); }
    if (beat && Date.now() - beatAt > DEAD_MS) return null;   // finestra chiusa dall'utente
    if (!beat && Date.now() - t0 > 45000) throw new Error("The engine did not start. Press Set up again.");
  }
}
async function start(s) {
  if (busy) return;
  busy = true; cancelled = false; job = null;
  let stage = "install";
  try {
    await install();
    stage = "engine";
    if (!(await installed())) throw new Error("The engine is not installed. Press Set up.");
    stage = "selection";
    if (!loaded.length) throw new Error("No tracks loaded. Select clips in the timeline, then press reload.");
    const { segments, notes } = await toSegments(s.area);
    if (!segments.length) throw new Error(notes.join(" ") || "No clip can be analyzed.");
    stage = "request";
    await saveSettings(s);
    job = String(Date.now());
    for (const n of ["result.json", "status.json", "alive.txt"]) await removeFile(n);
    try { await (await (await data.getEntry("logs")).getEntry("transcription_log.txt")).delete(); } catch (e) { /* assente */ }
    await pushLog();
    await writeText(data, "request.json", JSON.stringify({ job_id: job, segments }));
    stage = "launch";
    const refused = await shell.openPath(enginePath("run.bat"), "WordniKer starts its analysis engine. It closes when the analysis is done.");
    if (refused) throw new Error(refused);
    stage = "analysis";
    const res = await waitResult();
    if (!res) { post({ type: "cancelled" }); return; }
    stage = "markers";
    if (!res.ok) throw new Error(res.error || "Analysis failed.");
    if (!res.matches.length && res.warnings.length) throw new Error(res.warnings.join(" "));
    const n = res.matches.length ? await createMarkers(res.matches) : 0;
    post({ type: "done", count: n, language: res.language, warning: res.warnings.join(" ") });
    await pushMarkers();
  } catch (e) { post({ type: "error", message: "[" + stage + "] " + errText(e) }); }
  finally { busy = false; await pushLog(); }
}

window.addEventListener("message", async (e) => {
  let m = e.data;
  if (typeof m === "string") { try { m = JSON.parse(m); } catch (x) { return; } }
  try {
    if (m.type === "ready") { if (!skipped.size) st.style.display = "none"; engineState = null; await init(); await pushEngine(); }
    else if (m.type === "refresh") { await pushSelection(); await pushMarkers(); }
    else if (m.type === "start") await start(m.settings);
    else if (m.type === "cancel") await cancel();
    else if (m.type === "setup") await setup();
    else if (m.type === "delete") await removeMarkers();
    else if (m.type === "openLog") await openLog();
    else if (m.type === "link" && LINKS[m.id]) await shell.openExternal(LINKS[m.id], "WordniKer opens this page in your browser.");
  } catch (err) { post({ type: "error", message: errText(err) }); }
});
