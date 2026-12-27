/* WordniKer UI - comportamento.
   Il layout e' in style.css; qui: stato, componenti, viste del pannello, collegamento col plugin e scelta del formato. */

/* ===== 1. Utilita', costanti, stato ===== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const el = (tag, className = "", text = "") => Object.assign(document.createElement(tag), { className, textContent: text });
const send = (m) => window.uxpHost && window.uxpHost.postMessage(m); // verso il plugin
const css = (name) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
const fmtTime = (s) => {
  s = Math.max(0, Math.round(s));
  const p = (n) => String(n).padStart(2, "0");
  return p(Math.floor(s / 3600)) + ":" + p(Math.floor(s / 60) % 60) + ":" + p(s % 60);
};

const SIDE_MIN_W = 640; // larghezza minima per affiancare pulsanti e impostazioni
const DRAG_START = 3; // px di movimento prima che il trascinamento del numero inizi
const DRAG_RANGE = 250; // px che percorrono l'intera scala trascinando il numero
const THUMB_GAP = 10; // vuoto nella linea dello slider attorno alla manopola (px)

const S = {
  model: "medium", language: "auto", denoise: "light", tolerance: 40, padding: 0.15, area: "inout",
  blacklist: [],
  markers: false, running: false, log: false, engine: true,
};
let selection = { clips: [], range: null }; // clip caricati dal plugin (all'avvio e con il pulsante di ricarica)
let view = "settings"; // vista mostrata nel pannello: settings | tracks | black
const VIEWS = {
  settings: { id: "vSettings", title: "Settings" },
  tracks: { id: "vTracks", title: "Tracklist" },
  black: { id: "vBlack", title: "Blacklist" },
};

/* ===== 2. Parti visibili: traccia, pulsanti, avanzamento, errori, tooltip ===== */
function render() {
  const found = selection.clips.length > 0;
  $("#sel").classList.toggle("has", found);
  $("#sel").textContent = found ? "track found" : "no track selected";
  $("#del").classList.toggle("live", S.markers);
  $("#logBtn").classList.toggle("live", S.log);
  $("#go .t").textContent = S.running ? "Cancel" : S.engine ? "Start" : "Set up";
  if (view === "tracks") renderTracks();
}
let hideTimer = 0;
function showRun(text, pct) {
  clearTimeout(hideTimer); // una chiusura rimasta in attesa non deve nascondere il nuovo avanzamento
  $("#run").classList.add("show");
  $("#run").classList.remove("stopped");
  $("#bar").style.width = pct + "%";
  $("#phase").textContent = text;
}
function hideRun(delay = 0) {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => $("#run").classList.remove("show"), delay);
}
function showError(message) {
  $("#errMsg").textContent = message;
  $("#ovErr").classList.add("show");
}
$("#errOk").onclick = () => $("#ovErr").classList.remove("show");

const tip = $("#panel").appendChild(el("div", "tip"));
const hideTip = () => tip.classList.remove("show");
function showTip(anchor, nodes) {
  tip.replaceChildren(...nodes);
  tip.classList.add("show");
  const r = anchor.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = clamp(r.left, 8, window.innerWidth - w - 8) + "px";
  tip.style.top = (window.innerHeight - r.bottom >= h + 12 ? r.bottom + 6 : Math.max(8, r.top - h - 6)) + "px";
}

/* ===== 3. Aiuto: restando fermi su una voce compare la spiegazione ===== */
const HELP_DELAY = 700; // ms
const HELP = {
  model: ["Model", "The Whisper model that transcribes your audio.",
    [["Small", "fastest, but misses more words"], ["Medium", "a good balance of speed and accuracy"], ["Large-v3", "the most accurate, but slow and memory hungry"]]],
  language: ["Language", "The language spoken in your clips.",
    [["Auto", "detected once for each source file"], ["A language", "choose it if detection gets it wrong or clips are very short"]]],
  denoise: ["De-noise", "Cleans up the audio before transcribing it.",
    [["Off", "the audio stays as it is"], ["Light", "cuts low rumble and hum under 100 Hz"], ["Strong", "also reduces background noise, but quiet voices may suffer"]]],
  area: ["Area", "Which part of your clips gets analyzed.",
    [["Whole source", "the full length of each clip"], ["Use in/out", "only what falls between your In and Out points"]]],
  tolerance: ["Tolerance", "How close a word has to be to a blacklist entry to get flagged.",
    [["Low", "only near exact matches"], ["High", "catches more variations, with more false alarms"]]],
  padding: ["Padding (sec)", "Extra time added before and after each marker.",
    [["0", "the marker is as long as the word"], ["1", "one extra second on each side"]]],
  log: ["Transcription log", "Opens the folder with every word heard in your last analysis.", []],
};
let tipTimer = 0;
const cancelTip = () => { clearTimeout(tipTimer); hideTip(); };
$$(".block[data-help]").forEach((row) => {
  const [title, text, opts] = HELP[row.dataset.help];
  row.onpointerenter = () => {
    tipTimer = setTimeout(() => !popFor && showTip(row, [
      el("div", "tip-name", title),
      el("div", "tip-text", text),
      ...opts.map(([name, desc]) => { const d = el("div", "tip-meta"); d.append(el("b", "", name), ": " + desc); return d; }),
    ]), HELP_DELAY);
  };
  row.onpointerleave = cancelTip;
  row.addEventListener("pointerdown", cancelTip, true);
});

/* ===== 4. Menu a tendina (Model, De-noise, Area) =====
   Le voci sono lette dai pulsanti nascosti .grp; un solo popup, fuori dal pannello che scorre, non viene mai tagliato. */
const ddChev = $(".tab .chev").outerHTML.replace('class="chev"', 'class="dd-chev"');
const pop = $("#panel").appendChild(el("div", "dd-pop"));
let popFor = null;

function closePop() {
  pop.classList.remove("show");
  if (popFor) popFor.classList.remove("open");
  popFor = null;
}
function syncOpts() {
  $$(".grp").forEach((g) => {
    const cur = $$("button", g).find((b) => b.dataset.v === S[g.dataset.key]);
    $("span", g.nextElementSibling).textContent = cur ? cur.textContent : "";
  });
}
function setOpt(key, value) {
  S[key] = value;
  syncOpts();
  if (key === "area") render(); // la vista Tracklist mostra l'area scelta
}
function openPop(dd) {
  const key = dd.dataset.key;
  pop.replaceChildren(
    ...$$("button", $('.grp[data-key="' + key + '"]')).map((b) => {
      const o = el("button", "dd-opt" + (b.dataset.v === S[key] ? " sel" : ""), b.textContent);
      o.onclick = (e) => { e.stopPropagation(); closePop(); setOpt(key, b.dataset.v); };
      return o;
    })
  );
  const r = $(".dd-btn", dd).getBoundingClientRect();
  pop.style.minWidth = r.width + "px";
  pop.classList.add("show");
  const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = clamp(r.left, 4, window.innerWidth - w - 4) + "px";
  pop.style.top = (window.innerHeight - r.bottom >= h + 8 ? r.bottom + 4 : Math.max(4, r.top - h - 4)) + "px";
  dd.classList.add("open");
  popFor = dd;
}
$$(".grp").forEach((g) => {
  const dd = el("div", "dd");
  dd.dataset.key = g.dataset.key;
  dd.innerHTML = '<button class="dd-btn"><span></span>' + ddChev + "</button>";
  g.after(dd);
  $(".dd-btn", dd).onclick = (e) => {
    e.stopPropagation();
    const wasOpen = popFor === dd;
    closePop();
    if (!wasOpen) openPop(dd);
  };
});
$("#logBtn").innerHTML = ddChev.replace("dd-chev", "log-chev");
$$(".social button").forEach((b) => (b.onclick = () => send({ type: "link", id: b.dataset.id })));
$("#logBtn").onclick = () => S.log && send({ type: "openLog" });
syncOpts(); // mostra subito i valori nei menu (senza aspettare le impostazioni dal plugin)
document.addEventListener("click", closePop);

/* ===== 5. Slider: trascinabili, e il numero si puo' trascinare o digitare =====
   o = { min, max, step, v (valore iniziale), val (id del numero), fmt, parse, on (chiamata a ogni cambio) } */
function slider(box, o) {
  const [a, r, th] = [$(".a", box), $(".s2", box), $(".thumb", box)];
  const ve = $(o.val);
  let v = o.v;
  const draw = () => {
    const W = box.clientWidth, p = ((v - o.min) / (o.max - o.min)) * W;
    a.style.width = Math.max(0, p - THUMB_GAP) + "px";
    r.style.left = p + THUMB_GAP + "px";
    r.style.width = Math.max(0, W - p - THUMB_GAP) + "px";
    th.style.left = p + "px";
    ve.textContent = o.fmt(v);
  };
  const set = (x) => {
    v = +clamp(Math.round(x / o.step) * o.step, o.min, o.max).toFixed(2);
    draw();
    o.on(v);
  };

  // trascinando la linea
  const fromPointer = (e) => {
    const q = box.getBoundingClientRect();
    set(o.min + clamp((e.clientX - q.left) / q.width, 0, 1) * (o.max - o.min));
  };
  box.onpointerdown = (e) => { box.setPointerCapture(e.pointerId); box.classList.add("drag"); fromPointer(e); };
  box.onpointermove = (e) => box.classList.contains("drag") && fromPointer(e);
  box.onpointerup = box.onpointercancel = () => box.classList.remove("drag");

  // trascinando il numero: destra/su aumenta, sinistra/giu diminuisce; a cursore fermo il valore non cambia
  let last = null, travel = 0, fv = v, dragged = false;
  ve.onpointerdown = (e) => { ve.setPointerCapture(e.pointerId); last = [e.clientX, e.clientY]; travel = 0; fv = v; dragged = false; };
  ve.onpointermove = (e) => {
    if (!last) return;
    const dx = e.clientX - last[0], dy = e.clientY - last[1];
    last = [e.clientX, e.clientY];
    travel += Math.abs(dx) + Math.abs(dy);
    if (travel < DRAG_START) return;
    dragged = true;
    fv = clamp(fv + ((dx - dy) * (o.max - o.min)) / DRAG_RANGE, o.min, o.max);
    set(fv);
  };
  ve.onpointerup = ve.onpointercancel = () => { last = null; };

  // cliccando il numero: modifica a mano
  ve.onclick = () => {
    if (dragged) { dragged = false; return; }
    const input = Object.assign(el("input", "val edit"), { value: o.fmt(v) });
    ve.replaceWith(input);
    input.focus();
    input.select();
    const done = (ok) => {
      if (ok) { const n = o.parse(input.value); if (!isNaN(n)) set(n); }
      input.replaceWith(ve);
    };
    input.onkeydown = (e) => { if (e.key === "Enter") done(true); if (e.key === "Escape") done(false); };
    input.onblur = () => input.isConnected && done(true);
  };

  new ResizeObserver(draw).observe(box);
  box.setValue = set;
  set(v);
}
const toNumber = (s) => parseFloat(s.replace(",", "."));
slider($("#sTol"), {
  min: 0, max: 100, step: 1, v: S.tolerance, val: "#vTol",
  fmt: String,
  parse: (s) => { const n = toNumber(s); return isNaN(n) ? (/^\s*-/.test(s) ? 0 : NaN) : Math.round(n); }, // "-" = 0
  on: (v) => (S.tolerance = v),
});
slider($("#sPad"), {
  min: 0, max: 1, step: 0.01, v: S.padding, val: "#vPad",
  fmt: (v) => v.toFixed(2),
  parse: toNumber,
  on: (v) => (S.padding = v),
});

/* ===== 6. Viste del pannello: Settings, Tracklist, Blacklist ===== */
function setView(name) {
  view = name;
  for (const [key, v] of Object.entries(VIEWS)) $("#" + v.id).classList.toggle("on", key === name);
  $("#shead").textContent = $("#tabText").textContent = VIEWS[name].title;
  $("#sheet").scrollTop = 0;
  $("#sheet").classList.toggle("black", name === "black");
  hideTip();
  closePop();
  if (name === "tracks") renderTracks();
  if (name === "black") fitBlacklist();
  updateShadows(); // subito: se la vista non cambia dimensione nessuno le ricalcola
}
function openView(name) {
  if ($("#panel").classList.contains("dm") && drawerOpen && view === name) return setDrawer(false); // stesso pulsante: chiude
  setView(name);
  setDrawer(true); // agisce solo nel formato a scomparsa
}
$("#tlBtn").onclick = () => openView("tracks");
$("#blBtn").onclick = () => openView("black");
$("#stBtn").onclick = () => openView("settings");

// Tracklist: informazioni generali e un elemento per ogni clip selezionato
function renderTracks() {
  // con "Use in/out" si mostra solo la parte di ogni clip che cade tra In e Out
  const range = S.area === "inout" ? selection.range : null;
  const clips = selection.clips
    .map((c) => ({ ...c, from: range ? Math.max(c.start, range.in) : c.start, to: range ? Math.min(c.start + c.duration, range.out) : c.start + c.duration }))
    .filter((c) => c.to - c.from >= 0.05);
  $("#tlArea").textContent = $('.grp[data-key="area"] button[data-v="' + S.area + '"]').textContent;
  $("#tlN").textContent = clips.length;
  $("#tlList").replaceChildren(
    ...(clips.length
      ? clips.map((c) => {
          const item = el("div", "block item");
          const meta = el("div", "meta", fmtTime(c.from) + " - " + fmtTime(c.to));
          if (c.noAudio) meta.append(el("span", "skip", " • no audio, will be skipped"));
          item.append(el("div", "name", c.name), meta);
          item.title = c.path;
          return item;
        })
      : [el("p", "empty", selection.clips.length ? "No tracks between In and Out" : "Select any track and reload to show them here")])
  );
  updateShadows();
}

// Blacklist: testo modificabile, si applica con Apply; l'icona di avviso compare se ci sono modifiche non applicate
const blText = $("#blText");
const blacklistLines = (text) => text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
function fitBlacklist() {
  const sheet = $("#sheet"), top = sheet.scrollTop; // "auto" accorcia la casella e farebbe saltare lo scorrimento
  blText.style.height = "auto";
  blText.style.height = blText.scrollHeight + 2 + "px"; // + bordo
  blText.scrollTop = 0;
  sheet.scrollTop = top;
}
// tiene visibile la riga in cui si scrive, sopra la barra Apply e la sua ombra
function followCaret() {
  const line = blText.value.slice(0, blText.selectionStart).split("\n").length;
  const over = blText.getBoundingClientRect().top + 9 + line * 24 - ($(".applybar").getBoundingClientRect().top - css("--fade-h"));
  if (over > 0) $("#sheet").scrollTop += over;
}
function updateBlacklist() {
  const lines = blacklistLines(blText.value);
  $("#blN").textContent = lines.length;
  $("#vBlack").classList.toggle("dirty", lines.join("\n") !== S.blacklist.join("\n"));
}
function loadBlacklist() {
  blText.value = S.blacklist.join("\n");
  fitBlacklist();
  updateBlacklist();
}
blText.oninput = () => { fitBlacklist(); updateBlacklist(); followCaret(); updateShadows(); };
$("#blApply").onclick = () => {
  S.blacklist = blacklistLines(blText.value);
  updateBlacklist();
};
loadBlacklist();

/* ===== 7. Collegamento con il plugin (messaggi UXP) ===== */
$("#refresh").onclick = (e) => {
  const b = e.currentTarget;
  b.classList.remove("spin");
  void b.offsetWidth; // riavvia l'animazione
  b.classList.add("spin");
  send({ type: "refresh" });
};
// i marker si cancellano solo dopo conferma
const confirmDel = (show) => $("#ovDel").classList.toggle("show", show);
$("#del").onclick = () => S.markers && confirmDel(true);
$("#delNo").onclick = () => confirmDel(false);
$("#delYes").onclick = () => { confirmDel(false); send({ type: "delete" }); };
$("#ovDel").onclick = (e) => e.target.id === "ovDel" && confirmDel(false);
// la firma va su due righe quando la riga intera non entra accanto alle icone (o alla linguetta)
function fitSign() {
  const sign = $(".sign"), by = $("#by");
  by.classList.remove("two");
  const room = $("#panel").classList.contains("sbs")
    ? sign.clientWidth - 2 * css("--inset") - $(".social").offsetWidth
    : (sign.clientWidth - $("#tab").offsetWidth) / 2;
  by.classList.toggle("two", by.offsetWidth > room - 16);
}
const signWatch = new ResizeObserver(fitSign);
[$(".sign"), $("#tab")].forEach((n) => signWatch.observe(n));
document.fonts.ready.then(fitSign);
$("#go").onclick = () => {
  if (S.running) return send({ type: "cancel" });
  if (!S.engine) { showRun("Follow the setup window", 0); return send({ type: "setup" }); }
  const { markers, running, log, engine, ...settings } = S;
  S.running = true;
  render();
  showRun("Starting…", 0);
  send({ type: "start", settings });
};
function applySettings(s) {
  Object.assign(S, s);
  syncOpts();
  $("#sTol").setValue(S.tolerance);
  $("#sPad").setValue(S.padding);
  loadBlacklist();
  render();
}
window.addEventListener("message", (e) => {
  const m = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
  switch (m.type) {
    case "settings": applySettings(m.settings); break;
    case "selection": selection = { clips: m.clips || [], range: m.range || null }; render(); break;
    case "engine":
      if (m.ready && !S.engine) hideRun();
      S.engine = m.ready; render(); break;
    case "version": $("#ver").textContent = m.text; fitSign(); break;
    case "log": S.log = m.present; render(); break;
    case "cancelled":
      S.running = false; render();
      showRun("Operation cancelled by the user", 0);
      $("#run").classList.add("stopped");
      break;
    case "markers": S.markers = m.present; render(); break;
    case "progress": showRun(m.phase, m.pct); break;
    case "done":
      S.running = false; render();
      showRun((m.language ? m.language + " · " : "") +
        (m.count ? "Done: " + m.count + (m.count === 1 ? " marker" : " markers") : m.found ? "Done: already marked" : "Done: no words found") +
        (m.sequence ? " in " + m.sequence : ""), 100);
      hideRun(m.sequence ? 6000 : 2500);
      if (m.warning) showError(m.warning);
      break;
    case "error":
      S.running = false; render();
      hideRun();
      showError(m.message || "Unknown error");
      break;
  }
});

/* ===== 8. Formato: impilato, affiancato (sbs), Settings a scomparsa (dm), compatto (mini) =====
   Si sceglie solo in base allo spazio, sempre sull'altezza della vista Settings (cosi' cambiare vista non cambia il formato). */
let drawerOpen = false;
function layout() {
  const panel = $("#panel"), H = window.innerHeight;
  closePop();
  hideTip();
  panel.classList.add("noanim"); // niente transizioni mentre si ricalcola
  panel.classList.remove("dm", "sbs", "mini");

  const settingsH = $$("#vSettings .block").length * css("--sec-h") + $$("#vSettings .slide").length * css("--slide-extra") + css("--sheet-pad-top") + css("--sheet-end");
  const topH = () => $("#topIn").offsetHeight + (panel.classList.contains("sbs") ? css("--tab-h") : 0); // nell'affiancato anche la firma
  if ($(".top").offsetHeight + $("#tab").offsetHeight + settingsH <= H) {
    drawerOpen = false; // tutto impilato e aperto
  } else if (window.innerWidth >= SIDE_MIN_W) {
    panel.classList.add("sbs"); // la colonna destra scorre da sola
    if (topH() > H) panel.classList.add("mini");
    drawerOpen = false;
  } else {
    panel.classList.add("dm");
    if (topH() + $("#tab").offsetHeight > H) panel.classList.add("mini"); // Settings coprirebbe i pulsanti
  }

  panel.classList.toggle("open", panel.classList.contains("dm") && drawerOpen);
  updateShadows();
  void panel.offsetHeight; // applica lo stato finale senza animare
  panel.classList.remove("noanim");
}
function setDrawer(open) {
  const panel = $("#panel");
  if (!panel.classList.contains("dm")) return;
  drawerOpen = open;
  panel.classList.toggle("open", open); // solo la classe: cosi' la transizione parte
}
$("#tab").onclick = () => setDrawer(!drawerOpen);
$("#scrim").onclick = () => setDrawer(false);
// le ombre dipendono solo da cosa e' davvero nascosto: sopra (.scrolled) e sotto (.more)
function updateShadows() {
  const s = $("#sheet");
  s.classList.toggle("scrolled", s.scrollTop > 2);
  s.classList.toggle("more", s.scrollHeight - s.clientHeight - s.scrollTop > 2);
}
$("#sheet").addEventListener("scroll", () => { closePop(); updateShadows(); });
const shadowWatch = new ResizeObserver(updateShadows);
[$("#sheet"), $("#vSettings"), $("#vTracks"), $("#vBlack")].forEach((n) => shadowWatch.observe(n));
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if ($("#ovDel").classList.contains("show")) confirmDel(false);
  else if (popFor) closePop();
  else setDrawer(false);
});
let layoutFrame = 0;
const scheduleLayout = () => {
  cancelAnimationFrame(layoutFrame);
  layoutFrame = requestAnimationFrame(layout);
};
new ResizeObserver(scheduleLayout).observe($("#panel"));
window.addEventListener("resize", scheduleLayout);

/* ===== 9. Avvio ===== */
render();
layout();
window.addEventListener("load", () => setTimeout(() => send({ type: "ready" }), 1500)); // il plugin risponde con impostazioni e selezione
