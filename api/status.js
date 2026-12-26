const crypto = require("crypto");
const FIRST_EXAM = "3rd Terminal Examination 2083";
const keyFor = exam => exam === FIRST_EXAM ? "sxes:2083:term3" : "sxes:exam:" + exam;
const TERMS = ["1st Terminal", "2nd Terminal", "3rd Terminal", "Final Terminal"];
// Oral and homework entries that are no longer listed.
const REMOVED = ["c0-d3", "c0-d4", "c0-d5", "c0-d6", "c1-d4", "c1-d5", "c1-d6", "c2-d6"];
const PEOPLE = "sxes:people"; // name -> role
const ROLES = ["Principal", "Vice Principal", "Coordinator", "Teacher"];
async function people() {
  const list = (await redis("HGETALL", PEOPLE)) || [], out = [];
  for (let i = 0; i < list.length; i += 2) out.push({ name: list[i], role: list[i + 1] });
  return out.sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || a.name.localeCompare(b.name));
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
    if (req.method === "GET") {
      const list = (await redis("HGETALL", KEY)) || [];
      const out = {};
      for (let i = 0; i < list.length; i += 2) out[list[i]] = JSON.parse(list[i + 1]);
      // Names saved by an earlier version become teachers.
      const old = [...(await redis("SMEMBERS", "sxes:teachers")), ...Object.values(out).map(r => r.teacher).filter(Boolean)];
      for (const name of new Set(old)) await redis("HSETNX", PEOPLE, name, "Teacher");
      await redis("DEL", "sxes:teachers");
      return res.status(200).json({ exam, papers: out, people: await people() });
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
      await redis("SET", "sxes:exam", next);
      return res.status(200).json({ exam: next });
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
      } else return res.status(400).json({ error: "Unknown action" });
      return res.status(200).json({ people: await people() });
    }
    if (!/^c[0-8]-d[0-6]$/.test(id) || ![0, 1, 2, 3, 4, 5].includes(s) || typeof teacher !== "string" || teacher.length > 60)
      return res.status(400).json({ error: "Invalid data" });
    if (req.body.exam !== exam) return res.status(409).json({ error: "The exam was changed. Reload the page." });
    const before = JSON.parse((await redis("HGET", KEY, id)) || "{}");
    if (teacher && teacher !== before.teacher && !(await redis("HEXISTS", PEOPLE, teacher))) return res.status(400).json({ error: "Choose a name from the list." });
    const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kathmandu" });
    const row = { s, teacher, date };
    await redis("HSET", KEY, id, JSON.stringify(row));
    res.status(200).json(row);
  } catch {
    res.status(502).json({ error: "Database error. Try again." });
  }
};
