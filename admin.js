let password = sessionStorage.getItem("pw") || "";
let queue = Promise.resolve(), last = [], armed = false, timer;
async function api(body) {
  const r = await fetch("/api/status", { method: body ? "POST" : "GET", cache: "no-store",
    headers: { "x-admin-password": password, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(json.error || "Could not connect.");
  return json;
}
function toast(text, canUndo) {
  clearTimeout(timer);
  $("toastText").textContent = text;
  $("undo").hidden = !canUndo;
  $("toast").hidden = false;
  timer = setTimeout(() => $("toast").hidden = true, 6000);
}
// Saves run one at a time, so quick taps cannot overwrite each other.
function save(changes, undoable = true) {
  queue = queue.then(async () => {
    const before = [];
    toast("Saving…");
    try {
      for (const [id, patch] of changes) {
        const old = { s: data[id]?.s || 0, teacher: data[id]?.teacher || "" };
        data[id] = await api({ id, ...old, ...patch });
        before.push([id, old]);
        paint();
      }
      last = before;
      toast(changes.length > 1 ? `Saved ${changes.length} papers` : "Saved", undoable);
    } catch (e) {
      last = before;
      toast(`Saved ${before.length} of ${changes.length}. ${e.message}`, before.length > 0);
    }
  });
}
build(p => {
  const box = el("div", "btns"), name = el("input");
  const buttons = ST.map((label, n) => {
    const b = el("button", "s" + n, label);
    b.onclick = () => save([[p.id, { s: n }]]);
    box.append(b);
    return b;
  });
  name.placeholder = "Teacher’s name";
  name.maxLength = 60;
  name.setAttribute("aria-label", `Teacher for ${p.cls} ${p.subject}`);
  name.onchange = () => save([[p.id, { teacher: name.value }]]);
  p.node.append(box, name);
  p.sync = (d, n) => {
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", i === n));
    if (document.activeElement !== name) name.value = d.teacher || "";
  };
});
$("bulkTo").append(...ST.map((s, i) => new Option("Mark as: " + s, i)));
const resetBulk = () => { armed = false; $("bulkGo").textContent = "Apply to shown papers"; };
resetBulk();
["click", "input", "change"].forEach(type => document.addEventListener(type, e => { if (e.target !== $("bulkGo")) resetBulk(); }));
$("bulkGo").onclick = () => {
  const list = shown();
  if (!list.length) return;
  if (!armed) { armed = true; $("bulkGo").textContent = `Tap again to change ${list.length}`; return; }
  resetBulk();
  save(list.map(p => [p.id, { s: +$("bulkTo").value }]));
};
$("undo").onclick = () => { $("toast").hidden = true; save(last, false); };
async function signIn() {
  try {
    data = await api();
    sessionStorage.setItem("pw", password);
    $("login").hidden = true;
    $("app").hidden = false;
    $("msg").textContent = "";
    paint();
  } catch (e) {
    $("msg").textContent = e.message;
  }
}
$("login").onsubmit = e => { e.preventDefault(); password = $("pw").value; signIn(); };
if (password) signIn();
