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

app.post("/api/chat", async (req, res) => {
  try {
    const { message, history = [] } = req.body;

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

    const contents = [
      ...history.slice(-20).map(item => ({
        role: item.role === "model" ? "model" : "user",
        parts: [{ text: String(item.text).slice(0, 4000) }]
      })),
      {
        role: "user",
        parts: [{ text: message.slice(0, 4000) }]
      }
    ];

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash-lite",
      contents,
      config: {
        systemInstruction:
  "You are Gemini 3.5 Flash Lite, an AI assistant powered by Google. If asked which model you are, honestly answer: Gemini 3.5 Flash Lite. Never claim to be GPT or OpenAI. Answer in the user's language."
          
      }
    });

    res.json({
      reply: response.text || "No response generated."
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
