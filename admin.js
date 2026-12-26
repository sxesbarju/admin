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
        data[id] = await api({ id, exam, ...old, ...patch });
        before.push([id, old]);
        paint();
        const node = papers.find(p => p.id === id).node;
        node.classList.add("saved");
        setTimeout(() => node.classList.remove("saved"), 900);
      }
      last = before;
      toast(changes.length > 1 ? `Saved ${changes.length} papers` : "Saved", undoable);
    } catch (e) {
      last = before;
      toast(`Saved ${before.length} of ${changes.length}. ${e.message}`, before.length > 0);
    }
  });
}
const ROLES = ["Principal", "Vice Principal", "Coordinator", "Teacher"];
let people = [], teachers = [], exam = EXAM;
build(p => {
  const box = el("div", "btns"), pick = el("select", "pick");
  const buttons = ST.map((label, n) => {
    const b = el("button", "s" + n, label);
    b.onclick = () => save([[p.id, { s: n }]]);
    box.append(b);
    return b;
  });
  pick.setAttribute("aria-label", `Teacher for ${p.cls} ${p.subject}`);
  pick.onchange = () => save([[p.id, { teacher: pick.value }]]);
  p.node.append(box, pick);
  p.pick = pick;
  p.sync = (d, n) => {
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", i === n));
    pick.value = d.teacher || "";
  };
});
function fillTeachers() {
  papers.forEach(p => p.pick.replaceChildren(new Option("Choose teacher", ""), ...teachers.map(t => new Option(t, t))));
  $("bulkTo").replaceChildren(...ST.map((x, i) => new Option("Mark as: " + x, "s" + i)), ...teachers.map(t => new Option("Assign to: " + t, "t" + t)));
  $("teacherList").replaceChildren(...people.map(person => {
    const row = el("li"), role = el("select"), remove = el("button", "", "Remove");
    role.append(...ROLES.map(r => new Option(r, r)));
    role.value = person.role;
    role.setAttribute("aria-label", "Role of " + person.name);
    role.onchange = () => changePerson("role", person.name, role.value);
    remove.onclick = () => changePerson("remove", person.name);
    row.append(el("span", "", person.name), role, remove);
    return row;
  }));
}
async function changePerson(action, name, role) {
  try {
    people = (await api({ action, name, role })).people;
    teachers = people.map(p => p.name);
    fillTeachers();
    paint();
    if (action === "add") $("newName").value = "";
    toast("Saved");
  } catch (e) { toast(e.message); fillTeachers(); paint(); }
}
$("addTeacher").onsubmit = e => { e.preventDefault(); changePerson("add", $("newName").value, $("newRole").value); };
function tab(name) {
  $("app").dataset.tab = name;
  document.querySelectorAll("[data-go]").forEach(b => b.setAttribute("aria-pressed", b.dataset.go === name));
}
document.querySelectorAll("[data-go]").forEach(b => b.onclick = () => tab(b.dataset.go));
const resetBulk = () => { armed = false; $("bulkGo").textContent = "Apply to shown papers"; };
resetBulk();
["click", "input", "change"].forEach(type => document.addEventListener(type, e => { if (e.target !== $("bulkGo")) resetBulk(); }));
$("bulkGo").onclick = () => {
  const list = shown(), value = $("bulkTo").value;
  if (!list.length) return;
  if (!armed) { armed = true; $("bulkGo").textContent = `Tap again to change ${list.length}`; return; }
  resetBulk();
  const patch = value[0] === "s" ? { s: +value.slice(1) } : { teacher: value.slice(1) };
  save(list.map(p => [p.id, patch]));
};
$("undo").onclick = () => { $("toast").hidden = true; save(last, false); };
$("out").onclick = () => { sessionStorage.removeItem("pw"); location.reload(); };
async function signIn() {
  try {
    const result = await api();
    people = result.people;
    exam = result.exam;
    applyExam(exam);
    const [, term, year] = exam.match(/^(.*) Examination (\d+)$/);
    $("term").value = term;
    $("year").value = year;
    teachers = people.map(p => p.name);
    data = result.papers;
    sessionStorage.setItem("pw", password);
    $("login").hidden = true;
    $("app").hidden = false;
    $("msg").textContent = "";
    fillTeachers();
    paint();
    if (!$("app").dataset.tab) tab("papers");
    $("time").textContent = "Checked at " + new Date().toLocaleTimeString();
  } catch (e) {
    $("msg").textContent = e.message;
    $("login").classList.remove("shake");
    void $("login").offsetWidth;
    $("login").classList.add("shake");
  }
}
$("login").onsubmit = e => { e.preventDefault(); password = $("pw").value; signIn(); };
if (password) signIn();
let examArmed = false;
$("examForm").oninput = () => { examArmed = false; $("examGo").textContent = "Change exam"; };
$("examForm").onsubmit = async e => {
  e.preventDefault();
  if (!examArmed) { examArmed = true; $("examGo").textContent = "Tap again to show this exam to everyone"; return; }
  try {
    await api({ action: "exam", term: $("term").value, year: $("year").value });
    last = [];
    await signIn();
    toast("Exam changed");
  } catch (err) { toast(err.message); }
  $("examForm").oninput();
};
