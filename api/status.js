const crypto = require("crypto");
const CALENDAR = [{"date": "2027-01-10", "name": "School holiday"}, {"date": "2027-01-11", "name": "Prithvi Jayanti"}, {"date": "2027-01-15", "name": "Maghe Sankranti"}, {"date": "2027-01-18", "name": "Classes resume"}, {"date": "2027-01-29", "name": "Result day"}]; // until the admin edits it
const FIRST_EXAM = "3rd Terminal Examination 2083";
const keyFor = exam => exam === FIRST_EXAM ? "sxes:2083:term3" : "sxes:exam:" + exam;
const TERMS = ["1st Terminal", "2nd Terminal", "3rd Terminal", "Final Terminal"];
// Oral and homework entries that are no longer listed.
const REMOVED = ["c0-d3", "c0-d4", "c0-d5", "c0-d6", "c1-d4", "c1-d5", "c1-d6", "c2-d6"];
const PEOPLE = "sxes:people"; // name -> role
const ROLES = ["Principal", "Vice Principal", "Coordinator", "Teacher"];
const bare = n => n.replace(/^(?:(?:mr|mrs|ms|miss|md|mohd|dr|sir|madam|smt|shri|sri|er|prof)(?:\.\s*|\s+))+/i, "");
async function people() {
  const list = (await redis("HGETALL", PEOPLE)) || [], out = [];
  for (let i = 0; i < list.length; i += 2) out.push({ name: list[i], role: list[i + 1] });
  return out.sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || bare(a.name).localeCompare(bare(b.name)));
}
async function redis(...cmd) {
  const r = await fetch(process.env.KV_REST_API_URL, { method: "POST", headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}` }, body: JSON.stringify(cmd) });
  if (!r.ok) throw new Error("Database error");
  return (await r.json()).result;
}
const hash = s => crypto.createHash("sha256").update(String(s)).digest();
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const { ADMIN_PASSWORD, KV_REST_API_URL, KV_REST_API_TOKEN } = process.env;
  if (!ADMIN_PASSWORD || !KV_REST_API_URL || !KV_REST_API_TOKEN) return res.status(500).json({ error: "Setup incomplete" });
  try {
    // Block an address for 15 minutes after 10 wrong passwords.
    const fails = "sxes:fail:" + String(req.headers["x-forwarded-for"] || "").split(",")[0];
    if (Number(await redis("GET", fails)) >= 10) return res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
    if (!crypto.timingSafeEqual(hash(req.headers["x-admin-password"] || ""), hash(ADMIN_PASSWORD))) {
      await redis("INCR", fails);
      await redis("EXPIRE", fails, 900);
      return res.status(401).json({ error: "Wrong password" });
    }
    const exam = (await redis("GET", "sxes:exam")) || FIRST_EXAM;
    const KEY = keyFor(exam);
    if (req.method === "GET" && req.query?.photo) {
      const id = String(req.query.photo);
      if (!/^c[0-8]-(d[0-6]|x\d{1,2})$/.test(id)) return res.status(400).json({ error: "Invalid data" });
      const meta = JSON.parse((await redis("HGET", "sxes:photos:" + exam, id)) || "{}"), images = [];
      for (let n = 0; n < (meta.pages || 0); n++) {
        const image = await redis("GET", `sxes:photo:${exam}:${id}:${n}`);
        if (image) images.push(image);
      }
      return res.status(200).json({ images });
    }
    if (req.method === "GET") {
      const list = (await redis("HGETALL", KEY)) || [];
      const out = {};
      for (let i = 0; i < list.length; i += 2) out[list[i]] = JSON.parse(list[i + 1]);
      // Names saved by an earlier version become teachers.
      const old = [...(await redis("SMEMBERS", "sxes:teachers")), ...Object.values(out).map(r => r.teacher).filter(Boolean)];
      for (const name of new Set(old)) await redis("HSETNX", PEOPLE, name, "Teacher");
      await redis("DEL", "sxes:teachers");
      const pairs = async key => {
        const list = (await redis("HGETALL", key)) || [], o = {};
        for (let i = 0; i < list.length; i += 2) o[list[i]] = list[i + 1];
        return o;
      };
      const reviews = Object.fromEntries(Object.entries(await pairs("sxes:review:" + exam)).map(([k, v]) => [k, JSON.parse(v)]));
      const deadline = (await redis("GET", "sxes:deadline:" + exam)) || "";
      const marks = (await redis("GET", "sxes:marks:" + exam)) || "";
      const result = (await redis("GET", "sxes:result:" + exam)) || (exam === FIRST_EXAM ? "2027-01-29" : "");
      const calendar = JSON.parse((await redis("GET", "sxes:calendar")) || "null") || CALENDAR;
      const subjects = JSON.parse((await redis("GET", "sxes:subjects:" + exam)) || "{}");
      const pdfs = Object.fromEntries(Object.entries(await pairs("sxes:pdfs:" + exam)).map(([k, v]) => [k, JSON.parse(v)]));
      return res.status(200).json({ pdfs, subjects, calendar, marks, result, exam, papers: out, people: await people(), reviews, deadline, phones: await pairs("sxes:phones"), pins: await pairs("sxes:pins"),
        photos: Object.fromEntries(Object.entries(await pairs("sxes:photos:" + exam)).map(([k, v]) => [k, JSON.parse(v)])),
        log: Object.fromEntries(Object.entries(await pairs("sxes:log:" + exam)).map(([k, v]) => [k, JSON.parse(v)])) });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Not allowed" });
    const { action, name, role, id, s, teacher = "" } = req.body || {};
    if (action === "exam") {
      const { term, year } = req.body;
      if (!TERMS.includes(term) || !/^20[7-9]\d$/.test(String(year))) return res.status(400).json({ error: "Choose a term and a valid year." });
      const next = `${term} Examination ${year}`, nextKey = keyFor(next);
      if (!(await redis("HLEN", nextKey))) { // new exam: same teachers, every paper not received
        const list = (await redis("HGETALL", KEY)) || [];
        for (let i = 0; i < list.length; i += 2) {
          const { teacher } = JSON.parse(list[i + 1]);
          if (teacher) await redis("HSET", nextKey, list[i], JSON.stringify({ s: 0, teacher }));
        }
      }
      const changed = await redis("GET", "sxes:subjects:" + exam);
      if (changed) await redis("SET", "sxes:subjects:" + next, changed, "NX");
      await redis("SET", "sxes:exam", next);
      return res.status(200).json({ exam: next });
    }
    if (action === "deadline") {
      const { date } = req.body;
      if (date && !/^20\d\d-\d\d-\d\d$/.test(date)) return res.status(400).json({ error: "Choose a valid date." });
      await redis(...(date ? ["SET", "sxes:deadline:" + exam, date] : ["DEL", "sxes:deadline:" + exam]));
      return res.status(200).json({ deadline: date || "" });
    }
    if (action === "marks" || action === "result") {
      const { date } = req.body;
      if (date && !/^20\d\d-\d\d-\d\d$/.test(date)) return res.status(400).json({ error: "Choose a valid date." });
      await redis(...(date ? ["SET", `sxes:${action}:${exam}`, date] : ["DEL", `sxes:${action}:${exam}`]));
      return res.status(200).json({ date: date || "" });
    }
    if (action === "pdf") { // sent in pieces; parts: 0 removes the file
      const { part, parts, data } = req.body;
      if (req.body.exam !== exam) return res.status(409).json({ error: "The exam was changed. Reload the page." });
      if (!/^c[0-8]-(d[0-6]|x\d{1,2})$/.test(id) || !Number.isInteger(parts) || parts < 0 || parts > 7) return res.status(400).json({ error: "Invalid data" });
      if (!parts) { await redis("HDEL", "sxes:pdfs:" + exam, id); return res.status(200).json({ done: true }); }
      const row = JSON.parse((await redis("HGET", KEY, id)) || "{}");
      if (![2, 3, 4].includes(row.s)) return res.status(409).json({ error: "Upload the PDF after typing." });
      if (!Number.isInteger(part) || part < 0 || part >= parts || typeof data !== "string" || data.length > 600000 || !/^[A-Za-z0-9+/=]+$/.test(data) || (part === 0 && !data.startsWith("JVBERi")))
        return res.status(400).json({ error: "Choose a PDF file." });
      if (part === 0) await redis("HDEL", "sxes:pdfs:" + exam, id);
      await redis("SET", `sxes:pdf:${exam}:${id}:${part}`, data, "EX", 7776000);
      if (part < parts - 1) return res.status(200).json({ done: false });
      const at = new Date().toISOString();
      await redis("HSET", "sxes:pdfs:" + exam, id, JSON.stringify({ parts, at }));
      await redis("HDEL", "sxes:review:" + exam, id);
      if (row.s === 2) { // typed: send it to the teacher for checking
        await redis("HSET", KEY, id, JSON.stringify({ ...row, s: 3 }));
        const events = JSON.parse((await redis("HGET", "sxes:log:" + exam, id)) || "[]");
        await redis("HSET", "sxes:log:" + exam, id, JSON.stringify([...events, { s: 3, at }].slice(-20)));
      }
      return res.status(200).json({ done: true });
    }
    if (action === "subject") {
      const { cls, day, title = "", remove } = req.body, clean = String(title).trim();
      if (req.body.exam !== exam) return res.status(409).json({ error: "The exam was changed. Reload the page." });
      const changes = JSON.parse((await redis("GET", "sxes:subjects:" + exam)) || "{}");
      let target = id;
      if (!target) { // a new subject gets a number that was never used in this class
        if (!Number.isInteger(cls) || cls < 0 || cls > 8) return res.status(400).json({ error: "Choose a class." });
        let n = 0;
        while (`c${cls}-x${n}` in changes) n++;
        target = `c${cls}-x${n}`;
      }
      if (!/^c[0-8]-(d[0-6]|x\d{1,2})$/.test(target)) return res.status(400).json({ error: "Invalid data" });
      if (remove) {
        changes[target] = null;
        await redis("HDEL", KEY, target);
        await redis("HDEL", "sxes:review:" + exam, target);
        await redis("HDEL", "sxes:pdfs:" + exam, target);
      } else {
        if (!clean || clean.length > 60 || ![0, 1, 2, 3, 4, 5, 6].includes(day)) return res.status(400).json({ error: "Enter a subject name and exam day." });
        changes[target] = { name: clean, day };
      }
      await redis("SET", "sxes:subjects:" + exam, JSON.stringify(changes));
      return res.status(200).json({ subjects: changes });
    }
    if (action === "holiday") {
      const { date, title = "" } = req.body, clean = String(title).trim(); // an empty title removes the date
      if (!/^20\d\d-\d\d-\d\d$/.test(date) || clean.length > 60) return res.status(400).json({ error: "Choose a date and a short name." });
      const list = (JSON.parse((await redis("GET", "sxes:calendar")) || "null") || CALENDAR).filter(d => d.date !== date);
      if (clean) list.push({ date, name: clean });
      list.sort((x, y) => x.date.localeCompare(y.date));
      await redis("SET", "sxes:calendar", JSON.stringify(list));
      return res.status(200).json({ calendar: list });
    }
    if (action === "pin") {
      const pin = String(req.body.pin || "");
      if (pin && !/^\d{4,8}$/.test(pin)) return res.status(400).json({ error: "A PIN is 4 to 8 digits." });
      if (!(await redis("HEXISTS", PEOPLE, name))) return res.status(404).json({ error: "Name not found." });
      await redis(...(pin ? ["HSET", "sxes:pins", name, pin] : ["HDEL", "sxes:pins", name]));
      await redis("DEL", "sxes:pinfail:" + name);
      return res.status(200).json({ pin });
    }
    if (action === "phone") { // numbers are never sent to the teacher portal
      const phone = String(req.body.phone || "").replace(/[\s-]/g, "");
      if (phone && !/^\+?\d{10,15}$/.test(phone)) return res.status(400).json({ error: "Enter a valid phone number." });
      if (!(await redis("HEXISTS", PEOPLE, name))) return res.status(404).json({ error: "Name not found." });
      await redis(...(phone ? ["HSET", "sxes:phones", name, phone] : ["HDEL", "sxes:phones", name]));
      return res.status(200).json({ phone });
    }
    if (action) {
      const clean = typeof name === "string" ? name.normalize("NFC").trim().replace(/\s+/g, " ") : "";
      if (!clean || clean.length > 60) return res.status(400).json({ error: "Enter a name up to 60 characters." });
      const list = await people();
      if (action === "add" || action === "role") {
        if (!ROLES.includes(role)) return res.status(400).json({ error: "Choose a role." });
        if (action === "add" && list.some(p => p.name.toLowerCase() === clean.toLowerCase())) return res.status(409).json({ error: "This name is already in the list." });
        if (action === "role" && !list.some(p => p.name === clean)) return res.status(404).json({ error: "Name not found." });
        await redis("HSET", PEOPLE, clean, role);
      } else if (action === "remove") {
        const list2 = (await redis("HGETALL", KEY)) || [];
        if (list2.some((v, i) => i % 2 && !REMOVED.includes(list2[i - 1]) && JSON.parse(v).teacher === clean)) return res.status(409).json({ error: "Give this person's papers to someone else first." });
        await redis("HDEL", PEOPLE, clean);
        await redis("HDEL", "sxes:phones", clean);
        await redis("HDEL", "sxes:pins", clean);
      } else return res.status(400).json({ error: "Unknown action" });
      return res.status(200).json({ people: await people() });
    }
    if (!/^c[0-8]-(d[0-6]|x\d{1,2})$/.test(id) || ![0, 1, 2, 3, 4, 5].includes(s) || typeof teacher !== "string" || teacher.length > 60)
      return res.status(400).json({ error: "Invalid data" });
    if (req.body.exam !== exam) return res.status(409).json({ error: "The exam was changed. Reload the page." });
    const before = JSON.parse((await redis("HGET", KEY, id)) || "{}");
    if (teacher && teacher !== before.teacher && !(await redis("HEXISTS", PEOPLE, teacher))) return res.status(400).json({ error: "Choose a name from the list." });
    const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kathmandu" });
    const row = { s, teacher, date };
    await redis("HSET", KEY, id, JSON.stringify(row));
    if (s !== before.s || teacher !== before.teacher) await redis("HDEL", "sxes:review:" + exam, id);
    if (s !== (before.s || 0)) {
      const events = JSON.parse((await redis("HGET", "sxes:log:" + exam, id)) || "[]");
      await redis("HSET", "sxes:log:" + exam, id, JSON.stringify([...events, { s, at: new Date().toISOString() }].slice(-20)));
    }
    res.status(200).json(row);
  } catch {
    res.status(502).json({ error: "Database error. Try again." });
  }
};
