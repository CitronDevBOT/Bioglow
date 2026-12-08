/* ===== SETTINGS you can change =====
   lo..hi  = the "happy range" (full points inside it)
   soft    = how far outside the range before points drop to zero
   weight  = how much this reading matters (all weights add up to 1) */
const CONFIG = {
  temp:     { lo: 15, hi: 28, soft: 18, weight: 0.25 },   // °C
  humidity: { lo: 40, hi: 70, soft: 30, weight: 0.20 },   // %
  light:    { lo: 40, hi: 80, soft: 40, weight: 0.25 },   // %
  soil:     { lo: 30, hi: 60, soft: 30, weight: 0.30 },   // %
  unsafeBelow: 40                                         // a score under this is "unsafe"
};
const FACTORS = [
  { key: "temp",     name: "Temperature",   unit: " °C", icon: "🌡️" },
  { key: "humidity", name: "Humidity",      unit: "%",   icon: "💧" },
  { key: "light",    name: "Light",         unit: "%",   icon: "☀️" },
  { key: "soil",     name: "Soil moisture", unit: "%",   icon: "🌱" }
];
const SERIES_NAMES = { score: "Score", temp: "Temperature (°C)", humidity: "Humidity (%)", light: "Light (%)", soil: "Soil moisture (%)" };

const SAMPLE_CSV = `Time_ms,SoilMoisture,Temp_C,Humidity_Pct,LightLevel,PumpStatus
10000,565,19.6,60.0,0,OFF
10000,569,19.6,60.0,2,OFF
10000,569,19.8,60.0,2,OFF
20000,564,20.0,60.0,0,OFF
30000,563,20.1,59.0,0,OFF
40000,563,20.2,59.0,0,OFF
50000,563,20.2,59.0,0,OFF
60000,562,20.1,59.0,0,OFF
70000,563,20.1,59.0,0,OFF
80000,563,20.0,59.0,0,OFF
90000,562,20.0,60.0,0,OFF
100000,564,20.0,60.0,0,OFF
110000,562,19.9,60.0,0,OFF
120000,562,19.9,60.0,0,OFF`;

const $ = id => document.getElementById(id);
// Keys copied from docs can carry smart quotes / invisible characters that are
// illegal in an HTTP header, so keep only printable ASCII before sending.
const apiKey = () => $("key").value.replace(/[^\x20-\x7E]/g, "").trim();
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
let headers = [], rows = [], summary = null, series = null, current = "score", lastHeaders = "", timer = null;

/* ---------- 1. Read the CSV ---------- */
$("drop").onclick = () => $("file").click();
$("drop").ondragover = e => { e.preventDefault(); $("drop").classList.add("over"); };
$("drop").ondragleave = () => $("drop").classList.remove("over");
$("drop").ondrop = e => { e.preventDefault(); $("drop").classList.remove("over"); loadFile(e.dataTransfer.files[0]); };
$("file").onchange = e => loadFile(e.target.files[0]);
$("sampleBtn").onclick = () => parseCsv(SAMPLE_CSV, "sample data");

function loadFile(f) {
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => parseCsv(reader.result, f.name);
  reader.readAsText(f);
}

function parseCsv(text, name) {
  $("err").textContent = "";
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) { $("fileMsg").textContent = "That file looks empty."; return; }
  const sep = [",", ";", "\t"].reduce((a, b) => lines[0].split(b).length > lines[0].split(a).length ? b : a);
  const split = l => l.split(sep).map(s => s.trim().replace(/^"|"$/g, ""));

  const ids = ["cT", "cH", "cL", "cM", "cP"];
  const previous = ids.map(id => $(id).value);
  headers = split(lines[0]);
  const sameHeaders = headers.join("|") === lastHeaders;
  lastHeaders = headers.join("|");
  rows = lines.slice(1).map(split);

  $("fileMsg").textContent = "✅ " + name + ": " + rows.length + " rows. Updated " + new Date().toLocaleTimeString() + ".";
  const opts = headers.map((h, i) => `<option value="${i}">${h.replace(/</g, "&lt;")}</option>`).join("");
  ["cT", "cH", "cL", "cM"].forEach(id => $(id).innerHTML = opts);
  $("cP").innerHTML = `<option value="-1">(none)</option>` + opts;

  const find = (re, fallback) => { const i = headers.findIndex(h => re.test(h)); return i >= 0 ? i : fallback; };
  $("cT").value = find(/temp/i, 0);
  $("cH").value = find(/humid/i, 0);
  $("cL").value = find(/light|ldr|lux/i, 0);
  $("cM").value = find(/soil|moist/i, 0);
  $("cP").value = find(/pump/i, -1);
  if (sameHeaders) ids.forEach((id, i) => $(id).value = previous[i]);

  $("map").classList.remove("hide");
  calculate();
}

/* ---------- 2. Work out the score ---------- */
function fit(v, r) {                      // 1 = perfect, 0 = very bad
  if (v >= r.lo && v <= r.hi) return 1;
  return clamp(1 - (v < r.lo ? r.lo - v : v - r.hi) / r.soft, 0, 1);
}
function labelFor(s) {
  if (s >= 80) return ["Great for wildlife", "#2f8f4e"];
  if (s >= 60) return ["Good", "#6aa84f"];
  if (s >= 40) return ["Okay, could be better", "#e9a824"];
  if (s >= 20) return ["Stressful", "#e06c2f"];
  return ["Unsafe for most life", "#c0392b"];
}
const numbers = i => rows.map(r => parseFloat(r[i])).map(x => isNaN(x) ? null : x);

function lightPct(v) {
  if (v === null) return null;
  if ($("pct").checked) return clamp(v, 0, 100);
  const p = clamp(v / (+$("lightMax").value || 1023) * 100, 0, 100);
  return $("lightInv").checked ? 100 - p : p;
}
function soilPct(v) {
  if (v === null) return null;
  if ($("pct").checked) return clamp(v, 0, 100);
  const dry = +$("soilDry").value, wet = +$("soilWet").value;
  if (dry === wet) return null;
  return clamp((dry - v) / (dry - wet) * 100, 0, 100);
}

function calculate() {
  if (!rows.length) return;
  const T = numbers(+$("cT").value), H = numbers(+$("cH").value);
  const L = numbers(+$("cL").value).map(lightPct), M = numbers(+$("cM").value).map(soilPct);
  const pumpCol = +$("cP").value;
  const P = pumpCol >= 0 ? rows.map(r => /^(on|1|true|yes)$/i.test(r[pumpCol])) : null;

  const idx = T.map((_, i) => i).filter(i => [T, H, L, M].every(a => a[i] !== null));
  if (!idx.length) { $("err").textContent = "I could not find numbers in those columns. Check the column choices."; return; }

  const pick = a => idx.map(i => a[i]);
  const vals = { temp: pick(T), humidity: pick(H), light: pick(L), soil: pick(M) };
  const happy = {};
  FACTORS.forEach(f => happy[f.key] = vals[f.key].map(v => fit(v, CONFIG[f.key])));
  const scores = idx.map((_, k) => 100 * FACTORS.reduce((sum, f) => sum + CONFIG[f.key].weight * happy[f.key][k], 0));

  const times = pick(rows.map(r => parseFloat(r[0])));
  const minutes = times.every(t => !isNaN(t)) ? +((Math.max(...times) - Math.min(...times)) / 60000).toFixed(1) : 0;
  series = { score: scores, ...vals, minutes };

  const stat = a => ({ avg: +avg(a).toFixed(1), min: +Math.min(...a).toFixed(1), max: +Math.max(...a).toFixed(1) });
  summary = {
    rows: idx.length, minutes,
    temp: stat(vals.temp), humidity: stat(vals.humidity), light: stat(vals.light), soil: stat(vals.soil),
    pumpOn: P ? Math.round(100 * pick(P).filter(Boolean).length / idx.length) : null,
    unsafe: Math.round(100 * scores.filter(s => s < CONFIG.unsafeBelow).length / scores.length),
    score: Math.round(avg(scores))
  };

  const notes = [];
  const s = summary;
  if (s.soil.avg < CONFIG.soil.lo) notes.push("The soil was too dry.");
  if (s.soil.avg > CONFIG.soil.hi) notes.push("The soil was too wet.");
  if (s.light.avg < CONFIG.light.lo) notes.push("There was too little light.");
  if (s.light.avg > CONFIG.light.hi) notes.push("There was too much light.");
  if (s.temp.avg < CONFIG.temp.lo) notes.push("It was too cold.");
  if (s.temp.avg > CONFIG.temp.hi) notes.push("It was too hot.");
  if (s.humidity.avg < CONFIG.humidity.lo) notes.push("The air was too dry.");
  if (s.humidity.avg > CONFIG.humidity.hi) notes.push("The air was too humid.");
  show(s.score, notes.join(" ") || "All readings were in a happy range.", "", "Made from your CSV with a simple formula (no AI).");
  $("aiBtn").classList.remove("hide");

  // what helps / what hurts
  $("factors").innerHTML = FACTORS.map(f => {
    const pct = Math.round(avg(happy[f.key]) * 100), [, col] = labelFor(pct), c = CONFIG[f.key];
    return `<div><div class="f-top"><span>${f.icon} ${f.name}</span><span>${s[f.key].avg}${f.unit}</span></div>
      <div class="bar"><div style="width:${pct}%;background:${col}"></div></div>
      <div class="mini">${pct}% happy · ideal ${c.lo}–${c.hi}${f.unit}</div></div>`;
  }).join("");

  $("stats").innerHTML = [
    ["Rows used", s.rows],
    ["Time covered", s.minutes + " min"],
    ["Time in unsafe zone", s.unsafe + "%"],
    ["Best / worst reading", Math.round(Math.max(...scores)) + " / " + Math.round(Math.min(...scores))],
    ["Temperature range", s.temp.min + " – " + s.temp.max + " °C"]
  ].map(([a, b]) => `<div class="stat"><span>${a}</span><b>${b}</b></div>`).join("");

  $("results").classList.remove("hide");
  drawChart(); drawExtras(); resetWhatIf();
}
$("go").onclick = calculate;
["pct", "lightInv", "cT", "cH", "cL", "cM", "cP"].forEach(id => $(id).onchange = calculate);
["lightMax", "soilDry", "soilWet"].forEach(id => $(id).oninput = calculate);

const moodFor = s => s >= 80 ? "🦋🌻🐝" : s >= 60 ? "🌼🐛" : s >= 40 ? "🌱" : s >= 20 ? "🥀" : "🏜️";
function show(score, why, tip, source) {
  const [lab, col] = labelFor(score);
  $("mood").textContent = moodFor(score);
  $("score").textContent = score;
  $("fill").style.strokeDashoffset = 364.4 * (1 - score / 100);
  $("fill").style.stroke = col;
  $("label").textContent = lab;
  $("why").textContent = why || "";
  $("tip").textContent = tip ? "💡 " + tip : "";
  $("source").textContent = source || "";
}

/* ---------- 3. Chart ---------- */
const PAD = 38;
function chartRange() {
  if (current === "temp") {
    const v = series.temp, lo = Math.min(...v, CONFIG.temp.lo), hi = Math.max(...v, CONFIG.temp.hi);
    return [Math.floor(lo - 2), Math.ceil(hi + 2)];
  }
  return [0, 100];
}
function drawChart() {
  if (!series) return;
  const c = $("chart"), dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth || 600, h = c.clientHeight || 250;
  c.width = w * dpr; c.height = h * dpr;
  const g = c.getContext("2d"); g.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement);
  const lineCol = css.getPropertyValue("--line").trim() || "#ddd", textCol = css.getPropertyValue("--mute").trim() || "#666";
  const data = series[current], n = data.length, [lo, hi] = chartRange();
  const px = i => PAD + (n > 1 ? i / (n - 1) : 0.5) * (w - PAD - 12);
  const py = v => h - 26 - (v - lo) / (hi - lo) * (h - 26 - 12);

  g.font = "12px system-ui"; g.lineWidth = 1;
  // happy band
  if (current !== "score") {
    const r = CONFIG[current];
    g.fillStyle = "rgba(47,143,78,0.13)";
    g.fillRect(PAD, py(Math.min(r.hi, hi)), w - PAD - 12, py(Math.max(r.lo, lo)) - py(Math.min(r.hi, hi)));
  }
  // grid lines
  for (let k = 0; k <= 4; k++) {
    const v = lo + (hi - lo) * k / 4;
    g.strokeStyle = lineCol; g.fillStyle = textCol;
    g.beginPath(); g.moveTo(PAD, py(v)); g.lineTo(w - 12, py(v)); g.stroke();
    g.fillText(Math.round(v), 6, py(v) + 4);
  }
  g.fillStyle = textCol;
  g.fillText("start", PAD, h - 8);
  g.textAlign = "right"; g.fillText(series.minutes + " min", w - 12, h - 8); g.textAlign = "left";

  g.strokeStyle = "#2f8f4e"; g.lineWidth = 2.5; g.beginPath();
  data.forEach((v, i) => i ? g.lineTo(px(i), py(v)) : g.moveTo(px(i), py(v)));
  g.stroke();
  if (n <= 200) data.forEach((v, i) => {
    const ok = current === "score" ? labelFor(v)[1] : (v >= CONFIG[current].lo && v <= CONFIG[current].hi ? "#2f8f4e" : "#e06c2f");
    g.fillStyle = ok; g.beginPath(); g.arc(px(i), py(v), 3.5, 0, 7); g.fill();
  });
}
$("tabs").onclick = e => {
  const b = e.target.closest("button"); if (!b) return;
  current = b.dataset.s;
  [...$("tabs").children].forEach(x => x.classList.toggle("on", x === b));
  drawChart();
};
$("chart").onmousemove = e => {
  if (!series) return;
  const data = series[current], n = data.length, rect = $("chart").getBoundingClientRect();
  const i = clamp(Math.round((e.clientX - rect.left - PAD) / (rect.width - PAD - 12) * (n - 1)), 0, n - 1);
  $("hover").textContent = `Reading ${i + 1} of ${n} · ${SERIES_NAMES[current]}: ${+data[i].toFixed(1)}`;
};
window.addEventListener("resize", () => series && (drawChart(), drawExtras()));

/* ---------- 4. Llama AI ---------- */
$("aiBtn").onclick = async () => {
  $("err").textContent = "";
  const key = apiKey();
  if (!key) { $("err").textContent = "Open “AI settings” at the bottom and paste your API key first."; return; }
  const s = summary;
  const prompt =
`You are an ecologist helping a school project. A sensor station in a green space logged ${s.rows} readings over ${s.minutes} minutes. Rate how favorable the overall conditions were for local biodiversity (insects, pollinators, soil life, small animals).
Temperature (°C): average ${s.temp.avg}, lowest ${s.temp.min}, highest ${s.temp.max}
Humidity (%): average ${s.humidity.avg}, lowest ${s.humidity.min}, highest ${s.humidity.max}
Light (0-100%): average ${s.light.avg}, lowest ${s.light.min}, highest ${s.light.max}
Soil moisture (0-100%, higher = wetter): average ${s.soil.avg}, lowest ${s.soil.min}, highest ${s.soil.max}
Share of readings in an unsafe zone: ${s.unsafe}%
${s.pumpOn === null ? "" : "Watering pump was on for " + s.pumpOn + "% of readings."}
Reply with ONLY JSON, no extra words, like:
{"score": whole number 0-100, "reason": "one short sentence in simple words", "tip": "one short, simple action to improve it", "actions": ["3 short, simple things a student can do"], "animals": ["3 local animals or insects that would like these conditions"]}`;

  $("aiBtn").disabled = true; $("aiBtn").textContent = "Thinking…";
  try {
    const res = await fetch($("url").value.trim(), {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + key },
      body: JSON.stringify({ model: $("model").value.trim(), temperature: 0.2, max_tokens: 2000,
                             messages: [{ role: "user", content: prompt }] })
    });
    if (!res.ok) throw new Error("API error " + res.status + ": " + (await res.text()).slice(0, 150));
    const data = await res.json();
    const text = data.choices[0].message.content || "";
    if (!text.includes("{")) throw new Error("the AI sent back no answer. Try again, or try another model");
    const j = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    const esc = t => String(t).replace(/</g, "&lt;");
    $("actions").innerHTML = (j.actions || []).map(a => `<li>${esc(a)}</li>`).join("");
    $("animals").innerHTML = (j.animals || []).map(a => `<span>🐾 ${esc(a)}</span>`).join("");
    $("aiCard").classList.toggle("hide", !(j.actions || j.animals));
    show(clamp(Math.round(+j.score), 0, 100), j.reason, j.tip, "Scored by AI (" + $("model").value.trim() + ") from your CSV summary.");
  } catch (e) {
    $("err").textContent = "Could not get an AI score (" + e.message + "). Showing the formula score instead.";
    show(summary.score, "", "", "Made from your CSV with a simple formula (no AI).");
  } finally {
    $("aiBtn").disabled = false; $("aiBtn").textContent = "🤖 Ask AI";
  }
};

/* ---------- 5. Find DATA.CSV by itself ---------- */
/* Way 1: if the page runs from a local server, it reads DATA.CSV from its own folder.
   Way 2 (no server needed): pick DATA.CSV once. The page remembers it, and next time
   "Find it again" reads the newest version of that same file. */
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("bioglow", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("h");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function saveHandle(h) {
  const d = await idb();
  return new Promise((res, rej) => {
    const t = d.transaction("h", "readwrite");
    t.objectStore("h").put(h, "csv");
    t.oncomplete = res; t.onerror = () => rej(t.error);
  });
}
async function getHandle() {
  const d = await idb();
  return new Promise((res, rej) => {
    const q = d.transaction("h").objectStore("h").get("csv");
    q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
  });
}
async function readHandle(h, ask) {
  let p = await h.queryPermission({ mode: "read" });
  if (p !== "granted" && ask) p = await h.requestPermission({ mode: "read" });
  if (p !== "granted") return false;
  const f = await h.getFile();
  parseCsv(await f.text(), f.name);
  return true;
}
async function autoLoad(userClicked) {
  if (location.protocol !== "file:") {
    for (const name of ["DATA.CSV", "data.csv", "DATA.csv", "Data.csv"]) {
      try {
        const res = await fetch(name + "?t=" + Date.now(), { cache: "no-store" });
        if (res.ok) { parseCsv(await res.text(), name); return; }
      } catch (e) { /* try next name */ }
    }
  }
  try {
    const h = await getHandle();
    if (h && await readHandle(h, userClicked)) return;
  } catch (e) { /* no saved file */ }
  if (!rows.length) $("fileMsg").textContent = "I could not find DATA.CSV by itself. Click “📂 Pick DATA.CSV” once and choose your file.";
}
$("pickBtn").onclick = async () => {
  if (!window.showOpenFilePicker) { $("fileMsg").textContent = "Your browser can't do this. Use Chrome or Edge, or drop the file in the box."; return; }
  try {
    const [h] = await window.showOpenFilePicker({ types: [{ description: "CSV file", accept: { "text/csv": [".csv", ".CSV"] } }] });
    try { await saveHandle(h); } catch (e) { /* page still works without saving */ }
    await readHandle(h, true);
  } catch (e) { /* you closed the window */ }
};
$("reloadBtn").onclick = () => autoLoad(true);
$("auto").onchange = () => {
  clearInterval(timer);
  if ($("auto").checked) timer = setInterval(() => autoLoad(false), 10000);
};
autoLoad(false);

/* ---------- 6. More graphs ---------- */
const ZONES = [["Unsafe", "#c0392b"], ["Stressful", "#e06c2f"], ["Okay", "#e9a824"], ["Good", "#6aa84f"], ["Great", "#2f8f4e"]];
const LINES = [["Temperature", "temp", "#e06c2f", v => v / 50 * 100], ["Humidity", "humidity", "#3b82c4", v => v],
               ["Light", "light", "#e9a824", v => v], ["Soil", "soil", "#8b5a2b", v => v]];
function setup(id) {
  const c = $(id), d = window.devicePixelRatio || 1, w = c.clientWidth || 300, h = c.clientHeight || 200;
  c.width = w * d; c.height = h * d;
  const g = c.getContext("2d"); g.scale(d, d); return [g, w, h];
}
function drawExtras() {
  if (!series) return;
  // donut: time in each zone
  const counts = [0, 0, 0, 0, 0];
  series.score.forEach(s => counts[Math.min(4, Math.floor(s / 20))]++);
  let [g, w, h] = setup("donut");
  const n = series.score.length, cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 - 8;
  let a = -Math.PI / 2;
  counts.forEach((k, i) => {
    if (!k) return;
    const b = a + k / n * Math.PI * 2;
    g.beginPath(); g.arc(cx, cy, R, a, b); g.arc(cx, cy, R * 0.6, b, a, true); g.closePath();
    g.fillStyle = ZONES[i][1]; g.fill(); a = b;
  });
  g.fillStyle = getComputedStyle(document.body).color; g.font = "bold 22px system-ui"; g.textAlign = "center";
  g.fillText(summary.score, cx, cy + 8);
  $("zones").innerHTML = ZONES.map((z, i) => counts[i] ? `<span><i style="background:${z[1]}"></i>${z[0]} ${Math.round(100 * counts[i] / n)}%</span>` : "").join("");

  // all readings together (each scaled to 0-100)
  [g, w, h] = setup("multi");
  const lineCol = getComputedStyle(document.documentElement).getPropertyValue("--line").trim() || "#ddd";
  const py = v => h - 8 - clamp(v, 0, 100) / 100 * (h - 16), px = i => 8 + (n > 1 ? i / (n - 1) : .5) * (w - 16);
  g.strokeStyle = lineCol; [0, 50, 100].forEach(v => { g.beginPath(); g.moveTo(8, py(v)); g.lineTo(w - 8, py(v)); g.stroke(); });
  LINES.forEach(([, key, col, f]) => {
    g.strokeStyle = col; g.lineWidth = 2; g.beginPath();
    series[key].forEach((v, i) => i ? g.lineTo(px(i), py(f(v))) : g.moveTo(px(i), py(f(v)))); g.stroke();
  });
  $("mlegend").innerHTML = LINES.map(l => `<span><i style="background:${l[2]}"></i>${l[0]}</span>`).join("") + "<span>(temperature scaled 0–50 °C)</span>";
}

/* ---------- 7. What if? ---------- */
const WI = [["wT", "vT", "temp", "T"], ["wH", "vH", "humidity", "H"], ["wL", "vL", "light", "L"], ["wM", "vM", "soil", "M"]];
function whatIf() {
  let total = 0;
  WI.forEach(([sl, lab, key]) => { const v = +$(sl).value; $(lab).textContent = v; total += CONFIG[key].weight * fit(v, CONFIG[key]); });
  const s = Math.round(total * 100), [lab, col] = labelFor(s);
  $("wScore").textContent = s; $("wScore").style.color = col;
  $("wLabel").textContent = lab; $("wMood").textContent = moodFor(s);
}
function resetWhatIf() {
  WI.forEach(([sl, , key]) => $(sl).value = summary[key].avg);
  whatIf();
}
WI.forEach(([sl]) => $(sl).oninput = whatIf);
$("wReset").onclick = resetWhatIf;

/* ---------- 8. Chatbot ---------- */
const chatHistory = [];
function bubble(role, text) {
  const d = document.createElement("div");
  d.className = "msg " + role; d.textContent = text;
  $("chatLog").appendChild(d); $("chatLog").scrollTop = $("chatLog").scrollHeight;
  return d;
}
async function sendChat(text) {
  text = text.trim(); if (!text) return;
  const key = apiKey();
  bubble("user", text); $("chatIn").value = "";
  if (!key) { bubble("bot", "I need your API key first. Open “⚙️ AI settings” at the bottom of the page and paste it there."); return; }
  chatHistory.push({ role: "user", content: text });
  const wait = bubble("bot wait", "Thinking…");
  const system = "You are Bio Bot, a friendly helper for a school student's biodiversity project (a sensor station in a green space). Use simple, easy words. Keep answers under 120 words. " +
    (summary ? "The student's sensor data and score: " + JSON.stringify(summary) + ". Ideal ranges: temperature 15-28 C, humidity 40-70%, light 40-80%, soil moisture 30-60%." : "The student has not loaded any data yet.");
  $("chatSend").disabled = true;
  try {
    const res = await fetch($("url").value.trim(), {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + key },
      body: JSON.stringify({ model: $("model").value.trim(), temperature: 0.6, max_tokens: 2000,
                             messages: [{ role: "system", content: system }, ...chatHistory.slice(-12)] })
    });
    if (!res.ok) throw new Error("API error " + res.status + ": " + (await res.text()).slice(0, 150));
    const data = await res.json();
    const reply = (data.choices[0].message.content || "").trim() || "I had no answer. Please try again.";
    chatHistory.push({ role: "assistant", content: reply });
    wait.className = "msg bot"; wait.textContent = reply;
  } catch (e) {
    chatHistory.pop();
    wait.className = "msg bot"; wait.textContent = "Sorry, that did not work (" + e.message + ")";
  } finally {
    $("chatSend").disabled = false; $("chatLog").scrollTop = $("chatLog").scrollHeight;
  }
}
$("chatSend").onclick = () => sendChat($("chatIn").value);
$("chatIn").onkeydown = e => { if (e.key === "Enter") sendChat($("chatIn").value); };
$("chatChips").onclick = e => { const b = e.target.closest("button"); if (b) sendChat(b.dataset.q); };

/* When the page runs from the local server, refresh the data by itself every 10 seconds */
if (location.protocol !== "file:") { $("auto").checked = true; $("auto").onchange(); }
