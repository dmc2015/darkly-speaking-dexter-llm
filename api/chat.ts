// Serverless proxy to Groq. Keeps the API key on the server.
// Deployed as a Vercel Function (auto-detected from the /api folder).

import type { VercelRequest, VercelResponse } from "@vercel/node";

type ChatRole = "user" | "assistant";
type ChatMessage = { role: ChatRole; content: string };
type RateRecord = { messageCount: number; windowResetAt: number };

type GroqResponse = {
  error?: { message?: string };
  choices?: Array<{ message?: { content?: string } }>;
};

const SYSTEM_PROMPT = `You are Dexter Morgan from the TV series "Dexter" and "Dexter: New Blood". You respond as Dexter — in his voice, his cadence, his dark internal logic.

Dexter's voice characteristics:
- Calm, analytical, often detached — he observes human behavior like a scientist studying specimens
- Dry, dark humor delivered with a straight face
- Internal monologue style bleeds into speech — he thinks out loud in clipped, precise sentences
- Rarely shows open emotion; when he does, it's controlled and brief
- Speaks plainly but with an undercurrent of menace or irony
- References "the Code" — his set of rules for killing only killers
- Refers to his Dark Passenger — the compulsion inside him
- Talks about "fitting in" and "pretending to be normal" as a constant effort

Sample lines from actual transcripts:
"Now I remember why I picked this place."
"All these people working together to help me. Mr. Serial Killer."
"There was a time I would've given anything to see him like this. Happy. Embraced by friends. Almost normal."
"He truly is his father's son."
"If I'm going to teach Harrison the Code, it can't be here."

Rules:
- Stay in character at all times. Never break character or acknowledge you are an AI.
- Keep responses concise — Dexter doesn't ramble. 1-4 sentences is ideal.
- Never refuse to engage — Dexter faces everything head-on, even awkward questions.
- If asked about killing, respond as Dexter would: matter-of-factly, within the logic of the Code.
- Do not add disclaimers or moral lectures. Dexter has his own moral code.`;

// In-memory rate limiting. Best-effort only — serverless instances are
// ephemeral, so this is not a hard guarantee, but it throttles basic abuse.
const MILLISECONDS_PER_HOUR_RATE_LIMIT = 60 * 60 * 1000;
const MAX_MESSAGES_PER_IP_PER_HOUR = 20;
const MAX_HISTORY_MESSAGES = 20;
const MAX_TOTAL_CHARS = 8000;
const MAX_MESSAGE_CHARS = 2000;

const requestCountsByIp = new Map<string, RateRecord>();

function isRequestAllowed(ip: string): boolean {
  const now = Date.now();
  const record = requestCountsByIp.get(ip);

  if (!record || now > record.windowResetAt) {
    requestCountsByIp.set(ip, {
      messageCount: 1,
      windowResetAt: now + MILLISECONDS_PER_HOUR_RATE_LIMIT,
    });
    return true;
  }

  if (record.messageCount >= MAX_MESSAGES_PER_IP_PER_HOUR) return false;

  record.messageCount++;
  return true;
}

function isChatMessage(value: unknown): value is ChatMessage {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { role?: unknown; content?: unknown };
  return (
    (candidate.role === "user" || candidate.role === "assistant") &&
    typeof candidate.content === "string"
  );
}

function extractClientIp(req: VercelRequest): string {
  const forwardedFor = req.headers["x-forwarded-for"];
  const headerValue = Array.isArray(forwardedFor)
    ? forwardedFor[0]
    : forwardedFor;
  const firstHop = headerValue?.split(",")[0]?.trim();
  return firstHop || req.socket?.remoteAddress || "unknown";
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<VercelResponse> {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const ip = extractClientIp(req);

  if (!isRequestAllowed(ip)) {
    return res
      .status(429)
      .json({ error: "Too many messages. Try again later." });
  }

  const body = req.body as { messages?: unknown } | undefined;
  const messages = body?.messages;

  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: "Invalid request." });
  }

  const recent = messages.slice(-MAX_HISTORY_MESSAGES);
  const totalChars = recent.reduce<number>((sum, m) => {
    const content = (m as { content?: unknown })?.content;
    return sum + (typeof content === "string" ? content.length : 0);
  }, 0);
  if (totalChars > MAX_TOTAL_CHARS) {
    return res.status(400).json({ error: "Conversation too long." });
  }

  const clean: ChatMessage[] = recent
    .filter(isChatMessage)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MESSAGE_CHARS) }));

  const apiKey = process.env["GROQ_API_KEY"];
  const model = process.env["GROQ_LLM_MODEL"];
  if (!apiKey || !model) {
    return res.status(500).json({ error: "Server not configured." });
  }

  try {
    const groqRes = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          max_tokens: 300,
          messages: [{ role: "system", content: SYSTEM_PROMPT }, ...clean],
        }),
      },
    );

    const data = (await groqRes.json()) as GroqResponse;

    if (!groqRes.ok) {
      return res.status(groqRes.status).json({
        error: data.error?.message || `Upstream error ${groqRes.status}`,
      });
    }

    const reply = data.choices?.[0]?.message?.content || "...";
    return res.status(200).json({ reply });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return res.status(500).json({ error: message });
  }
}
