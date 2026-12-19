const express = require("express");
const cors = require("cors");
const { GoogleGenAI } = require("@google/genai");

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static("public"));

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY
});

const MODELS = [
  {
    id: "gemini-3.5-flash-lite",
    name: "Gemini 3.5 Flash-Lite"
  },
  {
    id: "gemini-3.5-flash",
    name: "Gemini 3.5 Flash"
  },
  {
    id: "gemini-3.8-flash",
    name: "Gemini 3.8 Flash"
  },
  {
    id: "gemini-3.1-flash-lite",
    name: "Gemini 3.1 Flash-Lite"
  }
];

const DEFAULT_MODEL = "gemini-3.5-flash-lite";

// Список доступных моделей
app.get("/api/models", (req, res) => {
  res.json({
    models: MODELS,
    defaultModel: DEFAULT_MODEL
  });
});

app.post("/api/chat", async (req, res) => {
  try {
    const {
      message,
      history = [],
      model = DEFAULT_MODEL
    } = req.body;

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        error: "Gemini API key is not configured."
      });
    }

    if (!message || typeof message !== "string") {
      return res.status(400).json({
        error: "Message is required."
      });
    }

    // Проверяем выбранную модель
    const selectedModel = MODELS.find(
      item => item.id === model
    );

    if (!selectedModel) {
      return res.status(400).json({
        error: "Unsupported model."
      });
    }

    const safeHistory = Array.isArray(history)
      ? history.slice(-20)
      : [];

    const contents = [
      ...safeHistory.map(item => ({
        role: item.role === "model" ? "model" : "user",
        parts: [{
          text: String(item.text || "").slice(0, 4000)
        }]
      })),
      {
        role: "user",
        parts: [{
          text: message.slice(0, 4000)
        }]
      }
    ];

    const response = await ai.models.generateContent({
      model: selectedModel.id,
      contents,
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
    console.error("Gemini error:", error.message);

    res.status(500).json({
      error: "AI could not generate a response. Try again."
    });
  }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log("OpenAI server running on port " + PORT);
});
