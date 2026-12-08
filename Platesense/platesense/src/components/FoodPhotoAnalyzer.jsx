import { useEffect, useRef, useState } from "react";

const GEMINI_KEY_STORAGE = "platesenseGeminiApiKey";
const GEMINI_MODEL_STORAGE = "platesenseGeminiModel";
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

const DEPRECATED_MODELS = new Set([
  "gemini-2.5-flash",
  "models/gemini-2.5-flash",
  "gemini-2.5-pro",
  "gemini-2.0-flash",
]);

function getInitialModel() {
  const saved = (localStorage.getItem(GEMINI_MODEL_STORAGE) || "").trim();
  if (!saved || DEPRECATED_MODELS.has(saved)) {
    if (saved) {
      localStorage.setItem(GEMINI_MODEL_STORAGE, DEFAULT_GEMINI_MODEL);
    }
    return DEFAULT_GEMINI_MODEL;
  }
  return saved;
}

const MODEL_OPTIONS = [
  { value: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite (Fast & Recommended)" },
  { value: "gemini-flash-lite-latest", label: "Gemini Flash-Lite Latest" },
  { value: "gemini-flash-latest", label: "Gemini Flash Latest" },
  { value: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
];

const MEAL_OPTIONS = ["Breakfast", "Lunch", "Dinner", "Snacks"];

function suggestMealByTime() {
  const hour = new Date().getHours();
  if (hour < 11) return "Breakfast";
  if (hour < 15) return "Lunch";
  if (hour < 21) return "Dinner";
  return "Snacks";
}

function formatFileSize(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read the selected image."));
    reader.readAsDataURL(file);
  });
}

/**
 * Resizes large camera images client-side (max 1280px edge) so uploads are fast.
 */
async function prepareFoodImage(file) {
  const originalDataUrl = await readFileAsDataUrl(file);
  const maxDimension = 1280;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { width, height } = img;
      const needsResize =
        width > maxDimension || height > maxDimension || file.size > 900 * 1024;

      if (!needsResize) {
        resolve({
          dataUrl: originalDataUrl,
          mimeType: file.type || "image/jpeg",
          width,
          height,
        });
        return;
      }

      const scale = Math.min(1, maxDimension / Math.max(width, height));
      const targetWidth = Math.max(1, Math.round(width * scale));
      const targetHeight = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement("canvas");
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext("2d");

      if (!ctx) {
        resolve({
          dataUrl: originalDataUrl,
          mimeType: file.type || "image/jpeg",
          width,
          height,
        });
        return;
      }

      ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
      const compressedDataUrl = canvas.toDataURL("image/jpeg", 0.85);
      resolve({
        dataUrl: compressedDataUrl,
        mimeType: "image/jpeg",
        width: targetWidth,
        height: targetHeight,
      });
    };
    img.onerror = () => {
      resolve({
        dataUrl: originalDataUrl,
        mimeType: file.type || "image/jpeg",
        width: 0,
        height: 0,
      });
    };
    img.src = originalDataUrl;
  });
}

export default function FoodPhotoAnalyzer({ apiRequest, onLogFoodItems }) {
  const fileInputRef = useRef(null);

  const [apiKey, setApiKey] = useState(
    () => localStorage.getItem(GEMINI_KEY_STORAGE) || ""
  );
  const [inputKey, setInputKey] = useState(apiKey);
  const [model, setModel] = useState(getInitialModel);
  const [inputModel, setInputModel] = useState(model);
  const [showSettings, setShowSettings] = useState(false);
  const [showSecret, setShowSecret] = useState(false);

  const [mcpStatus, setMcpStatus] = useState(null);

  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [preparedMime, setPreparedMime] = useState("image/jpeg");
  const [imageDims, setImageDims] = useState(null);
  const [isDragging, setIsDragging] = useState(false);

  const [mealType, setMealType] = useState(suggestMealByTime);
  const [notes, setNotes] = useState("");

  const [analyzing, setAnalyzing] = useState(false);
  const [logging, setLogging] = useState(false);
  const [scanError, setScanError] = useState("");
  const [logSuccess, setLogSuccess] = useState("");

  const [analysis, setAnalysis] = useState(null);
  const [editableItems, setEditableItems] = useState([]);

  const apiRequestRef = useRef(apiRequest);
  useEffect(() => {
    apiRequestRef.current = apiRequest;
  }, [apiRequest]);

  useEffect(() => {
    let active = true;

    async function fetchStatus() {
      try {
        const data = await apiRequestRef.current("/food-analysis/status");
        if (active) {
          setMcpStatus(data);
          if (!localStorage.getItem(GEMINI_MODEL_STORAGE) && data?.defaultModel) {
            setModel(data.defaultModel);
            setInputModel(data.defaultModel);
          }
        }
      } catch (err) {
        console.error("Failed to fetch MCP food analysis status:", err);
      }
    }

    fetchStatus();
    return () => {
      active = false;
    };
  }, []);

  async function handleFileSelection(file) {
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setScanError("Please select a valid image file (JPEG, PNG, WebP, or GIF).");
      return;
    }

    try {
      setScanError("");
      setLogSuccess("");
      setAnalysis(null);
      setEditableItems([]);

      const prepared = await prepareFoodImage(file);
      setSelectedFile({ name: file.name, size: file.size });
      setPreviewUrl(prepared.dataUrl);
      setPreparedMime(prepared.mimeType);
      setImageDims(
        prepared.width && prepared.height
          ? `${prepared.width}×${prepared.height}`
          : null
      );
    } catch (err) {
      setScanError(err.message || "Failed to load image preview.");
    }
  }

  function handleDrop(e) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      handleFileSelection(file);
    }
  }

  function clearPhoto() {
    setSelectedFile(null);
    setPreviewUrl("");
    setImageDims(null);
    setAnalysis(null);
    setEditableItems([]);
    setScanError("");
    setLogSuccess("");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  function handleSaveSettings(e) {
    e.preventDefault();
    const cleanKey = inputKey.trim();
    const cleanModel = inputModel.trim() || DEFAULT_GEMINI_MODEL;

    if (cleanKey) {
      localStorage.setItem(GEMINI_KEY_STORAGE, cleanKey);
    } else {
      localStorage.removeItem(GEMINI_KEY_STORAGE);
    }
    localStorage.setItem(GEMINI_MODEL_STORAGE, cleanModel);

    setApiKey(cleanKey);
    setModel(cleanModel);
    setShowSettings(false);
    setScanError("");
  }

  async function analyzePhoto() {
    if (!previewUrl) {
      setScanError("Please upload a photo of your food first.");
      return;
    }

    if (!apiKey && !mcpStatus?.hasServerApiKey) {
      setShowSettings(true);
      setScanError(
        "Please add your Google Gemini API key in Settings (or configure GEMINI_API_KEY in server/.env)."
      );
      return;
    }

    try {
      setAnalyzing(true);
      setScanError("");
      setLogSuccess("");

      const data = await apiRequest("/food-analysis/analyze", {
        method: "POST",
        body: JSON.stringify({
          imageDataUrl: previewUrl,
          mimeType: preparedMime,
          mealHint: mealType,
          notes: notes.trim(),
          ...(apiKey ? { apiKey } : {}),
          model,
        }),
      });

      setAnalysis(data);
      if (data.suggestedMealType && MEAL_OPTIONS.includes(data.suggestedMealType)) {
        setMealType(data.suggestedMealType);
      }

      const itemsWithSelection = (data.items || []).map((item, idx) => ({
        id: `${Date.now()}-${idx}`,
        selected: true,
        name: item.portion ? `${item.name} (${item.portion})` : item.name,
        rawName: item.name,
        portion: item.portion || "",
        category: item.category || "Food",
        calories: Math.max(1, Math.round(Number(item.calories) || 0)),
        proteinG: Number(item.proteinG) || 0,
        carbsG: Number(item.carbsG) || 0,
        fatG: Number(item.fatG) || 0,
        confidence: item.confidence || "medium",
        notes: item.notes || "",
      }));

      setEditableItems(itemsWithSelection);
    } catch (err) {
      console.error("Photo analysis error:", err);
      setScanError(err.message || "Failed to analyze food photo.");
    } finally {
      setAnalyzing(false);
    }
  }

  function updateItem(id, patch) {
    setEditableItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  }

  function removeEditableItem(id) {
    setEditableItems((prev) => prev.filter((item) => item.id !== id));
  }

  function addBlankItem() {
    setEditableItems((prev) => [
      ...prev,
      {
        id: `custom-${Date.now()}`,
        selected: true,
        name: "Additional food item",
        rawName: "Additional food item",
        portion: "1 serving",
        category: "Custom",
        calories: 100,
        proteinG: 0,
        carbsG: 0,
        fatG: 0,
        confidence: "medium",
        notes: "",
      },
    ]);
  }

  const selectedItems = editableItems.filter(
    (item) => item.selected && item.name.trim() && Number(item.calories) > 0
  );

  const selectedTotalCalories = selectedItems.reduce(
    (sum, item) => sum + Math.round(Number(item.calories) || 0),
    0
  );

  const selectedMacros = selectedItems.reduce(
    (acc, item) => ({
      proteinG: Math.round((acc.proteinG + (Number(item.proteinG) || 0)) * 10) / 10,
      carbsG: Math.round((acc.carbsG + (Number(item.carbsG) || 0)) * 10) / 10,
      fatG: Math.round((acc.fatG + (Number(item.fatG) || 0)) * 10) / 10,
    }),
    { proteinG: 0, carbsG: 0, fatG: 0 }
  );

  async function logSelectedIndividually() {
    if (selectedItems.length === 0) {
      setScanError("Select at least one food item with valid calories to log.");
      return;
    }

    try {
      setLogging(true);
      setScanError("");
      await onLogFoodItems(
        selectedItems.map((item) => ({
          food: item.name.trim(),
          meal: mealType,
          calories: Math.round(Number(item.calories)),
        }))
      );
      setLogSuccess(
        `Logged ${selectedItems.length} food item${
          selectedItems.length > 1 ? "s" : ""
        } (${selectedTotalCalories} cal) to ${mealType}!`
      );
    } catch (err) {
      setScanError(err.message || "Failed to log scanned items.");
    } finally {
      setLogging(false);
    }
  }

  async function logCombinedMeal() {
    if (selectedItems.length === 0) {
      setScanError("Select at least one food item with valid calories to log.");
      return;
    }

    const combinedName =
      selectedItems.length === 1
        ? selectedItems[0].name.trim()
        : selectedItems.map((item) => item.rawName || item.name.trim()).join(", ");

    try {
      setLogging(true);
      setScanError("");
      await onLogFoodItems([
        {
          food: combinedName,
          meal: mealType,
          calories: selectedTotalCalories,
        },
      ]);
      setLogSuccess(
        `Logged "${combinedName}" (${selectedTotalCalories} cal) to ${mealType}!`
      );
    } catch (err) {
      setScanError(err.message || "Failed to log combined meal.");
    } finally {
      setLogging(false);
    }
  }

  const keyConfigured = Boolean(apiKey || mcpStatus?.hasServerApiKey);

  return (
    <div className="scanner-card">
      {/* Header */}
      <div className="scanner-header">
        <div className="scanner-title-group">
          <span className="scanner-icon" aria-hidden="true">
            📸
          </span>
          <div>
            <h3>AI Food Photo Scanner</h3>
            <p className="scanner-subtitle">
              MCP Protocol → Gemini Vision • Multi-food calorie detection
            </p>
          </div>
        </div>

        <button
          type="button"
          className="scanner-settings-btn"
          onClick={() => setShowSettings((prev) => !prev)}
        >
          ⚙️ {showSettings ? "Close" : "MCP / LLM"}
        </button>
      </div>

      {/* Status bar */}
      <div className="scanner-status-row">
        <span
          className={`scanner-pill ${
            keyConfigured ? "scanner-pill-ok" : "scanner-pill-warn"
          }`}
        >
          {apiKey
            ? "🔑 Browser Gemini Key Active"
            : mcpStatus?.hasServerApiKey
            ? "🔒 Server .env Gemini Key Active"
            : "⚠️ Gemini Key Needed"}
        </span>

        {mcpStatus?.mcp?.tools?.length > 0 && (
          <span className="scanner-pill scanner-pill-mcp">
            🔌 MCP Tools: {mcpStatus.mcp.tools.map((t) => t.name).join(", ")}
          </span>
        )}
      </div>

      {/* Settings Drawer */}
      {showSettings && (
        <form className="scanner-settings-panel" onSubmit={handleSaveSettings}>
          <div className="scanner-settings-top">
            <label htmlFor="gemini-api-key">
              Google Gemini API Key{" "}
              {mcpStatus?.hasServerApiKey ? "(optional — server key exists)" : ""}
            </label>
            <button
              type="button"
              className="scanner-link-btn"
              onClick={() => setShowSecret((prev) => !prev)}
            >
              {showSecret ? "Hide" : "Show"}
            </button>
          </div>

          <input
            id="gemini-api-key"
            type={showSecret ? "text" : "password"}
            value={inputKey}
            onChange={(e) => setInputKey(e.target.value)}
            placeholder="AIza... (leave empty to use server GEMINI_API_KEY)"
          />

          <label htmlFor="gemini-model-select">Gemini Vision Model</label>
          <select
            id="gemini-model-select"
            value={
              MODEL_OPTIONS.some((opt) => opt.value === inputModel)
                ? inputModel
                : "custom"
            }
            onChange={(e) => {
              if (e.target.value !== "custom") {
                setInputModel(e.target.value);
              }
            }}
          >
            {MODEL_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
            <option value="custom">Custom model ID...</option>
          </select>

          {!MODEL_OPTIONS.some((opt) => opt.value === inputModel) && (
            <input
              type="text"
              value={inputModel}
              onChange={(e) => setInputModel(e.target.value)}
              placeholder="Enter Gemini model ID (e.g. gemini-3.5-flash-lite)"
            />
          )}

          <div className="scanner-settings-actions">
            <button
              type="button"
              className="scanner-cancel-btn"
              onClick={() => {
                setInputKey(apiKey);
                setInputModel(model);
                setShowSettings(false);
              }}
            >
              Cancel
            </button>
            <button type="submit" className="scanner-save-btn">
              Save Settings
            </button>
          </div>
        </form>
      )}

      {/* Upload Dropzone / Preview */}
      {!previewUrl ? (
        <div
          className={`scanner-dropzone ${isDragging ? "dragging" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            style={{ display: "none" }}
            onChange={(e) => handleFileSelection(e.target.files?.[0])}
          />
          <div className="scanner-dropzone-icon">📷</div>
          <p className="scanner-dropzone-title">
            Upload or drop a photo of your plate
          </p>
          <p className="scanner-dropzone-hint">
            Supports plates with multiple different foods, sides, and drinks (JPG,
            PNG, WebP)
          </p>
        </div>
      ) : (
        <div className="scanner-preview-box">
          <img
            src={previewUrl}
            alt="Uploaded meal preview"
            className="scanner-preview-img"
          />
          <div className="scanner-preview-meta">
            <div>
              <strong>{selectedFile?.name || "Food photo"}</strong>
              <span>
                {formatFileSize(selectedFile?.size)}
                {imageDims ? ` • ${imageDims}` : ""}
              </span>
            </div>
            <div className="scanner-preview-buttons">
              <button
                type="button"
                className="scanner-secondary-btn"
                onClick={() => fileInputRef.current?.click()}
                disabled={analyzing}
              >
                Change
              </button>
              <button
                type="button"
                className="scanner-remove-btn"
                onClick={clearPhoto}
                disabled={analyzing}
              >
                Remove
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                style={{ display: "none" }}
                onChange={(e) => handleFileSelection(e.target.files?.[0])}
              />
            </div>
          </div>
        </div>
      )}

      {/* Meal Slot & Optional Notes */}
      <div className="scanner-controls-grid">
        <select
          aria-label="Meal type"
          value={mealType}
          onChange={(e) => setMealType(e.target.value)}
        >
          {MEAL_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>

        <input
          type="text"
          placeholder="Optional notes (e.g. olive oil dressing, 2 eggs)"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>

      <button
        type="button"
        className="add-button scanner-analyze-btn"
        onClick={analyzePhoto}
        disabled={analyzing || !previewUrl}
      >
        {analyzing
          ? "🔌 Running MCP analyze_food_photo..."
          : "✨ Calculate Calories via MCP"}
      </button>

      {/* Errors & Success */}
      {scanError && <div className="scanner-error">{scanError}</div>}
      {logSuccess && <div className="scanner-success">{logSuccess}</div>}

      {/* Analysis Results */}
      {analysis && (
        <div className="scanner-results">
          <div className="scanner-summary-card">
            <div>
              <span className="scanner-summary-label">
                {analysis.mealSummary || "Detected Foods"}
              </span>
              <h4>
                {selectedTotalCalories} kcal{" "}
                <span>
                  ({selectedItems.length} of {editableItems.length} items selected)
                </span>
              </h4>
            </div>
            <div className="scanner-macros-summary">
              <span>P: {selectedMacros.proteinG}g</span>
              <span>C: {selectedMacros.carbsG}g</span>
              <span>F: {selectedMacros.fatG}g</span>
            </div>
          </div>

          {!analysis.isFoodImage && (
            <div className="scanner-warning">
              No food items were clearly detected in this image. You can still add
              items manually below or try another photo.
            </div>
          )}

          {analysis.warnings?.length > 0 && (
            <div className="scanner-warning">
              {analysis.warnings.map((warn, i) => (
                <div key={i}>• {warn}</div>
              ))}
            </div>
          )}

          {/* Individual Detected Food Items */}
          <div className="scanner-items-list">
            {editableItems.map((item) => (
              <div
                key={item.id}
                className={`scanner-item-row ${item.selected ? "" : "muted"}`}
              >
                <div className="scanner-item-main">
                  <input
                    type="checkbox"
                    checked={item.selected}
                    onChange={(e) =>
                      updateItem(item.id, { selected: e.target.checked })
                    }
                    aria-label={`Include ${item.name}`}
                  />

                  <div className="scanner-item-fields">
                    <input
                      type="text"
                      className="scanner-item-name"
                      value={item.name}
                      onChange={(e) =>
                        updateItem(item.id, {
                          name: e.target.value,
                          rawName: e.target.value,
                        })
                      }
                    />
                    <div className="scanner-item-badges">
                      <span className="scanner-badge">{item.category}</span>
                      <span
                        className={`scanner-badge confidence-${item.confidence}`}
                      >
                        {item.confidence} confidence
                      </span>
                      {(item.proteinG > 0 || item.carbsG > 0 || item.fatG > 0) && (
                        <span className="scanner-item-macros">
                          P {item.proteinG}g · C {item.carbsG}g · F {item.fatG}g
                        </span>
                      )}
                    </div>
                    {item.notes && (
                      <p className="scanner-item-note">{item.notes}</p>
                    )}
                  </div>
                </div>

                <div className="scanner-item-calories">
                  <input
                    type="number"
                    min="1"
                    value={item.calories}
                    onChange={(e) =>
                      updateItem(item.id, { calories: e.target.value })
                    }
                    aria-label={`Calories for ${item.name}`}
                  />
                  <span>cal</span>
                  <button
                    type="button"
                    className="delete-button"
                    onClick={() => removeEditableItem(item.id)}
                    title="Remove item"
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            className="scanner-add-item-btn"
            onClick={addBlankItem}
          >
            + Add missing food item
          </button>

          {/* Log to Today's Meals */}
          {editableItems.length > 0 && (
            <div className="scanner-log-actions">
              <button
                type="button"
                className="scanner-log-individual-btn"
                onClick={logSelectedIndividually}
                disabled={logging || selectedItems.length === 0}
              >
                {logging
                  ? "Saving..."
                  : `Log ${selectedItems.length} Item${
                      selectedItems.length === 1 ? "" : "s"
                    } Separately`}
              </button>

              {selectedItems.length > 1 && (
                <button
                  type="button"
                  className="scanner-log-combined-btn"
                  onClick={logCombinedMeal}
                  disabled={logging || selectedItems.length === 0}
                >
                  {logging
                    ? "Saving..."
                    : `Log Combined Meal (${selectedTotalCalories} cal)`}
                </button>
              )}
            </div>
          )}

          {/* MCP Trace Footer */}
          {analysis.mcpMetadata && (
            <div className="scanner-mcp-trace">
              <span>
                MCP Server: <code>{analysis.mcpMetadata.serverName}</code>
              </span>
              <span>
                Tool: <code>{analysis.mcpMetadata.toolName}</code>
              </span>
              <span>
                Transport: <code>{analysis.mcpMetadata.transport}</code>
              </span>
              <span>
                Model: <code>{analysis.modelUsed || model}</code>
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
