// Bio Glow AI proxy: the browser posts chat messages here, and this server
// forwards them to Netlify AI Gateway. No API key lives in the page or the repo.
import OpenAI from "openai";

const openai = new OpenAI();
const MODEL = "gpt-4.1-mini";
const ROLES = new Set(["system", "user", "assistant"]);

const fail = (status, error) => Response.json({ error }, { status });

export default async (req) => {
  const { pathname } = new URL(req.url);
  if (pathname !== "/api/chat") return fail(404, "Not found");
  if (req.method !== "POST") return fail(405, "Use POST");

  let body;
  try { body = await req.json(); } catch { return fail(400, "Request body must be JSON"); }

  const messages = (Array.isArray(body?.messages) ? body.messages : [])
    .filter(m => m && ROLES.has(m.role) && typeof m.content === "string" && m.content.trim())
    .slice(-20)
    .map(m => ({ role: m.role, content: m.content.slice(0, 8000) }));
  if (!messages.length) return fail(400, "No messages to send");

  const temperature = Math.min(1, Math.max(0, Number(body.temperature) || 0.5));
  const max_tokens = Math.min(2000, Math.max(50, Number(body.max_tokens) || 800));

  try {
    const completion = await openai.chat.completions.create({ model: MODEL, messages, temperature, max_tokens });
    const content = completion.choices?.[0]?.message?.content ?? "";
    return Response.json({ choices: [{ message: { role: "assistant", content } }] });
  } catch (e) {
    console.error("AI request failed:", e?.status, e?.message);
    if (e?.status === 429) return fail(429, "the AI is busy right now, please wait a minute and try again");
    return fail(502, "the AI service had a problem, please try again");
  }
};

export const config = { path: "/api/*" };
