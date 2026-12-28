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
      ({ log } = await api());
      paint();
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
    ({ reviews, deadline, phones, pins, photos, log, pdfs } = result);
    $("deadline").value = deadline;
    $("result").value = result.result;
    fillCalendar(result.calendar);
    applySubjects(result.subjects);
    listSubjects();
    $("marks").value = result.marks;
    $("result").value = result.result;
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

let reviews = {}, deadline = "", phones = {};
const baseFill = fillTeachers;
fillTeachers = () => {
  baseFill();
  [...$("teacherList").children].forEach((row, i) => {
    const name = people[i].name, input = el("input");
    input.type = "tel";
    input.placeholder = "WhatsApp number";
    input.setAttribute("aria-label", "WhatsApp number of " + name);
    input.value = phones[name] || "";
    input.onchange = async () => {
      try { phones[name] = (await api({ action: "phone", name, phone: input.value })).phone; paint(); toast("Number saved"); }
      catch (e) { toast(e.message); }
    };
    row.append(input);
  });
};
const reminder = (name, list) => {
  let number = (phones[name] || "").replace(/\D/g, "");
  if (/^9\d{9}$/.test(number)) number = "977" + number; // Nepal mobile
  const last = deadline ? `\nLast date: ${new Date(deadline).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" })}` : "";
  const text = `Namaste ${name},\nYour question papers for the ${exam} are still pending:\n${list.map(p => `- ${p.cls}: ${p.subject}`).join("\n")}${last}\nShobha Xenial English School`;
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
};
const paintBefore = paint;
paint = () => {
  paintBefore();
  [...$("people").children].forEach(card => {
    const name = card.querySelector("strong").textContent;
    const pending = papers.filter(p => data[p.id]?.teacher === name && statusOf(p) === 0);
    if (!pending.length) return;
    const link = el("a", "wa", "Send WhatsApp reminder");
    link.href = reminder(name, pending);
    link.target = "_blank";
    link.rel = "noopener";
    card.append(link);
  });
  const notes = [];
  papers.forEach(p => {
    if (statusOf(p) !== 3) delete reviews[p.id];
    const r = reviews[p.id];
    if (!p.review) { p.review = el("p", "review"); p.node.append(p.review); }
    p.review.hidden = !r;
    if (!r) return;
    p.review.textContent = r.ok ? "Approved by teacher" : "Needs correction: " + r.note;
    p.review.classList.toggle("bad", !r.ok);
    notes.push(el("li", "", `${p.cls}, ${p.subject} (${r.by}): ${p.review.textContent}`));
  });
  $("inbox").hidden = !notes.length;
  $("inboxList").replaceChildren(...notes);
};
$("deadline").onchange = async () => {
  try { deadline = (await api({ action: "deadline", date: $("deadline").value })).deadline; paint(); toast("Deadline saved"); }
  catch (e) { toast(e.message); }
};
setInterval(() => {
  if ($("app").hidden || document.hidden || document.activeElement.matches("input,select")) return;
  queue = queue.then(async () => { const r = await api(); data = r.papers; ({ reviews, photos, log, pdfs } = r); paint(); }).catch(() => {});
}, 60000);

let pins = {}, photos = {}, log = {};
const fillWithPhone = fillTeachers;
fillTeachers = () => {
  fillWithPhone();
  [...$("teacherList").children].forEach((row, i) => {
    const name = people[i].name, input = el("input");
    input.inputMode = "numeric";
    input.maxLength = 8;
    input.placeholder = "PIN (4 to 8 digits)";
    input.setAttribute("aria-label", "PIN of " + name);
    input.value = pins[name] || "";
    input.onchange = async () => {
      try { pins[name] = (await api({ action: "pin", name, pin: input.value })).pin; toast("PIN saved"); }
      catch (e) { toast(e.message); }
    };
    row.append(input);
  });
};
async function showPhotos(p) {
  toast("Loading photos…");
  const r = await fetch("/api/status?photo=" + p.id, { headers: { "x-admin-password": password }, cache: "no-store" });
  const { images = [] } = await r.json().catch(() => ({}));
  if (!images.length) return toast("Photos could not be loaded.");
  $("toast").hidden = true;
  $("viewerTitle").textContent = `${p.cls}: ${p.subject}`;
  $("viewerPages").replaceChildren(...images.map((src, i) => {
    const link = el("a"), img = el("img");
    link.href = src;
    link.download = `${p.cls}-${p.subject}-page${i + 1}.jpg`;
    img.src = src;
    img.alt = "Page " + (i + 1);
    link.append(img, el("span", "", `Download page ${i + 1}`));
    return link;
  }));
  $("viewer").hidden = false;
}
$("viewerClose").onclick = () => { $("viewer").hidden = true; $("viewerPages").replaceChildren(); };
const photoButton = p => {
  const b = el("button", "", `View photos (${photos[p.id].pages})`);
  b.onclick = () => showPhotos(p);
  return b;
};
// Typing queue: corrections first, then by exam day.
function queueList() {
  const fix = p => statusOf(p) === 3 && reviews[p.id]?.ok === false;
  const list = papers.filter(p => fix(p) || statusOf(p) === 1 || statusOf(p) === 2 || (statusOf(p) === 0 && photos[p.id]))
    .sort((a, b) => fix(b) - fix(a) || a.day - b.day);
  $("queueCount").textContent = list.length ? `${list.length} to do` : "Nothing to type right now.";
  $("queueItems").replaceChildren(...list.map(p => {
    const item = el("li", "card"), next = statusOf(p) === 2 || fix(p) ? 3 : 2;
    const done = el("button", "", next === 2 ? "Start typing" : "Send for checking");
    done.onclick = () => save([[p.id, { s: next }]]);
    item.append(el("strong", "", `${p.cls}: ${p.subject}`), el("small", "", [exam === EXAM && "Exam " + DAYS[p.day], data[p.id]?.teacher, fix(p) ? "Correct: " + reviews[p.id].note : ST[statusOf(p)]].filter(Boolean).join(", ")));
    if (photos[p.id]) item.append(photoButton(p));
    item.append(done);
    return item;
  }));
}
const paintOld = paint;
paint = () => {
  paintOld();
  papers.forEach(p => {
    showHistory(p, log[p.id]);
    const pages = photos[p.id]?.pages || 0;
    if (p.photoPages !== pages) {
      p.photoButton?.remove();
      p.photoButton = pages ? photoButton(p) : null;
      if (pages) p.node.append(p.photoButton);
      p.photoPages = pages;
    }
  });
  queueList();
};
["marks", "result"].forEach(action => $(action).onchange = async () => {
  try { await api({ action, date: $(action).value }); toast("Date saved"); }
  catch (e) { toast(e.message); }
});
function fillCalendar(list) {
  const last = $("result").value;
  $("holidayDate").max = last;
  const first = exam === EXAM ? FIRST : "";
  $("holidayDate").min = first;
  $("holidayList").replaceChildren(...list.filter(d => d.date >= first && (!last || d.date <= last)).map(d => {
    const row = el("li"), remove = el("button", "", "Remove");
    remove.onclick = () => changeHoliday(d.date, "");
    row.append(el("span", "", `${dayName(d.date)}: ${d.name}`), remove);
    return row;
  }));
}
async function changeHoliday(date, title) {
  try { fillCalendar((await api({ action: "holiday", date, title })).calendar); toast("Calendar saved"); if (title) $("holidayForm").reset(); }
  catch (e) { toast(e.message); }
}
$("holidayForm").onsubmit = e => { e.preventDefault(); changeHoliday($("holidayDate").value, $("holidayName").value); };
// Subjects: rename, move to another exam day, add or remove.
const dayPicker = value => {
  const pick = el("select");
  pick.setAttribute("aria-label", "Exam day");
  pick.append(...DAYS.map((d, i) => new Option(d, i)));
  pick.value = value;
  return pick;
};
async function changeSubject(change, message) {
  try {
    applySubjects((await api({ action: "subject", exam, ...change })).subjects);
    fillTeachers();
    paint();
    listSubjects();
    toast(message);
  } catch (e) { toast(e.message); listSubjects(); }
}
function listSubjects() {
  const cls = +$("subjectClass").value;
  $("subjectList").replaceChildren(...papers.filter(p => p.cls === CLASSES[cls]).map(p => {
    const row = el("li"), name = el("input"), day = dayPicker(p.day), remove = el("button", "", "Remove");
    name.value = p.subject;
    name.maxLength = 60;
    name.setAttribute("aria-label", "Subject name");
    name.onchange = day.onchange = () => changeSubject({ id: p.id, title: name.value, day: +day.value }, "Subject saved");
    remove.onclick = () => {
      if (remove.textContent === "Remove") { remove.textContent = "Tap again to remove"; return; }
      changeSubject({ id: p.id, remove: true }, "Subject removed");
    };
    row.append(name, day, remove);
    return row;
  }));
}
$("subjectClass").append(...CLASSES.map((c, i) => new Option(c, i)));
$("subjectClass").onchange = listSubjects;
$("newDay").append(...DAYS.map((d, i) => new Option(d, i)));
$("addSubject").onsubmit = async e => {
  e.preventDefault();
  await changeSubject({ cls: +$("subjectClass").value, title: $("newSubject").value, day: +$("newDay").value }, "Subject added");
  $("newSubject").value = "";
};
// Typed question papers as PDF.
let pdfs = {};
async function sendPdf(p, file) {
  if (!file) return;
  if (file.size > 3e6) return toast("The PDF must be under 3 MB.");
  try {
    const text = await new Promise((done, fail) => {
      const reader = new FileReader();
      reader.onload = () => done(reader.result.split(",")[1]);
      reader.onerror = fail;
      reader.readAsDataURL(file);
    });
    const parts = Math.ceil(text.length / 600000);
    for (let part = 0; part < parts; part++) {
      toast(`Uploading ${part + 1} of ${parts}…`);
      await api({ action: "pdf", id: p.id, exam, part, parts, data: text.slice(part * 600000, (part + 1) * 600000) });
    }
    await signIn();
    toast("PDF uploaded");
  } catch (e) { toast(e.message || "Upload failed."); }
}
const paintPdf = paint;
paint = () => {
  paintPdf();
  papers.forEach(p => {
    if (!p.pdfRow) {
      p.pdfRow = el("div", "pdfrow");
      const label = el("label"), input = el("input"), remove = el("button", "", "Remove PDF");
      p.pdfText = el("span");
      input.type = "file";
      input.accept = "application/pdf";
      input.onchange = () => { sendPdf(p, input.files[0]); input.value = ""; };
      label.append(p.pdfText, input);
      p.pdfRemove = remove;
      remove.onclick = async () => {
        try { await api({ action: "pdf", id: p.id, exam, parts: 0 }); delete pdfs[p.id]; paint(); toast("PDF removed"); }
        catch (e) { toast(e.message); }
      };
      p.pdfRow.append(label, remove);
      p.node.append(p.pdfRow);
    }
    p.pdfRow.hidden = ![2, 3, 4].includes(statusOf(p));
    p.pdfText.textContent = pdfs[p.id] ? "PDF uploaded ✓ Replace:" : "Upload typed PDF:";
    p.pdfRemove.hidden = !pdfs[p.id];
  });
};
// Zoom the photos with Ctrl + scroll (or a trackpad pinch), and drag to move around.
(() => {
  const viewer = $("viewer");
  let zoom = 1, drag = null;
  const apply = () => viewer.querySelectorAll("#viewerPages a").forEach(a => {
    a.style.maxWidth = zoom === 1 ? "" : "none";
    a.style.width = zoom === 1 ? "" : Math.min(720, $("viewerPages").clientWidth) * zoom + "px";
  });
  viewer.addEventListener("wheel", e => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault(); // keeps the whole page from zooming
    const old = zoom;
    zoom = Math.min(5, Math.max(1, zoom * Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) / 400)));
    const x = viewer.scrollLeft + e.clientX, y = viewer.scrollTop + e.clientY;
    apply();
    // keep the spot under the pointer in place
    viewer.scrollLeft = x * zoom / old - e.clientX;
    viewer.scrollTop = y * zoom / old - e.clientY;
  }, { passive: false });
  viewer.addEventListener("mousedown", e => {
    if (e.target.tagName !== "IMG" || e.button !== 0) return;
    e.preventDefault();
    drag = { x: e.clientX + viewer.scrollLeft, y: e.clientY + viewer.scrollTop };
  });
  addEventListener("mousemove", e => {
    if (!drag) return;
    viewer.scrollLeft = drag.x - e.clientX;
    viewer.scrollTop = drag.y - e.clientY;
  });
  addEventListener("mouseup", () => drag = null);
  // Clicking the picture no longer downloads it; the text under it does.
  viewer.addEventListener("click", e => { if (e.target.tagName === "IMG") e.preventDefault(); });
  // Every newly opened paper starts at normal size.
  new MutationObserver(() => { zoom = 1; viewer.scrollTop = viewer.scrollLeft = 0; }).observe($("viewerPages"), { childList: true });
})();
