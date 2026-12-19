type ChatRole = "user" | "assistant";
type HistoryMessage = { role: ChatRole; content: string };
type ChatApiResponse = { reply?: string; error?: string };

const messagesEl = document.getElementById("messages") as HTMLDivElement;
const userInput = document.getElementById("user-input") as HTMLTextAreaElement;
const sendBtn = document.getElementById("send-btn") as HTMLButtonElement;
const intro = document.getElementById("intro");

const conversationHistory: HistoryMessage[] = [];

userInput.addEventListener("input", () => {
  userInput.style.height = "auto";
  userInput.style.height = Math.min(userInput.scrollHeight, 140) + "px";
});

userInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    void send();
  }
});

sendBtn.addEventListener("click", () => {
  void send();
});

function addMsg(
  role: "user" | "dexter",
  text: string,
  typing = false,
): HTMLDivElement {
  intro?.remove();

  const div = document.createElement("div");
  div.className = `msg ${role}${typing ? " typing" : ""}`;

  const label = document.createElement("div");
  label.className = "msg-label";
  label.textContent = role === "user" ? "You" : "Dexter Morgan";

  const body = document.createElement("div");
  body.className = "msg-body";

  if (typing) {
    body.innerHTML =
      '<div class="dot"></div><div class="dot"></div><div class="dot"></div>';
  } else {
    body.textContent = text;
  }

  div.appendChild(label);
  div.appendChild(body);
  messagesEl.appendChild(div);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return div;
}

function showError(message: string): void {
  const errDiv = document.createElement("div");
  errDiv.className = "error-msg";
  errDiv.textContent = "⚠ " + message;
  messagesEl.appendChild(errDiv);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

async function send(): Promise<void> {
  const text = userInput.value.trim();
  if (!text) return;

  userInput.value = "";
  userInput.style.height = "auto";
  sendBtn.disabled = true;
  userInput.disabled = true;

  addMsg("user", text);
  conversationHistory.push({ role: "user", content: text });

  const typingEl = addMsg("dexter", "", true);

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: conversationHistory }),
    });

    const data = (await res.json()) as ChatApiResponse;

    if (!res.ok) {
      typingEl.remove();
      showError(data.error || `API error ${res.status}`);
      return;
    }

    const reply = data.reply || "...";
    typingEl.remove();
    addMsg("dexter", reply);
    conversationHistory.push({ role: "assistant", content: reply });
  } catch (err) {
    typingEl.remove();
    const message = err instanceof Error ? err.message : "Network error";
    showError(message);
  } finally {
    sendBtn.disabled = false;
    userInput.disabled = false;
    userInput.focus();
  }
}
