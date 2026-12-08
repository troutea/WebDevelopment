const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const INTERACTIONS_ENDPOINT =
  "https://generativelanguage.googleapis.com/v1beta/interactions";

/**
 * Strips any leading "models/" prefix so model names match the Interactions API format.
 */
function normalizeModelName(model) {
  const cleaned = (model || DEFAULT_GEMINI_MODEL).trim();
  return cleaned.replace(/^models\//i, "") || DEFAULT_GEMINI_MODEL;
}

/**
 * Normalizes MCP sampling message content (single block or array) into Interactions API content blocks.
 */
function toInteractionContentBlocks(content) {
  const blocks = Array.isArray(content) ? content : [content];
  const converted = [];

  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;

    if (block.type === "text" && typeof block.text === "string") {
      converted.push({ type: "text", text: block.text });
    } else if (
      block.type === "image" &&
      typeof block.data === "string" &&
      typeof block.mimeType === "string"
    ) {
      converted.push({
        type: "image",
        mime_type: block.mimeType,
        data: block.data,
      });
    }
  }

  return converted;
}

/**
 * Converts MCP sampling messages into Interactions API `input`.
 * Single-turn user messages are sent as flat content blocks; multi-turn uses Step objects.
 */
function toInteractionsInput(messages) {
  const normalizedMessages = (messages || [])
    .map((msg) => ({
      role: msg.role === "assistant" ? "assistant" : "user",
      blocks: toInteractionContentBlocks(msg.content),
    }))
    .filter((entry) => entry.blocks.length > 0);

  if (normalizedMessages.length === 0) {
    return [];
  }

  if (
    normalizedMessages.length === 1 &&
    normalizedMessages[0].role === "user"
  ) {
    return normalizedMessages[0].blocks;
  }

  return normalizedMessages.map((entry) => ({
    type: entry.role === "assistant" ? "model_output" : "user_input",
    content: entry.blocks,
  }));
}

/**
 * Extracts generated text from a REST /v1beta/interactions response (`outputs`, `steps`, or `output_text`).
 */
function extractInteractionText(interaction) {
  if (typeof interaction?.output_text === "string" && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }

  const parts = [];

  if (Array.isArray(interaction?.outputs)) {
    for (const block of interaction.outputs) {
      if (block?.type === "text" && typeof block.text === "string") {
        parts.push(block.text);
      }
    }
  }

  if (parts.length === 0 && Array.isArray(interaction?.steps)) {
    for (const step of interaction.steps) {
      if (step?.type !== "model_output") continue;
      const blocks = Array.isArray(step.content) ? step.content : [step.content];
      for (const block of blocks) {
        if (block?.type === "text" && typeof block.text === "string") {
          parts.push(block.text);
        }
      }
    }
  }

  return parts.join("\n").trim();
}

/**
 * Extracts a readable error message from Gemini REST error payloads (array or object).
 */
function extractGeminiErrorMessage(parsed, rawText, status) {
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  if (first?.error?.message) {
    return first.error.message;
  }
  if (typeof first?.message === "string" && first.message.trim()) {
    return first.message.trim();
  }
  if (rawText && rawText.trim()) {
    return rawText.trim().slice(0, 300);
  }
  return `Gemini Interactions API returned status ${status}`;
}

/**
 * Executes an MCP sampling/createMessage request via Google Gemini's v1beta Interactions API.
 */
async function callGeminiSampling({
  apiKey,
  model = DEFAULT_GEMINI_MODEL,
  messages = [],
  systemPrompt,
  maxTokens = 1800,
  responseMimeType = "application/json",
}) {
  const cleanKey = (apiKey || "").trim();
  if (!cleanKey) {
    const err = new Error(
      "Gemini API key is required. Configure it in the AI Scanner settings or set GEMINI_API_KEY in server/.env."
    );
    err.statusCode = 400;
    throw err;
  }

  const cleanModel = normalizeModelName(model);
  const input = toInteractionsInput(messages);

  if (input.length === 0) {
    const err = new Error("MCP sampling request contained no valid message content.");
    err.statusCode = 400;
    throw err;
  }

  const payload = {
    model: cleanModel,
    input,
    store: false,
    generation_config: {
      max_output_tokens: maxTokens,
    },
  };

  if (systemPrompt && systemPrompt.trim()) {
    payload.system_instruction = systemPrompt.trim();
  }

  if (responseMimeType === "application/json") {
    payload.response_format = {
      type: "text",
      mime_type: "application/json",
    };
  }

  const response = await fetch(INTERACTIONS_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": cleanKey,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(60000),
  });

  const rawText = await response.text();
  let interaction = null;
  try {
    interaction = rawText ? JSON.parse(rawText) : null;
  } catch {
    interaction = null;
  }

  if (!response.ok) {
    const message = extractGeminiErrorMessage(
      interaction,
      rawText,
      response.status
    );
    const err = new Error(message);
    err.statusCode =
      response.status >= 400 && response.status < 600 ? response.status : 502;
    throw err;
  }

  if (!interaction || typeof interaction !== "object") {
    const err = new Error("Gemini Interactions API returned invalid JSON.");
    err.statusCode = 502;
    throw err;
  }

  if (interaction.status === "failed" || interaction.errors?.length) {
    const detail =
      interaction.errors
        ?.map((e) => e.message || e.code)
        .filter(Boolean)
        .join("; ") ||
      `Interaction ended with status "${interaction.status}".`;
    const err = new Error(detail);
    err.statusCode = 502;
    throw err;
  }

  const text = extractInteractionText(interaction);
  if (!text) {
    const err = new Error(
      `Gemini Interactions API returned no text output (status: ${
        interaction.status || "unknown"
      }).`
    );
    err.statusCode = 502;
    throw err;
  }

  return {
    text,
    model: normalizeModelName(interaction.model || cleanModel),
    stopReason:
      interaction.status === "incomplete" ? "maxTokens" : "endTurn",
  };
}

module.exports = {
  DEFAULT_GEMINI_MODEL,
  callGeminiSampling,
};
