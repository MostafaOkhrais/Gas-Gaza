// بوت تيليجرام: يستقبل منشورات القناة المحوَّلة، يفهمها عبر Claude، يعرض ملخصاً للتأكيد، ويتعلّم من التصحيحات.
// الأسرار المطلوبة: TELEGRAM_BOT_TOKEN, WEBHOOK_SECRET, ANTHROPIC_API_KEY, ALLOWED_CHAT_IDS (مفصولة بفواصل)
// اختيارية: ANTHROPIC_MODEL (الافتراضي claude-sonnet-5-5), AUTO_CONFIRM_AT (الافتراضي 0.95), AUTO_CONFIRM_MIN_EXAMPLES (20)
import { createClient } from "jsr:@supabase/supabase-js@2";

const env = (k: string, d = "") => Deno.env.get(k) ?? d;
const TOKEN = env("TELEGRAM_BOT_TOKEN");
const ALLOWED = env("ALLOWED_CHAT_IDS").split(",").map((s) => s.trim()).filter(Boolean);
const MODEL = env("ANTHROPIC_MODEL", "claude-sonnet-5-5");
const AUTO_AT = parseFloat(env("AUTO_CONFIRM_AT", "0.95"));
const AUTO_MIN = parseInt(env("AUTO_CONFIRM_MIN_EXAMPLES", "20"));
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));

const tg = (method: string, body: unknown) =>
  fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }).then((r) => r.json());

// ---------- الفهم عبر Claude ----------
type Parsed = {
  kind: "sheet_start" | "daily_update" | "other";
  trucks: number | null; benef: number | null;
  sheet_name: string | null; sheet_total: number | null;
  date: string | null; confidence: number; note: string | null;
};

const TOOL = {
  name: "record_post",
  description: "سجّل ما فهمته من منشور هيئة الغاز.",
  input_schema: {
    type: "object",
    properties: {
      kind: { type: "string", enum: ["sheet_start", "daily_update", "other"],
        description: "sheet_start: إعلان كشف جديد وعدد أسمائه. daily_update: دخول شاحنات/تعبئة اليوم. other: غير ذلك." },
      trucks: { type: ["integer", "null"], description: "عدد الشاحنات/السيارات الداخلة في هذا المنشور فقط" },
      benef: { type: ["integer", "null"], description: "عدد المستفيدين/الأسماء الذين تُعبَّأ لهم الكمية في هذا المنشور فقط (ليس المتبقي ولا الإجمالي)" },
      sheet_name: { type: ["string", "null"] },
      sheet_total: { type: ["integer", "null"], description: "إجمالي أسماء الكشف إن كان المنشور إعلان كشف" },
      date: { type: ["string", "null"], description: "YYYY-MM-DD إن ذُكر صراحة في النص، وإلا null" },
      confidence: { type: "number", description: "0 إلى 1: مدى ثقتك بأن الأرقام مفهومة بدقة" },
      note: { type: ["string", "null"], description: "أي غموض أو أرقام لم تُستخدم (مثل المتبقي)" },
    },
    required: ["kind", "trucks", "benef", "sheet_name", "sheet_total", "date", "confidence", "note"],
  },
};

const SYSTEM = `أنت محلّل منشورات قناة هيئة الغاز في قطاع غزة. كل منشور إما إعلان كشف جديد (اسمه وعدد المستفيدين فيه)، أو متابعة يومية (عدد الشاحنات الداخلة وعدد المستفيدين الذين تمت تعبئتهم، وقد يذكر المتبقي)، أو غير ذلك.
القواعد: الأرقام قد تكون بالأرقام العربية الهندية وبفواصل. استخرج فقط ما يخص هذا المنشور (لا تضع المتبقي أو الإجمالي التراكمي في benef). إن لم تكن متأكداً من رقم فاجعله null وخفّض الثقة. لا تخمّن.`;

async function understand(text: string, hintDate: string): Promise<Parsed> {
  const { data: ex } = await db.from("gas_examples").select("text,expected,corrected")
    .order("corrected", { ascending: false }).order("id", { ascending: false }).limit(10);
  const shots = (ex ?? []).map((e) => `منشور:\n${e.text}\nالنتيجة الصحيحة: ${JSON.stringify(e.expected)}`).join("\n\n---\n\n");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env("ANTHROPIC_API_KEY"), "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL, max_tokens: 800,
      system: SYSTEM + (shots ? `\n\nأمثلة سابقة مؤكّدة من المستخدم (التزم بنفس أسلوب الفهم):\n\n${shots}` : ""),
      tools: [TOOL], tool_choice: { type: "tool", name: "record_post" },
      messages: [{ role: "user", content: `تاريخ نشر المنشور: ${hintDate}\n\n${text}` }],
    }),
  });
  if (!r.ok) throw new Error(`Claude ${r.status}: ${await r.text()}`);
  const j = await r.json();
  const use = j.content.find((c: { type: string }) => c.type === "tool_use");
  if (!use) throw new Error("no tool_use");
  return use.input as Parsed;
}

async function applyCorrection(text: string, prev: Parsed, instruction: string): Promise<Parsed> {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env("ANTHROPIC_API_KEY"), "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL, max_tokens: 800, system: SYSTEM, tools: [TOOL], tool_choice: { type: "tool", name: "record_post" },
      messages: [{ role: "user", content: `المنشور:\n${text}\n\nفهمك السابق: ${JSON.stringify(prev)}\n\nتصحيح المستخدم: ${instruction}\n\nأعد التسجيل بعد تطبيق التصحيح (الثقة 1).` }],
    }),
  });
  if (!r.ok) throw new Error(`Claude ${r.status}`);
  const j = await r.json();
  return j.content.find((c: { type: string }) => c.type === "tool_use").input as Parsed;
}

// ---------- العرض والتطبيق ----------
const nf = (n: number | null) => (n == null ? "—" : n.toLocaleString("en-US"));
const KIND: Record<string, string> = { sheet_start: "إعلان كشف جديد", daily_update: "متابعة يومية", other: "غير متعلق بالتعبئة" };
function summary(p: Parsed, date: string) {
  const lines = [`📋 ${KIND[p.kind] ?? p.kind} — ${date}`];
  if (p.kind === "sheet_start") lines.push(`الكشف: ${p.sheet_name ?? "—"}`, `عدد الأسماء: ${nf(p.sheet_total)}`);
  if (p.kind === "daily_update") lines.push(`الشاحنات: ${nf(p.trucks)}`, `المعبّأ: ${nf(p.benef)} مستفيد`);
  lines.push(`الثقة: ${Math.round(p.confidence * 100)}%`);
  if (p.note) lines.push(`ملاحظة: ${p.note}`);
  return lines.join("\n");
}
const keyboard = (id: number) => ({ inline_keyboard: [[
  { text: "✅ صحيح", callback_data: `ok:${id}` }, { text: "✏️ تصحيح", callback_data: `fix:${id}` }, { text: "❌ تجاهل", callback_data: `no:${id}` },
]] });

async function commit(postId: number) {
  const { data: post } = await db.from("gas_posts").select("*").eq("id", postId).single();
  if (!post || post.status === "confirmed") return false;
  const p = post.parsed as Parsed, date = p.date ?? post.post_date;
  if (p.kind === "sheet_start" && p.sheet_total) {
    await db.from("gas_sheets").insert({ name: p.sheet_name ?? `كشف ${date}`, total: p.sheet_total, post_id: postId });
  } else if (p.kind === "daily_update" && (p.trucks != null || p.benef != null)) {
    await db.from("gas_entries").insert({ post_id: postId, entry_date: date, trucks: p.trucks, benef: p.benef });
  }
  await db.from("gas_posts").update({ status: "confirmed" }).eq("id", postId);
  await db.from("gas_examples").insert({ text: post.text, expected: p, corrected: p.confidence === 1 });
  return true;
}

const gazaDate = (unix?: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Gaza" }).format(unix ? new Date(unix * 1000) : new Date());

async function onMessage(m: any) {
  const chat = m.chat.id;
  const text: string = m.text ?? m.caption ?? "";
  if (m.text === "/start") return tg("sendMessage", { chat_id: chat, text: "أهلاً 👋 حوّل لي (Forward) منشورات قناة الهيئة وسأفهمها وأضيفها بعد تأكيدك." });

  // تصحيح معلّق؟
  const { data: waiting } = await db.from("gas_posts").select("*").eq("status", "awaiting_fix").eq("review_chat_id", chat).order("id", { ascending: false }).limit(1);
  const fo = m.forward_origin;
  if (waiting?.length && !fo && !m.forward_from_chat && text) {
    const post = waiting[0];
    const fixed = await applyCorrection(post.text, post.parsed, text);
    fixed.confidence = 1;
    await db.from("gas_posts").update({ parsed: fixed, confidence: 1, status: "pending" }).eq("id", post.id);
    return tg("sendMessage", { chat_id: chat, text: summary(fixed, fixed.date ?? post.post_date) + "\n\nأثبّت هذا؟", reply_markup: keyboard(post.id) });
  }

  if (!text) return tg("sendMessage", { chat_id: chat, text: "لم أجد نصاً في الرسالة." });
  const oChat = fo?.chat?.id ?? m.forward_from_chat?.id ?? null;
  const oMsg = fo?.message_id ?? m.forward_from_message_id ?? null;
  const oDate = fo?.date ?? m.forward_date;
  const date = gazaDate(oDate);

  if (oChat && oMsg) {
    const { data: dup } = await db.from("gas_posts").select("id,status").eq("origin_chat_id", oChat).eq("origin_message_id", oMsg).maybeSingle();
    if (dup) return tg("sendMessage", { chat_id: chat, text: `هذا المنشور مسجّل سابقاً (${dup.status}).` });
  }
  const parsed = await understand(text, date);
  const { data: post, error } = await db.from("gas_posts").insert({
    origin_chat_id: oChat, origin_message_id: oMsg, post_date: date, text, parsed, confidence: parsed.confidence,
    review_chat_id: chat,
  }).select().single();
  if (error) throw error;

  const { count } = await db.from("gas_examples").select("id", { count: "exact", head: true });
  if (parsed.confidence >= AUTO_AT && (count ?? 0) >= AUTO_MIN && parsed.kind !== "other") {
    await commit(post.id);
    return tg("sendMessage", { chat_id: chat, text: "✅ أُضيف تلقائياً\n" + summary(parsed, parsed.date ?? date) });
  }
  const sent = await tg("sendMessage", { chat_id: chat, text: summary(parsed, parsed.date ?? date) + "\n\nأثبّت هذا؟", reply_markup: keyboard(post.id) });
  await db.from("gas_posts").update({ review_message_id: sent.result?.message_id }).eq("id", post.id);
}

async function onCallback(q: any) {
  const [act, idStr] = q.data.split(":"), id = +idStr, chat = q.message.chat.id, mid = q.message.message_id;
  await tg("answerCallbackQuery", { callback_query_id: q.id });
  const done = (t: string) => tg("editMessageText", { chat_id: chat, message_id: mid, text: t });
  if (act === "ok") return done((await commit(id)) ? "✅ تم التسجيل" : "سُجّل سابقاً");
  if (act === "no") { await db.from("gas_posts").update({ status: "rejected" }).eq("id", id); return done("❌ تم التجاهل"); }
  if (act === "fix") {
    await db.from("gas_posts").update({ status: "awaiting_fix", review_chat_id: chat }).eq("id", id);
    return done("✏️ اكتب التصحيح بكلماتك، مثال: «الشاحنات 5 والمعبّأ 10000» أو «هذا إعلان كشف جديد اسمه كشف 3 وفيه 25000 اسم».");
  }
}

Deno.serve(async (req) => {
  if (req.headers.get("x-telegram-bot-api-secret-token") !== env("WEBHOOK_SECRET")) return new Response("forbidden", { status: 403 });
  const u = await req.json();
  const chatId = String(u.message?.chat?.id ?? u.callback_query?.message?.chat?.id ?? "");
  if (!ALLOWED.includes(chatId)) return new Response("ok"); // تجاهل أي شخص غير مصرّح له
  try {
    if (u.message) await onMessage(u.message);
    else if (u.callback_query) await onCallback(u.callback_query);
  } catch (e) {
    console.error(e);
    await tg("sendMessage", { chat_id: chatId, text: "⚠️ تعذّر فهم المنشور، حاول لاحقاً." });
  }
  return new Response("ok");
});
