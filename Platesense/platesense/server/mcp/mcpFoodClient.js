const path = require("path");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const {
  StdioClientTransport,
} = require("@modelcontextprotocol/sdk/client/stdio.js");
const {
  CreateMessageRequestSchema,
} = require("@modelcontextprotocol/sdk/types.js");
const { callGeminiSampling, DEFAULT_GEMINI_MODEL } = require("./geminiProvider");

const SERVER_SCRIPT_PATH = path.join(__dirname, "foodAnalysisServer.js");

/**
 * Opens an isolated MCP stdio client session to the PlateSense food analysis MCP server.
 */
async function withMcpFoodClient({ apiKey, model }, callback) {
  const client = new Client(
    {
      name: "platesense-backend-host",
      version: "1.0.0",
    },
    {
      capabilities: {
        sampling: {},
      },
    }
  );

  // Handle MCP sampling/createMessage requests from the MCP server by calling Gemini
  client.setRequestHandler(CreateMessageRequestSchema, async (request) => {
    const requestedHintModel =
      request.params?.modelPreferences?.hints?.find((h) => h?.name)?.name;
    const effectiveModel = (model || requestedHintModel || DEFAULT_GEMINI_MODEL).trim();

    const result = await callGeminiSampling({
      apiKey,
      model: effectiveModel,
      messages: request.params?.messages || [],
      systemPrompt: request.params?.systemPrompt,
      maxTokens: request.params?.maxTokens || 1800,
      temperature:
        typeof request.params?.temperature === "number"
          ? request.params.temperature
          : 0.2,
    });

    return {
      role: "assistant",
      model: result.model,
      stopReason: result.stopReason,
      content: {
        type: "text",
        text: result.text,
      },
    };
  });

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER_SCRIPT_PATH],
    stderr: "pipe",
  });

  const stderrChunks = [];
  if (transport.stderr) {
    transport.stderr.on("data", (chunk) => {
      stderrChunks.push(chunk.toString());
    });
  }

  try {
    await client.connect(transport);
    return await callback(client, stderrChunks);
  } finally {
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
  }
}

/**
 * Discovers MCP server identity and registered tools.
 */
async function getMcpServerCapabilities() {
  return withMcpFoodClient({ apiKey: "", model: DEFAULT_GEMINI_MODEL }, async (client) => {
    const serverInfo = client.getServerVersion() || {
      name: "platesense-food-analyzer",
      version: "1.0.0",
    };
    const toolsResult = await client.listTools();

    return {
      protocol: "MCP (Model Context Protocol)",
      transport: "stdio",
      server: serverInfo,
      tools: (toolsResult.tools || []).map((t) => ({
        name: t.name,
        title: t.title || t.name,
        description: t.description || "",
      })),
    };
  });
}

/**
 * Runs the `analyze_food_photo` MCP tool via stdio + MCP sampling to Gemini Vision.
 */
async function analyzeFoodPhotoViaMcp({
  imageBase64,
  mimeType,
  mealHint,
  notes,
  apiKey,
  model,
}) {
  return withMcpFoodClient({ apiKey, model }, async (client, stderrChunks) => {
    const serverInfo = client.getServerVersion();
    const toolsList = await client.listTools();

    const toolArgs = {
      imageBase64,
      mimeType,
      ...(mealHint ? { mealHint } : {}),
      ...(notes ? { notes } : {}),
    };

    const toolResult = await client.callTool({
      name: "analyze_food_photo",
      arguments: toolArgs,
    });

    if (toolResult.isError) {
      const errorText =
        toolResult.content?.find((c) => c.type === "text")?.text ||
        stderrChunks.join("").trim() ||
        "MCP tool execution failed.";
      const err = new Error(errorText);
      err.statusCode = 502;
      throw err;
    }

    let analysis = toolResult.structuredContent;
    if (!analysis) {
      const textContent = toolResult.content?.find((c) => c.type === "text")?.text;
      if (!textContent) {
        throw new Error("MCP tool returned an empty response.");
      }
      analysis = JSON.parse(textContent);
    }

    return {
      ...analysis,
      mcpMetadata: {
        protocol: "Model Context Protocol (MCP)",
        transport: "stdio",
        serverName: serverInfo?.name || "platesense-food-analyzer",
        serverVersion: serverInfo?.version || "1.0.0",
        toolName: "analyze_food_photo",
        availableTools: (toolsList.tools || []).map((t) => t.name),
        samplingUsed: true,
      },
    };
  });
}

module.exports = {
  getMcpServerCapabilities,
  analyzeFoodPhotoViaMcp,
};
