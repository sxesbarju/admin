const crypto = require("crypto");
const KEY = "sxes:2083:term3";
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
    if (req.method === "GET") {
      const list = (await redis("HGETALL", KEY)) || [];
      const out = {};
      for (let i = 0; i < list.length; i += 2) out[list[i]] = JSON.parse(list[i + 1]);
      return res.status(200).json(out);
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Not allowed" });
    const { id, s, teacher = "" } = req.body || {};
    if (!/^c[0-8]-d[0-6]$/.test(id) || ![0, 1, 2, 3, 4, 5].includes(s) || typeof teacher !== "string" || teacher.length > 60)
      return res.status(400).json({ error: "Invalid data" });
    const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kathmandu" });
    const row = { s, teacher: teacher.trim(), date };
    await redis("HSET", KEY, id, JSON.stringify(row));
    res.status(200).json(row);
  } catch {
    res.status(502).json({ error: "Database error. Try again." });
  }
};
