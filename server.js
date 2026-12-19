
const express = require("express");
const cors = require("cors");
const { GoogleGenAI } = require("@google/genai");

const app = express();

app.set("trust proxy", 1);

const ALLOWED_ORIGIN = "https://openai-workspace.onrender.com";

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || origin === ALLOWED_ORIGIN) {
      return callback(null, true);
    }
    return callback(new Error("Origin not allowed"));
  }
}));

app.use(express.json({ limit: "20kb" }));
app.use(express.static("public"));

const MODELS = [
  { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite" },
  { id: "gemini-3.5-flash", name: "Gemini 3.5 Flash" },
  { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
  { id: "gemini-3.1-flash-lite", name: "Gemini 3.1 Flash-Lite" }
];

const DEFAULT_MODEL = "gemini-3.5-flash-lite";

// Ограничение запросов по IP
const requests = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS = 20;

function rateLimit(req, res, next) {
  const now = Date.now();
  const ip = req.ip || "unknown";

  // Удаляем просроченные записи
  for (const [key, data] of requests) {
    if (now - data.start >= WINDOW_MS) {
      requests.delete(key);
    }
  }

  let data = requests.get(ip);

  if (!data || now - data.start >= WINDOW_MS) {
    data = { start: now, count: 0 };
  }

  data.count++;
  requests.set(ip, data);

  if (requests.size > 10000) {
    return res.status(503).json({
      error: "Server temporarily unavailable."
    });
  }

  if (data.count > MAX_REQUESTS) {
    return res.status(429).json({
      error: "Too many requests. Try again later."
    });
  }

  next();
}

// Список моделей
app.get("/api/models", (req, res) => {
  res.json({
    models: MODELS,
    defaultModel: DEFAULT_MODEL
  });
});

// Защищённый чат
app.post("/api/chat", rateLimit, async (req, res) => {
  try {
    const { message, history = [], model = DEFAULT_MODEL } = req.body;

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        error: "API key is not configured."
      });
    }

    if (
      typeof message !== "string" ||
      !message.trim() ||
      message.length > 4000
    ) {
      return res.status(400).json({
        error: "Invalid message."
      });
    }

    const selectedModel = MODELS.find(
      item => item.id === model
    );

    if (!selectedModel) {
      return res.status(400).json({
        error: "Unsupported model."
      });
    }

    if (!Array.isArray(history) || history.length > 20) {
      return res.status(400).json({
        error: "Invalid chat history."
      });
    }

    const safeHistory = history.map(item => {
      if (
        !item ||
        typeof item.text !== "string" ||
        !["user", "model"].includes(item.role)
      ) {
        throw new Error("Invalid history item");
      }

      return {
        role: item.role,
        parts: [{
          text: item.text.slice(0, 4000)
        }]
      };
    });

    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY
    });

    const response = await ai.models.generateContent({
      model: selectedModel.id,
      contents: [
        ...safeHistory,
        {
          role: "user",
          parts: [{ text: message }]
        }
      ],
      config: {
        systemInstruction:
          `You are Gemini, an AI assistant powered by Google.
Your selected model is ${selectedModel.name}.
If asked which model you are, answer honestly.
Never claim to be GPT or OpenAI.
Answer in the user's language.`
      }
    });

    res.json({
      reply: response.text || "No response generated.",
      model: selectedModel.id
    });

  } catch (error) {
    console.error("Chat error:", error.message);

    res.status(500).json({
      error: "AI could not generate a response. Try again."
    });
  }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log("Protected OpenAI Workspace server running.");
});
