// WordniKer: pannello nativo che ospita l'interfaccia (webview) e parla con Premiere e Python.
const { entrypoints, storage, shell } = require("uxp");
const ppro = require("premierepro");
const fs = storage.localFileSystem;
const TAG = "[BL]", VERSION = "1.0.0";
const ENGINE = ["engine.py", "blacklist_matcher.py", "run.bat", "setup.bat", "requirements.txt", "requirements-nvidia.txt"];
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
let loaded = [], range = null, target = null;   // clip, In/Out e sequenza dell'ultima ricarica: Start lavora solo su questi
const hasSound = new Map();                     // percorso -> risposta del motore (ha audio o no)
const IMAGE = /\.(png|jpe?g|gif|bmp|tiff?|psd|webp|ai|eps|tga|exr|dpx)$/i;
const MIN_MARKER = 0.05;                        // secondi: piu' corto non si crea (circa un fotogramma)

async function init() {
  if (started) return;
  started = true;
  try {
    await install();
    post({ type: "settings", settings: await loadSettings() });
    await pushSelection();
    await pushMarkers();
    await pushLog();
    await pushEngine();
    setInterval(pushEngine, 2000);
  } catch (e) { st.style.display = "block"; st.textContent = "Init error: " + errText(e); }
}

entrypoints.setup({ panels: { wordniker: { show() {} } } });
wv.addEventListener("loaderror", (e) => { st.style.display = "block"; st.textContent = "WebView error " + e.code + ": " + e.message; });
setTimeout(init, 5000);   // di riserva, se la pagina non manda "ready"

// ---------------------------------------------------- cartella dati + installazione
async function readText(folder, name) { try { return await (await folder.getEntry(name)).read(); } catch (e) { return null; } }
async function writeText(folder, name, text) { await (await folder.createFile(name, { overwrite: true })).write(text); }
async function removeFile(name) { try { await (await data.getEntry(name)).delete(); } catch (e) { /* assente */ } }

// Tutti i file di WordniKer stanno in %LOCALAPPDATA%\WordniKer (richiede "localFileSystem": "fullAccess"):
// app\ = motore, impostazioni, blacklist e log; accanto: librerie, modelli e uninstall.bat.
let installing = null;
const install = () => installing || (installing = prepare().catch((e) => { installing = null; throw e; }));   // una volta sola, anche se chiamata insieme

async function folderIn(parent, name) {
  try { return await parent.getEntry(name); } catch (e) { return parent.createFolder(name); }
}
async function prepare() {
  const home = require("os").homedir().replace(/\\/g, "/");
  const root = await folderIn(await fs.getEntryWithUrl("file:/" + home + "/AppData/Local"), "WordniKer");
  const folder = await folderIn(root, "app");
  const eng = await (await fs.getPluginFolder()).getEntry("engine");
  const bundled = async (n) => (await eng.getEntry(n)).read();
  for (const n of ENGINE) await writeText(folder, n, await bundled(n));
  await writeText(root, "uninstall.bat", await bundled("uninstall.bat"));
  for (const n of ["blacklist.txt", "settings.json"]) {
    if ((await readText(folder, n)) === null) await writeText(folder, n, await bundled(n));
  }
  data = folder;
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
// solo una risposta esplicita "nessun audio" conta; nel dubbio decide il motore, che apre il file
async function audioMissing(clip, path) {
  if (!path || IMAGE.test(path)) return true;
  try { return (await clip.getComponentChain(ppro.Constants.MediaType.AUDIO)) === null; } catch (e) { return false; }
}
async function readSelection(sequence) {
  const sel = await sequence.getSelection();
  const items = sel ? await sel.getTrackItems() : [];
  const clips = [], seen = new Set();
  for (const item of items || []) {
    try {
      const clip = ppro.ClipProjectItem.cast(await item.getProjectItem());
      if (clip && (await clip.isSequence())) continue;   // sequenze annidate: non supportate
      const name = (clip && clip.name) || (await item.getName()) || "clip";
      const path = clip ? await clip.getMediaFilePath() : "";
      const c = { name, path, silent: await audioMissing(clip, path), start: (await item.getStartTime()).seconds, end: (await item.getEndTime()).seconds, sourceIn: (await item.getInPoint()).seconds };
      const key = [path || name, c.sourceIn.toFixed(3), c.start.toFixed(3)].join("|");
      if (!seen.has(key)) { seen.add(key); clips.push(c); }   // video e audio collegati: stesso tratto
    } catch (e) { /* elemento senza media leggibile */ }
  }
  return clips;
}
async function toSegments(area) {
  let rs = -Infinity, re = Infinity;
  if (area === "inout" && range) { rs = range.in; re = range.out; }   // senza In/Out validi: clip interi
  const segments = [];
  for (const c of loaded) {
    const part = computeSegment(c.start, c.end, c.sourceIn, rs, re);
    if (part && c.path) segments.push(Object.assign({ clip_name: c.name, media_path: c.path }, part));
  }
  return segments;
}
function postSelection() {
  const clips = loaded.map((c) => ({ name: c.name, path: c.path, start: c.start, duration: c.end - c.start, noAudio: hasSound.has(c.path) ? !hasSound.get(c.path) : c.silent }));
  post({ type: "selection", clips, range });
}
async function pushSelection() {
  loaded = []; range = null; target = null;
  try {
    const { project, sequence } = await seq();
    target = { project: project.guid, sequence: sequence.guid };   // identificativi interni: non cambiano se si rinomina
    loaded = await readSelection(sequence);
    const a = (await sequence.getInPoint()).seconds, b = (await sequence.getOutPoint()).seconds;
    if (b > a) range = { in: a, out: b };
  } catch (e) { /* nessun progetto o sequenza aperta */ }
  postSelection();
}
// la sequenza da cui sono state caricate le clip, anche se ora non e' quella attiva
async function findSequence(t) {
  try {
    const project = await ppro.Project.getProject(t.project);
    const sequence = (await project.getSequences()).find((q) => q.guid.toString() === t.sequence.toString());
    if (sequence) return { project, sequence };
  } catch (e) { /* progetto chiuso */ }
  throw new Error("The sequence these clips were loaded from is no longer available (project closed or sequence deleted). No markers were added.");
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
async function ownMarkers(where) {
  const { project, sequence } = where || (await seq());
  const markers = await ppro.Markers.getMarkers(sequence);
  const mine = [];
  for (const m of await markers.getMarkers()) { const n = await m.getName(); if (typeof n === "string" && n.startsWith(TAG)) mine.push(m); }
  return { project, markers, mine };
}
async function pushMarkers() {
  try { post({ type: "markers", present: (await ownMarkers()).mine.length > 0 }); } catch (e) { post({ type: "markers", present: false }); }
}
// le parti di [start, end] non coperte dagli intervalli gia' occupati
function freeParts(start, end, taken) {
  let parts = [[start, end]];
  for (const [a, b] of taken) parts = parts.flatMap(([s, e]) => (b <= s || a >= e ? [[s, e]] : [[s, a], [b, e]].filter(([x, y]) => y > x)));
  return parts.filter(([s, e]) => e - s >= MIN_MARKER);
}
async function createMarkers(matches, where) {
  const { project, markers, mine } = await ownMarkers(where);
  const taken = [];
  for (const m of mine) {
    const from = (await m.getStart()).seconds;
    taken.push([from, from + Math.max(MIN_MARKER, (await m.getDuration()).seconds)]);
  }
  const added = [];   // un marker [BL] non si sovrappone mai a un altro: si crea solo la parte libera
  for (const m of [...matches].sort((a, b) => a.start - b.start)) {
    const from = Math.max(0, m.start);
    for (const [a, b] of freeParts(from, Math.max(m.end, from + MIN_MARKER), taken)) { added.push({ m, a, b }); taken.push([a, b]); }
  }
  if (!added.length) return 0;
  const type = ppro.Marker.MARKER_TYPE_COMMENT || "Comment";
  let ok = false;
  project.lockedAccess(() => {
    ok = project.executeTransaction((tx) => {
      for (const { m, a, b } of added) {
        tx.addAction(markers.createAddMarkerAction(TAG + " " + m.detected, type,
          ppro.TickTime.createWithSeconds(a), ppro.TickTime.createWithSeconds(b - a),
          "Blacklist: " + m.blacklist_entry + " (score " + m.score + ")"));
      }
    }, "Add WordniKer markers");
  });
  if (!ok) throw new Error("Premiere refused to create the markers.");
  return added.length;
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
  if (!busy) return;
  cancelled = true;
  if (job) await writeText(data, "cancel.txt", job);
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
    const where = target;   // fissata ora: ricaricare o cambiare sequenza non la sposta
    const segments = await toSegments(s.area);
    if (!segments.length) throw new Error("Nothing to analyze: the loaded clips have no media or are outside the in/out range.");
    stage = "request";
    await saveSettings(s);
    job = String(Date.now());
    for (const n of ["result.json", "status.json", "alive.txt"]) await removeFile(n);
    try { await (await (await data.getEntry("logs")).getEntry("transcription_log.txt")).delete(); } catch (e) { /* assente */ }
    await pushLog();
    await writeText(data, "request.json", JSON.stringify({ job_id: job, segments }));
    if (cancelled) { post({ type: "cancelled" }); return; }
    stage = "launch";
    const refused = await shell.openPath(enginePath("run.bat"), "WordniKer starts its analysis engine. It closes when the analysis is done.");
    if (refused) throw new Error(refused);
    stage = "analysis";
    const res = await waitResult();
    if (!res) { post({ type: "cancelled" }); return; }
    stage = "markers";
    if (!res.ok) throw new Error(res.error || "Analysis failed.");
    for (const x of segments) hasSound.set(x.media_path, !res.silent.includes(x.media_path));
    postSelection();
    const found = res.matches.length;
    const count = found ? await createMarkers(res.matches, await findSequence(where)) : 0;
    let elsewhere = "";   // nome della sequenza marcata, solo se non e' quella aperta
    if (count) {
      const marked = (await findSequence(where)).sequence;
      try { if ((await seq()).sequence.guid.toString() !== marked.guid.toString()) elsewhere = marked.name; } catch (e) { elsewhere = marked.name; }
    }
    post({ type: "done", count, found, sequence: elsewhere, language: res.language, warning: res.warnings.join(" ") });
    await pushMarkers();
  } catch (e) { post({ type: "error", message: "[" + stage + "] " + errText(e) }); }
  finally { busy = false; await pushLog(); }
}

window.addEventListener("message", async (e) => {
  let m = e.data;
  if (typeof m === "string") { try { m = JSON.parse(m); } catch (x) { return; } }
  try {
    if (m.type === "ready") { st.style.display = "none"; engineState = null; post({ type: "version", text: VERSION }); await init(); await pushEngine(); }
    else if (m.type === "refresh") { await pushSelection(); await pushMarkers(); }
    else if (m.type === "start") await start(m.settings);
    else if (m.type === "cancel") await cancel();
    else if (m.type === "setup") await setup();
    else if (m.type === "delete") await removeMarkers();
    else if (m.type === "openLog") await openLog();
    else if (m.type === "link" && LINKS[m.id]) await shell.openExternal(LINKS[m.id], "WordniKer opens this page in your browser.");
  } catch (err) { post({ type: "error", message: errText(err) }); }
});
