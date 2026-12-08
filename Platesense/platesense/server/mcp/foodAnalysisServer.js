#!/usr/bin/env node

const { z } = require("zod");
const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const { callGeminiSampling, DEFAULT_GEMINI_MODEL } = require("./geminiProvider");

const VALID_MEALS = ["Breakfast", "Lunch", "Dinner", "Snacks"];

/**
 * Aggregates calories and macronutrients across an array of detected food items.
 */
function summarizeNutritionItems(items) {
  const normalizedItems = items.map((item) => {
    const calories = Math.max(0, Math.round(Number(item.calories) || 0));
    const proteinG = Math.max(0, Math.round((Number(item.proteinG) || 0) * 10) / 10);
    const carbsG = Math.max(0, Math.round((Number(item.carbsG) || 0) * 10) / 10);
    const fatG = Math.max(0, Math.round((Number(item.fatG) || 0) * 10) / 10);

    return {
      name: String(item.name || "Unknown food").trim(),
      portion: String(item.portion || "1 serving").trim(),
      category: String(item.category || "Mixed").trim(),
      calories,
      proteinG,
      carbsG,
      fatG,
      confidence: ["high", "medium", "low"].includes(item.confidence)
        ? item.confidence
        : "medium",
      notes: item.notes ? String(item.notes).trim() : "",
    };
  });

  const totalCalories = normalizedItems.reduce((sum, item) => sum + item.calories, 0);
  const totalProteinG =
    Math.round(normalizedItems.reduce((sum, item) => sum + item.proteinG, 0) * 10) / 10;
  const totalCarbsG =
    Math.round(normalizedItems.reduce((sum, item) => sum + item.carbsG, 0) * 10) / 10;
  const totalFatG =
    Math.round(normalizedItems.reduce((sum, item) => sum + item.fatG, 0) * 10) / 10;

  return {
    items: normalizedItems,
    itemCount: normalizedItems.length,
    totalCalories,
    totalMacros: {
      proteinG: totalProteinG,
      carbsG: totalCarbsG,
      fatG: totalFatG,
    },
  };
}

/**
 * Parses a JSON object out of an LLM text response (handling optional markdown fences).
 */
function extractJsonPayload(rawText) {
  const trimmed = (rawText || "").trim();
  const withoutFences = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(withoutFences);
  } catch {
    const firstBrace = withoutFences.indexOf("{");
    const lastBrace = withoutFences.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(withoutFences.slice(firstBrace, lastBrace + 1));
    }
    throw new Error("Could not parse structured JSON from LLM nutrition response.");
  }
}

/**
 * Normalizes raw base64 or data URL into { base64, mimeType }.
 */
function normalizeImageInput(imageBase64, mimeType) {
  const dataUrlMatch = /^data:([^;]+);base64,(.+)$/s.exec((imageBase64 || "").trim());
  if (dataUrlMatch) {
    return {
      mimeType: mimeType || dataUrlMatch[1],
      base64: dataUrlMatch[2].replace(/\s+/g, ""),
    };
  }
  return {
    mimeType: mimeType || "image/jpeg",
    base64: (imageBase64 || "").replace(/\s+/g, ""),
  };
}

const server = new McpServer({
  name: "platesense-food-analyzer",
  version: "1.0.0",
});

const foodItemSchema = z.object({
  name: z.string(),
  portion: z.string(),
  category: z.string(),
  calories: z.number(),
  proteinG: z.number(),
  carbsG: z.number(),
  fatG: z.number(),
  confidence: z.enum(["high", "medium", "low"]),
  notes: z.string().optional(),
});

const analysisOutputSchema = {
  isFoodImage: z.boolean(),
  mealSummary: z.string(),
  suggestedMealType: z.enum(["Breakfast", "Lunch", "Dinner", "Snacks"]),
  items: z.array(foodItemSchema),
  itemCount: z.number(),
  totalCalories: z.number(),
  totalMacros: z.object({
    proteinG: z.number(),
    carbsG: z.number(),
    fatG: z.number(),
  }),
  warnings: z.array(z.string()),
  modelUsed: z.string(),
};

server.registerTool(
  "analyze_food_photo",
  {
    title: "Analyze Food Photo",
    description:
      "Analyzes a photo containing one or multiple food items via MCP LLM sampling and estimates calories and macronutrients per item.",
    inputSchema: {
      imageBase64: z
        .string()
        .min(10)
        .describe("Base64-encoded food image (or data URL)."),
      mimeType: z
        .string()
        .default("image/jpeg")
        .describe("MIME type of the image, e.g. image/jpeg, image/png, image/webp."),
      mealHint: z
        .enum(["Breakfast", "Lunch", "Dinner", "Snacks"])
        .optional()
        .describe("Optional meal slot selected by the user."),
      notes: z
        .string()
        .max(500)
        .optional()
        .describe("Optional user context about portions, ingredients, or preparation."),
    },
    outputSchema: analysisOutputSchema,
  },
  async ({ imageBase64, mimeType, mealHint, notes }) => {
    const normalized = normalizeImageInput(imageBase64, mimeType);

    const systemPrompt = [
      "You are an expert registered dietitian and computer vision food nutrition analyst.",
      "Examine the uploaded photo carefully. A plate, bowl, or table may contain MULTIPLE distinct food items and beverages.",
      "Identify EVERY visible food and drink item separately (e.g., main protein, grains/sides, vegetables, sauces/dressings, toppings, drinks).",
      "For each item, estimate the visible portion size and calculate realistic calories (kcal) and macronutrients (proteinG, carbsG, fatG).",
      "Return ONLY valid JSON matching this exact schema:",
      "{",
      '  "isFoodImage": boolean,',
      '  "mealSummary": string (short descriptive title of the whole meal),',
      '  "suggestedMealType": "Breakfast" | "Lunch" | "Dinner" | "Snacks",',
      '  "items": [',
      "    {",
      '      "name": string,',
      '      "portion": string (e.g. "150g" or "1 cup"),',
      '      "category": string (e.g. "Protein", "Grain", "Vegetable", "Sauce", "Beverage", "Fruit", "Dairy", "Dessert"),',
      '      "calories": number,',
      '      "proteinG": number,',
      '      "carbsG": number,',
      '      "fatG": number,',
      '      "confidence": "high" | "medium" | "low",',
      '      "notes": string (brief assumption or preparation note)',
      "    }",
      "  ],",
      '  "warnings": string[] (any ambiguity, hidden oils/sauces, or non-food notice)',
      "}",
      "If the image does NOT contain food or drink, set isFoodImage to false, items to [], and explain in warnings.",
    ].join("\n");

    const userLines = [
      "Identify every distinct food type in this photo and calculate the calories and macros for each item.",
    ];
    if (mealHint) {
      userLines.push(`User-selected meal category: ${mealHint}.`);
    }
    if (notes && notes.trim()) {
      userLines.push(`Additional user notes: ${notes.trim()}`);
    }

    const clientCapabilities = server.server.getClientCapabilities();
    let llmText = "";
    let modelUsed = DEFAULT_GEMINI_MODEL;

    if (clientCapabilities && clientCapabilities.sampling) {
      const samplingResult = await server.server.createMessage({
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: userLines.join(" ") },
              {
                type: "image",
                data: normalized.base64,
                mimeType: normalized.mimeType,
              },
            ],
          },
        ],
        systemPrompt,
        maxTokens: 1800,
        temperature: 0.2,
        modelPreferences: {
          hints: [{ name: process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL }],
        },
      });

      const contentBlock = Array.isArray(samplingResult.content)
        ? samplingResult.content.find((block) => block.type === "text")
        : samplingResult.content;
      llmText = contentBlock?.text || "";
      modelUsed = samplingResult.model || modelUsed;
    } else if (process.env.GEMINI_API_KEY) {
      // Fallback for external MCP hosts without sampling support
      const directResult = await callGeminiSampling({
        apiKey: process.env.GEMINI_API_KEY,
        model: process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
        systemPrompt,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: userLines.join(" ") },
              {
                type: "image",
                data: normalized.base64,
                mimeType: normalized.mimeType,
              },
            ],
          },
        ],
      });
      llmText = directResult.text;
      modelUsed = directResult.model;
    } else {
      throw new Error(
        "Connected MCP client does not support sampling and GEMINI_API_KEY is not set."
      );
    }

    const parsed = extractJsonPayload(llmText);
    const isFoodImage = parsed.isFoodImage !== false;
    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
    const totals = summarizeNutritionItems(rawItems);

    const suggestedMealType = VALID_MEALS.includes(parsed.suggestedMealType)
      ? parsed.suggestedMealType
      : mealHint || "Lunch";

    const result = {
      isFoodImage,
      mealSummary:
        typeof parsed.mealSummary === "string" && parsed.mealSummary.trim()
          ? parsed.mealSummary.trim()
          : totals.items.map((i) => i.name).join(", ") || "Food Photo Analysis",
      suggestedMealType,
      ...totals,
      warnings: Array.isArray(parsed.warnings)
        ? parsed.warnings.map((w) => String(w)).filter(Boolean)
        : [],
      modelUsed,
    };

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(result),
        },
      ],
      structuredContent: result,
    };
  }
);

server.registerTool(
  "calculate_meal_totals",
  {
    title: "Calculate Meal Totals",
    description:
      "Sums calories and macronutrients across multiple food items.",
    inputSchema: {
      items: z
        .array(
          z.object({
            name: z.string(),
            portion: z.string().optional(),
            category: z.string().optional(),
            calories: z.number(),
            proteinG: z.number().optional(),
            carbsG: z.number().optional(),
            fatG: z.number().optional(),
            confidence: z.enum(["high", "medium", "low"]).optional(),
            notes: z.string().optional(),
          })
        )
        .describe("List of food items to sum."),
    },
  },
  async ({ items }) => {
    const summary = summarizeNutritionItems(items);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(summary),
        },
      ],
      structuredContent: summary,
    };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("PlateSense MCP server error:", err);
  process.exit(1);
});
