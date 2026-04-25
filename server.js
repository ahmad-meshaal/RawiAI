require("dotenv").config();

const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const OpenAI = require("openai");

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "roayti-dev-secret-change-me";
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "data", "db.json");
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, "uploads");

// Allowed origins for CORS — set via env (comma-separated).
// Example: ALLOWED_ORIGINS="https://username.github.io,https://yourdomain.com"
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

// ───────────────────────────────────────────────────────────────────────────
// Tiny JSON file storage
// ───────────────────────────────────────────────────────────────────────────
fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function loadDB() {
  if (!fs.existsSync(DATA_FILE)) {
    return { users: [], novels: [], characters: [], chapters: [], interactions: [], counters: { user: 0, novel: 0, character: 0, chapter: 0 } };
  }
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch {
    return { users: [], novels: [], characters: [], chapters: [], interactions: [], counters: { user: 0, novel: 0, character: 0, chapter: 0 } };
  }
}

let db = loadDB();
let saveTimer = null;
function saveDB() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
  }, 50);
}
function nextId(kind) {
  db.counters[kind] = (db.counters[kind] || 0) + 1;
  return db.counters[kind];
}

// ───────────────────────────────────────────────────────────────────────────
// OpenAI client (uses OPENAI_API_KEY env var)
// ───────────────────────────────────────────────────────────────────────────
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY || "missing-key",
});
const TEXT_MODEL = process.env.OPENAI_TEXT_MODEL || "gpt-4o-mini";
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || "dall-e-3";
const MOD_MODEL = process.env.OPENAI_MOD_MODEL || "omni-moderation-latest";
const TARGET_CHARS = 6000; // user requirement: 6000 chars per generation

// ───────────────────────────────────────────────────────────────────────────
// AI moderation: returns { flagged, reason }
// ───────────────────────────────────────────────────────────────────────────
async function moderateText(text) {
  if (!text || !text.trim()) return { flagged: false };
  try {
    const r = await openai.moderations.create({ model: MOD_MODEL, input: text });
    const result = r.results?.[0];
    if (!result) return { flagged: false };
    const cats = result.categories || {};
    // Block sexual content (including any sexual content) and violence-graphic
    const blocked = cats["sexual"] || cats["sexual/minors"] || cats["sexual_minors"];
    if (blocked) {
      return { flagged: true, reason: "تم حظر المحتوى لاحتوائه على مادة جنسية أو إباحية." };
    }
    return { flagged: false };
  } catch (err) {
    console.error("Moderation error:", err.message);
    // Fail-open is risky for moderation; fail-closed instead.
    return { flagged: true, reason: "تعذر فحص المحتوى. حاول لاحقاً." };
  }
}

// Local quick keyword filter (defence-in-depth, Arabic + English) — runs BEFORE
// the API moderator on user-supplied prompts/descriptions.
const NSFW_KEYWORDS = [
  "porn", "pornographic", "porno", "xxx", "nsfw", "nude", "naked", "sex scene",
  "explicit sex", "hardcore", "blowjob", "blow job",
  "إباحي", "إباحية", "اباحي", "اباحية", "بورنو", "جنس صريح", "عاري", "عارية", "مشهد جنسي",
];
function localNSFWCheck(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  return NSFW_KEYWORDS.some((k) => lower.includes(k.toLowerCase()));
}

// ───────────────────────────────────────────────────────────────────────────
// AI: generate ~6000 chars of chapter content in Arabic
// ───────────────────────────────────────────────────────────────────────────
async function generateChapter({ chapterTitle, outline, previousContent, characters, novelTitle, genre, synopsis }) {
  const charBlock = (characters || [])
    .map((c) => `- ${c.name} (${c.role})${c.description ? ": " + c.description : ""}`)
    .join("\n");

  const system = `أنت كاتب روائي عربي محترف، تكتب باللغة العربية الفصحى الرصينة بأسلوب أدبي راقٍ. ممنوع تماماً أي محتوى جنسي أو إباحي أو فاحش. التزم بالذوق العام والقيم الأخلاقية.`;

  const user = `اكتب فصلاً كاملاً من رواية باللغة العربية الفصحى.

عنوان الرواية: ${novelTitle || "غير محدد"}
${genre ? "النوع الأدبي: " + genre : ""}
${synopsis ? "ملخص الرواية: " + synopsis : ""}

عنوان الفصل: ${chapterTitle}
${outline ? "ملخص الفصل المطلوب: " + outline : ""}
${charBlock ? "الشخصيات الموجودة في الرواية:\n" + charBlock : ""}
${previousContent ? "آخر فقرات الفصل السابق (للسياق):\n" + previousContent.slice(-1500) : ""}

المطلوب:
- اكتب نصاً سردياً كاملاً متكاملاً للفصل، بحوارات ووصف للأماكن والمشاعر والشخصيات.
- اجعل النص قريباً من ${TARGET_CHARS} حرفاً بالعربية (لا يقل عن ${Math.floor(TARGET_CHARS * 0.9)} حرفاً ولا يزيد كثيراً عن ${Math.floor(TARGET_CHARS * 1.1)} حرفاً).
- لا تستخدم عناوين فرعية أو نقاطاً مرقمة، بل نصاً سردياً متدفقاً مقسماً إلى فقرات.
- ممنوع المحتوى الجنسي أو الإباحي أو الفاحش بأي شكل.
- ابدأ مباشرة بنص الفصل دون أي مقدمات أو ملاحظات.`;

  const completion = await openai.chat.completions.create({
    model: TEXT_MODEL,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    temperature: 0.85,
    max_tokens: 6000,
  });
  let content = completion.choices?.[0]?.message?.content?.trim() || "";

  // If too short, do one extension pass to get closer to 6000 chars
  if (content.length < TARGET_CHARS * 0.8) {
    const cont = await openai.chat.completions.create({
      model: TEXT_MODEL,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
        { role: "assistant", content: content },
        { role: "user", content: `أكمل من حيث توقفت بنفس الأسلوب والشخصيات حتى يصل إجمالي الفصل إلى ما يقارب ${TARGET_CHARS} حرفاً. لا تكرر ما كتبته. لا تكتب مقدمة. أعطني فقط الإكمال.` },
      ],
      temperature: 0.85,
      max_tokens: 4000,
    });
    const extra = cont.choices?.[0]?.message?.content?.trim() || "";
    if (extra) content = content + "\n\n" + extra;
  }

  return content;
}

async function generatePlot({ genre, theme }) {
  const prompt = `أنت مساعد كاتب روائي محترف. أنشئ مخططاً لرواية باللغة العربية الفصحى.
النوع: ${genre}
${theme ? "الموضوع: " + theme : ""}

ممنوع أي محتوى جنسي أو إباحي.

أعد الجواب بصيغة JSON فقط بهذا الشكل:
{
  "plot": "ملخص الحبكة الكامل في فقرتين أو ثلاث...",
  "characters": [
    {"name": "...", "role": "...", "description": "..."}
  ],
  "chapters": [
    {"title": "...", "outline": "ملخص الفصل في جملتين", "sequence": 1}
  ]
}
اقترح من 5 إلى 10 فصول، ومن 3 إلى 6 شخصيات.`;

  const r = await openai.chat.completions.create({
    model: TEXT_MODEL,
    messages: [{ role: "user", content: prompt }],
    response_format: { type: "json_object" },
    temperature: 0.9,
  });
  return JSON.parse(r.choices?.[0]?.message?.content || "{}");
}

async function generateImage(description) {
  // The user's description IS the image prompt. We just append a safety hint.
  const prompt = `${description}\n\nClean, high-quality illustration, no text, no typography, no letters in the image. Tasteful, non-explicit.`;
  const r = await openai.images.generate({
    model: IMAGE_MODEL,
    prompt,
    n: 1,
    size: "1024x1024",
    response_format: "b64_json",
  });
  const b64 = r.data?.[0]?.b64_json;
  if (!b64) throw new Error("Image generation returned no data");
  // Save image to uploads dir
  const filename = crypto.randomBytes(16).toString("hex") + ".png";
  const filepath = path.join(UPLOAD_DIR, filename);
  fs.writeFileSync(filepath, Buffer.from(b64, "base64"));
  return { url: "/uploads/" + filename };
}

// ───────────────────────────────────────────────────────────────────────────
// App setup
// ───────────────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json({ limit: "10mb" }));
app.use(cookieParser());
app.use(
  cors({
    origin: (origin, cb) => {
      // Allow same-origin (no Origin header) and explicitly allowed origins
      if (!origin) return cb(null, true);
      if (ALLOWED_ORIGINS.length === 0) return cb(null, true); // open in dev
      if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
      cb(new Error("Origin not allowed by CORS"));
    },
    credentials: true,
  })
);

// File uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").slice(0, 8);
    cb(null, crypto.randomBytes(16).toString("hex") + ext);
  },
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

// ───────────────────────────────────────────────────────────────────────────
// Auth helpers
// ───────────────────────────────────────────────────────────────────────────
function signToken(user) {
  return jwt.sign({ uid: user.id, u: user.username }, JWT_SECRET, { expiresIn: "30d" });
}
function getUser(req) {
  // Try cookie first (for same-origin), then Authorization header (for cross-origin)
  const tok = req.cookies?.token || (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!tok) return null;
  try {
    const p = jwt.verify(tok, JWT_SECRET);
    return db.users.find((u) => u.id === p.uid) || null;
  } catch {
    return null;
  }
}
function requireAuth(req, res, next) {
  const user = getUser(req);
  if (!user) return res.status(401).json({ message: "يجب تسجيل الدخول أولاً" });
  req.user = user;
  next();
}

// ───────────────────────────────────────────────────────────────────────────
// Routes — Auth
// ───────────────────────────────────────────────────────────────────────────
app.post("/api/auth/signup", async (req, res) => {
  try {
    const { username, email, password } = req.body || {};
    if (!username || !email || !password) {
      return res.status(400).json({ message: "جميع الحقول مطلوبة" });
    }
    if (password.length < 6) return res.status(400).json({ message: "كلمة المرور قصيرة جداً (6 أحرف على الأقل)" });
    if (db.users.find((u) => u.username === username)) {
      return res.status(400).json({ message: "اسم المستخدم مستخدم بالفعل" });
    }
    if (db.users.find((u) => u.email === email)) {
      return res.status(400).json({ message: "البريد الإلكتروني مستخدم بالفعل" });
    }
    const passwordHash = await bcrypt.hash(password, 10);
    const user = {
      id: nextId("user"),
      username,
      email,
      passwordHash,
      avatarUrl: null,
      bio: "",
      createdAt: new Date().toISOString(),
    };
    db.users.push(user);
    saveDB();
    const token = signToken(user);
    res.cookie("token", token, { httpOnly: true, sameSite: "lax", maxAge: 30 * 24 * 3600 * 1000 });
    res.status(201).json({ token, user: publicUser(user) });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ message: "بيانات ناقصة" });
    const user = db.users.find((u) => u.username === username || u.email === username);
    if (!user) return res.status(401).json({ message: "بيانات الدخول غير صحيحة" });
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) return res.status(401).json({ message: "بيانات الدخول غير صحيحة" });
    const token = signToken(user);
    res.cookie("token", token, { httpOnly: true, sameSite: "lax", maxAge: 30 * 24 * 3600 * 1000 });
    res.json({ token, user: publicUser(user) });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post("/api/auth/logout", (req, res) => {
  res.clearCookie("token");
  res.status(204).end();
});

app.get("/api/auth/me", (req, res) => {
  const user = getUser(req);
  if (!user) return res.status(401).json({ message: "غير مسجل" });
  res.json(publicUser(user));
});

app.patch("/api/auth/profile", requireAuth, (req, res) => {
  const { bio, avatarUrl, username } = req.body || {};
  const user = req.user;
  if (typeof bio === "string") user.bio = bio.slice(0, 1000);
  if (typeof avatarUrl === "string") user.avatarUrl = avatarUrl;
  if (typeof username === "string" && username && username !== user.username) {
    if (db.users.find((u) => u.username === username && u.id !== user.id)) {
      return res.status(400).json({ message: "اسم المستخدم مستخدم بالفعل" });
    }
    user.username = username;
  }
  saveDB();
  res.json(publicUser(user));
});

function publicUser(u) {
  return { id: u.id, username: u.username, email: u.email, avatarUrl: u.avatarUrl, bio: u.bio };
}
function publicAuthor(u) {
  if (!u) return null;
  return { id: u.id, username: u.username, avatarUrl: u.avatarUrl };
}

// ───────────────────────────────────────────────────────────────────────────
// Routes — Novels (with ownership enforcement)
// ───────────────────────────────────────────────────────────────────────────
app.get("/api/novels", requireAuth, (req, res) => {
  // returns the current user's novels only
  const my = db.novels.filter((n) => n.authorId === req.user.id);
  res.json(my);
});

app.get("/api/novels/published", (req, res) => {
  const list = db.novels
    .filter((n) => n.status === "published")
    .map((n) => ({
      ...n,
      author: publicAuthor(db.users.find((u) => u.id === n.authorId)),
    }))
    .sort((a, b) => (b.likes || 0) - (a.likes || 0));
  res.json(list);
});

app.get("/api/novels/:id", (req, res) => {
  const novel = db.novels.find((n) => n.id === Number(req.params.id));
  if (!novel) return res.status(404).json({ message: "الرواية غير موجودة" });
  res.json({
    ...novel,
    author: publicAuthor(db.users.find((u) => u.id === novel.authorId)),
  });
});

app.post("/api/novels", requireAuth, async (req, res) => {
  const { title, genre, synopsis } = req.body || {};
  if (!title || !genre) return res.status(400).json({ message: "العنوان والنوع مطلوبان" });

  // Quick local NSFW check + AI moderation
  const blob = `${title}\n${genre}\n${synopsis || ""}`;
  if (localNSFWCheck(blob)) return res.status(400).json({ message: "المحتوى المُدخل غير مسموح به." });
  const mod = await moderateText(blob);
  if (mod.flagged) return res.status(400).json({ message: mod.reason });

  const novel = {
    id: nextId("novel"),
    authorId: req.user.id,
    title: String(title).slice(0, 200),
    genre: String(genre).slice(0, 100),
    synopsis: String(synopsis || "").slice(0, 5000),
    coverUrl: null,
    views: 0,
    likes: 0,
    dislikes: 0,
    status: "draft",
    createdAt: new Date().toISOString(),
  };
  db.novels.push(novel);
  saveDB();
  res.status(201).json(novel);
});

app.put("/api/novels/:id", requireAuth, async (req, res) => {
  const novel = db.novels.find((n) => n.id === Number(req.params.id));
  if (!novel) return res.status(404).json({ message: "الرواية غير موجودة" });
  if (novel.authorId !== req.user.id) {
    return res.status(403).json({ message: "لا تملك صلاحية تعديل هذه الرواية" });
  }
  const updatable = ["title", "genre", "synopsis", "coverUrl", "status"];
  const blobParts = [];
  for (const k of updatable) {
    if (req.body[k] !== undefined) {
      novel[k] = req.body[k];
      if (typeof req.body[k] === "string") blobParts.push(req.body[k]);
    }
  }
  const blob = blobParts.join("\n");
  if (blob) {
    if (localNSFWCheck(blob)) return res.status(400).json({ message: "المحتوى غير مسموح به." });
    const mod = await moderateText(blob);
    if (mod.flagged) return res.status(400).json({ message: mod.reason });
  }
  saveDB();
  res.json(novel);
});

app.delete("/api/novels/:id", requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const novel = db.novels.find((n) => n.id === id);
  if (!novel) return res.status(404).json({ message: "الرواية غير موجودة" });
  if (novel.authorId !== req.user.id) {
    return res.status(403).json({ message: "لا تملك صلاحية حذف هذه الرواية" });
  }
  db.novels = db.novels.filter((n) => n.id !== id);
  db.chapters = db.chapters.filter((c) => c.novelId !== id);
  db.characters = db.characters.filter((c) => c.novelId !== id);
  saveDB();
  res.status(204).end();
});

app.post("/api/novels/:id/view", (req, res) => {
  const novel = db.novels.find((n) => n.id === Number(req.params.id));
  if (!novel) return res.status(404).end();
  novel.views = (novel.views || 0) + 1;
  saveDB();
  res.status(204).end();
});

app.post("/api/novels/:id/like", requireAuth, (req, res) => {
  const novel = db.novels.find((n) => n.id === Number(req.params.id));
  if (!novel) return res.status(404).end();
  const inc = req.body?.increment === false ? -1 : 1;
  novel.likes = Math.max(0, (novel.likes || 0) + inc);
  saveDB();
  res.status(204).end();
});

app.post("/api/novels/:id/dislike", requireAuth, (req, res) => {
  const novel = db.novels.find((n) => n.id === Number(req.params.id));
  if (!novel) return res.status(404).end();
  const inc = req.body?.increment === false ? -1 : 1;
  novel.dislikes = Math.max(0, (novel.dislikes || 0) + inc);
  saveDB();
  res.status(204).end();
});

// ───────────────────────────────────────────────────────────────────────────
// Routes — Characters
// ───────────────────────────────────────────────────────────────────────────
function ownsNovel(req, novelId) {
  const novel = db.novels.find((n) => n.id === Number(novelId));
  return novel && novel.authorId === req.user.id ? novel : null;
}

app.get("/api/novels/:novelId/characters", (req, res) => {
  const list = db.characters.filter((c) => c.novelId === Number(req.params.novelId));
  res.json(list);
});

app.post("/api/novels/:novelId/characters", requireAuth, async (req, res) => {
  const novel = ownsNovel(req, req.params.novelId);
  if (!novel) return res.status(403).json({ message: "لا تملك صلاحية إضافة شخصيات لهذه الرواية" });
  const { name, role, description, traits } = req.body || {};
  if (!name || !role) return res.status(400).json({ message: "الاسم والدور مطلوبان" });
  const blob = `${name}\n${role}\n${description || ""}\n${traits || ""}`;
  if (localNSFWCheck(blob)) return res.status(400).json({ message: "المحتوى غير مسموح به." });
  const mod = await moderateText(blob);
  if (mod.flagged) return res.status(400).json({ message: mod.reason });
  const c = {
    id: nextId("character"),
    novelId: novel.id,
    name: String(name).slice(0, 100),
    role: String(role).slice(0, 100),
    description: String(description || "").slice(0, 2000),
    traits: String(traits || "").slice(0, 500),
    createdAt: new Date().toISOString(),
  };
  db.characters.push(c);
  saveDB();
  res.status(201).json(c);
});

app.put("/api/characters/:id", requireAuth, async (req, res) => {
  const c = db.characters.find((x) => x.id === Number(req.params.id));
  if (!c) return res.status(404).json({ message: "الشخصية غير موجودة" });
  const novel = ownsNovel(req, c.novelId);
  if (!novel) return res.status(403).json({ message: "لا تملك صلاحية تعديل هذه الشخصية" });
  for (const k of ["name", "role", "description", "traits"]) {
    if (req.body[k] !== undefined) c[k] = String(req.body[k]).slice(0, 2000);
  }
  saveDB();
  res.json(c);
});

app.delete("/api/characters/:id", requireAuth, (req, res) => {
  const c = db.characters.find((x) => x.id === Number(req.params.id));
  if (!c) return res.status(404).end();
  const novel = ownsNovel(req, c.novelId);
  if (!novel) return res.status(403).json({ message: "لا تملك صلاحية حذف هذه الشخصية" });
  db.characters = db.characters.filter((x) => x.id !== c.id);
  saveDB();
  res.status(204).end();
});

// ───────────────────────────────────────────────────────────────────────────
// Routes — Chapters
// ───────────────────────────────────────────────────────────────────────────
app.get("/api/novels/:novelId/chapters", (req, res) => {
  const list = db.chapters
    .filter((c) => c.novelId === Number(req.params.novelId))
    .sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  res.json(list);
});

app.post("/api/novels/:novelId/chapters", requireAuth, (req, res) => {
  const novel = ownsNovel(req, req.params.novelId);
  if (!novel) return res.status(403).json({ message: "لا تملك صلاحية إضافة فصول لهذه الرواية" });
  const { title, outline, sequenceNumber } = req.body || {};
  if (!title) return res.status(400).json({ message: "العنوان مطلوب" });
  const seq = sequenceNumber || (db.chapters.filter((c) => c.novelId === novel.id).length + 1);
  const c = {
    id: nextId("chapter"),
    novelId: novel.id,
    title: String(title).slice(0, 200),
    sequenceNumber: Number(seq) || 1,
    content: "",
    outline: String(outline || "").slice(0, 2000),
    createdAt: new Date().toISOString(),
  };
  db.chapters.push(c);
  saveDB();
  res.status(201).json(c);
});

app.get("/api/chapters/:id", (req, res) => {
  const c = db.chapters.find((x) => x.id === Number(req.params.id));
  if (!c) return res.status(404).json({ message: "الفصل غير موجود" });
  res.json(c);
});

app.put("/api/chapters/:id", requireAuth, async (req, res) => {
  const c = db.chapters.find((x) => x.id === Number(req.params.id));
  if (!c) return res.status(404).json({ message: "الفصل غير موجود" });
  const novel = ownsNovel(req, c.novelId);
  if (!novel) return res.status(403).json({ message: "لا تملك صلاحية تعديل هذا الفصل" });

  // Moderate any incoming text fields
  const newContent = req.body.content;
  if (typeof newContent === "string" && newContent.trim().length > 0) {
    if (localNSFWCheck(newContent)) {
      return res.status(400).json({ message: "تم رفض المحتوى لاحتوائه على مادة غير مسموح بها." });
    }
    const mod = await moderateText(newContent);
    if (mod.flagged) return res.status(400).json({ message: mod.reason });
  }

  for (const k of ["title", "outline", "content", "sequenceNumber"]) {
    if (req.body[k] !== undefined) c[k] = req.body[k];
  }
  saveDB();
  res.json(c);
});

app.delete("/api/chapters/:id", requireAuth, (req, res) => {
  const c = db.chapters.find((x) => x.id === Number(req.params.id));
  if (!c) return res.status(404).end();
  const novel = ownsNovel(req, c.novelId);
  if (!novel) return res.status(403).json({ message: "لا تملك صلاحية حذف هذا الفصل" });
  db.chapters = db.chapters.filter((x) => x.id !== c.id);
  saveDB();
  res.status(204).end();
});

// ───────────────────────────────────────────────────────────────────────────
// Routes — AI
// ───────────────────────────────────────────────────────────────────────────
app.post("/api/ai/generate-plot", requireAuth, async (req, res) => {
  try {
    const { genre, theme } = req.body || {};
    if (!genre) return res.status(400).json({ message: "النوع الأدبي مطلوب" });
    const blob = `${genre} ${theme || ""}`;
    if (localNSFWCheck(blob)) return res.status(400).json({ message: "الطلب يحتوي على محتوى غير مسموح به." });
    const mod = await moderateText(blob);
    if (mod.flagged) return res.status(400).json({ message: mod.reason });
    const result = await generatePlot({ genre, theme });
    // Moderate the output too
    const out = JSON.stringify(result);
    const omod = await moderateText(out);
    if (omod.flagged) return res.status(400).json({ message: "تم حظر النتيجة بسبب محتوى غير مناسب." });
    res.json(result);
  } catch (err) {
    console.error("generate-plot:", err);
    res.status(500).json({ message: "فشل توليد الحبكة: " + err.message });
  }
});

app.post("/api/ai/generate-chapter", requireAuth, async (req, res) => {
  try {
    const { novelId, chapterId, chapterTitle, outline } = req.body || {};
    let novel = null;
    let chapter = null;
    let prevContent = "";
    if (chapterId) {
      chapter = db.chapters.find((x) => x.id === Number(chapterId));
      if (!chapter) return res.status(404).json({ message: "الفصل غير موجود" });
      novel = ownsNovel(req, chapter.novelId);
      if (!novel) return res.status(403).json({ message: "لا تملك صلاحية الكتابة في هذا الفصل" });
      // Find previous chapter
      const all = db.chapters
        .filter((c) => c.novelId === novel.id)
        .sort((a, b) => a.sequenceNumber - b.sequenceNumber);
      const idx = all.findIndex((c) => c.id === chapter.id);
      if (idx > 0) prevContent = all[idx - 1].content || "";
    } else if (novelId) {
      novel = ownsNovel(req, novelId);
      if (!novel) return res.status(403).json({ message: "لا تملك صلاحية الكتابة في هذه الرواية" });
    } else {
      return res.status(400).json({ message: "novelId أو chapterId مطلوب" });
    }
    const characters = db.characters.filter((c) => c.novelId === novel.id);
    const t = chapter?.title || chapterTitle || "فصل جديد";
    const o = chapter?.outline || outline || "";

    // Moderate the prompt
    const promptBlob = `${t}\n${o}`;
    if (localNSFWCheck(promptBlob)) {
      return res.status(400).json({ message: "الطلب يحتوي على محتوى غير مسموح به." });
    }

    const content = await generateChapter({
      chapterTitle: t,
      outline: o,
      previousContent: prevContent,
      characters,
      novelTitle: novel.title,
      genre: novel.genre,
      synopsis: novel.synopsis,
    });

    // Moderate the output
    const omod = await moderateText(content);
    if (omod.flagged) return res.status(400).json({ message: "تم حظر النص المُولَّد بسبب محتوى غير مناسب." });

    // If chapter exists, save it (only the owner can reach here)
    if (chapter) {
      chapter.content = content;
      saveDB();
    }
    res.json({ content, length: content.length });
  } catch (err) {
    console.error("generate-chapter:", err);
    res.status(500).json({ message: "فشل توليد الفصل: " + err.message });
  }
});

// Image generation — uses the user's description AS the image prompt (same description).
// Optional: chapterId — if provided, the chapter content is summarized and used as the description.
app.post("/api/ai/generate-image", requireAuth, async (req, res) => {
  try {
    let { description, chapterId } = req.body || {};
    if (chapterId && !description) {
      const c = db.chapters.find((x) => x.id === Number(chapterId));
      if (!c) return res.status(404).json({ message: "الفصل غير موجود" });
      const novel = ownsNovel(req, c.novelId);
      if (!novel) return res.status(403).json({ message: "لا تملك صلاحية الوصول لهذا الفصل" });
      // Use the chapter's outline (or first 1500 chars of content) as the description
      description = c.outline || (c.content || "").slice(0, 1500) || c.title;
    }
    if (!description || !description.trim()) {
      return res.status(400).json({ message: "الوصف مطلوب" });
    }
    if (localNSFWCheck(description)) {
      return res.status(400).json({ message: "الوصف يحتوي على محتوى غير مسموح به." });
    }
    const mod = await moderateText(description);
    if (mod.flagged) return res.status(400).json({ message: mod.reason });

    const result = await generateImage(description);
    res.json({ ...result, description });
  } catch (err) {
    console.error("generate-image:", err);
    res.status(500).json({ message: "فشل توليد الصورة: " + err.message });
  }
});

// ───────────────────────────────────────────────────────────────────────────
// Uploads
// ───────────────────────────────────────────────────────────────────────────
app.post("/api/upload", requireAuth, upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ message: "لم يتم رفع أي ملف" });
  res.json({ url: "/uploads/" + req.file.filename });
});

app.use("/uploads", express.static(UPLOAD_DIR, { maxAge: "1d" }));

// ───────────────────────────────────────────────────────────────────────────
// Static frontend (so the same Render service serves both API + site)
// ───────────────────────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"] }));

// ───────────────────────────────────────────────────────────────────────────
// Start
// ───────────────────────────────────────────────────────────────────────────
app.listen(PORT, "0.0.0.0", () => {
  console.log(`Roayti server listening on http://0.0.0.0:${PORT}`);
  if (!process.env.OPENAI_API_KEY) {
    console.warn("⚠ OPENAI_API_KEY is not set — AI features will fail. Set it in your Render environment.");
  }
});
