const express = require("express");
const authenticateToken = require("../middleware/auth");
const {
  getMcpServerCapabilities,
  analyzeFoodPhotoViaMcp,
} = require("../mcp/mcpFoodClient");
const { DEFAULT_GEMINI_MODEL } = require("../mcp/geminiProvider");

const router = express.Router();

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Normalizes a data URL or raw base64 string into { base64, mimeType }.
 */
function parseImagePayload(imageDataUrl, imageBase64, mimeType) {
  const raw = (imageDataUrl || imageBase64 || "").trim();
  const dataUrlMatch = /^data:([^;]+);base64,(.+)$/s.exec(raw);

  const resolvedMime = (
    (dataUrlMatch ? dataUrlMatch[1] : mimeType) || "image/jpeg"
  )
    .trim()
    .toLowerCase();

  const resolvedBase64 = (dataUrlMatch ? dataUrlMatch[2] : raw).replace(
    /\s+/g,
    ""
  );

  return {
    mimeType: resolvedMime === "image/jpg" ? "image/jpeg" : resolvedMime,
    base64: resolvedBase64,
  };
}

// ============================
// GET MCP & LLM STATUS
// ============================
router.get("/status", authenticateToken, async (req, res) => {
  try {
    const mcpInfo = await getMcpServerCapabilities();
    res.json({
      hasServerApiKey: Boolean((process.env.GEMINI_API_KEY || "").trim()),
      defaultModel: (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim(),
      mcp: mcpInfo,
    });
  } catch (error) {
    console.error("MCP status error:", error);
    res.status(500).json({
      message: error.message || "Failed to inspect MCP server status.",
    });
  }
});

// ============================
// ANALYZE FOOD PHOTO VIA MCP
// ============================
router.post("/analyze", authenticateToken, async (req, res) => {
  try {
    const {
      imageDataUrl,
      imageBase64,
      mimeType,
      mealHint,
      notes,
      apiKey,
      model,
    } = req.body || {};

    const parsed = parseImagePayload(imageDataUrl, imageBase64, mimeType);

    if (!parsed.base64) {
      return res.status(400).json({
        message: "Please upload a food photo before analyzing.",
      });
    }

    if (!ALLOWED_MIME_TYPES.has(parsed.mimeType)) {
      return res.status(400).json({
        message: `Unsupported image type "${parsed.mimeType}". Use JPEG, PNG, WebP, or GIF.`,
      });
    }

    const decodedBytes = Buffer.byteLength(parsed.base64, "base64");
    if (decodedBytes > MAX_IMAGE_BYTES) {
      return res.status(413).json({
        message: "Image exceeds the 10 MB size limit. Please choose a smaller photo.",
      });
    }

    const effectiveApiKey = (
      (typeof apiKey === "string" ? apiKey : "") ||
      process.env.GEMINI_API_KEY ||
      ""
    ).trim();

    if (!effectiveApiKey) {
      return res.status(400).json({
        message:
          "Gemini API key is required. Add it in the AI Scanner Settings or set GEMINI_API_KEY in server/.env.",
      });
    }

    const effectiveModel = (
      (typeof model === "string" ? model : "") ||
      process.env.GEMINI_MODEL ||
      DEFAULT_GEMINI_MODEL
    ).trim();

    const analysis = await analyzeFoodPhotoViaMcp({
      imageBase64: parsed.base64,
      mimeType: parsed.mimeType,
      mealHint,
      notes,
      apiKey: effectiveApiKey,
      model: effectiveModel,
    });

    res.json(analysis);
  } catch (error) {
    console.error("Food photo analysis error:", error);
    const status = error.statusCode || 500;
    res.status(status).json({
      message: error.message || "Failed to analyze food photo via MCP.",
    });
  }
});

module.exports = router;
