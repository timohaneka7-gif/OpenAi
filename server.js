
const express = require("express");
const cors = require("cors");
const { GoogleGenAI } = require("@google/genai");
const { createClient } = require("@supabase/supabase-js");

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

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  }
);

// Ограничение запросов по IP
const requests = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS = 20;

function rateLimit(req, res, next) {
  const now = Date.now();
  const ip = req.ip || "unknown";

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

// Проверка авторизации Supabase
async function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ")
      ? header.slice(7)
      : "";

    if (!token) {
      return res.status(401).json({
        error: "Authentication required."
      });
    }

    const { data: authData, error: authError } =
      await supabase.auth.getUser(token);

    if (authError || !authData.user) {
      return res.status(401).json({
        error: "Invalid or expired session."
      });
    }

    const { data: profile, error: profileError } =
      await supabase
        .from("profiles")
        .select("id, role, status, daily_limit")
        .eq("id", authData.user.id)
        .maybeSingle();

    if (profileError || !profile) {
      return res.status(403).json({
        error: "User profile not found."
      });
    }

    if (profile.status !== "active") {
      return res.status(403).json({
        error: "Account is blocked."
      });
    }

    req.user = authData.user;
    req.profile = profile;

    next();
  } catch (error) {
    console.error("Auth error:", error.message);

    res.status(500).json({
      error: "Authentication failed."
    });
  }
}

// Проверка администратора
function requireAdmin(req, res, next) {
  if (!req.profile || req.profile.role !== "admin") {
    return res.status(403).json({
      error: "Administrator access required."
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

// Информация о текущем аккаунте
app.get("/api/account", authenticate, (req, res) => {
  res.json({
    id: req.user.id,
    email: req.user.email,
    role: req.profile.role,
    status: req.profile.status,
    dailyLimit: req.profile.daily_limit
  });
});

// Проверка доступа администратора
app.get(
  "/api/admin/check",
  authenticate,
  requireAdmin,
  (req, res) => {
    res.json({
      admin: true
    });
  }
);

// Защищённый AI-чат
app.post(
  "/api/chat",
  rateLimit,
  authenticate,
  async (req, res) => {
    try {
      const {
        message,
        history = [],
        model = DEFAULT_MODEL
      } = req.body;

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

      const safeHistory = [];

      for (const item of history) {
        if (
          !item ||
          typeof item.text !== "string" ||
          !["user", "model"].includes(item.role)
        ) {
          return res.status(400).json({
            error: "Invalid chat history item."
          });
        }

        safeHistory.push({
          role: item.role,
          parts: [{
            text: item.text.slice(0, 4000)
          }]
        });
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: "AI service is not configured."
        });
      }

      // Проверка и списание дневного лимита
      const { data: quota, error: quotaError } =
        await supabase.rpc("consume_daily_limit", {
          p_user_id: req.user.id
        });

      if (quotaError) {
        console.error("Quota error:", quotaError.message);

        return res.status(500).json({
          error: "Could not check daily limit."
        });
      }

      const quotaResult = Array.isArray(quota)
        ? quota[0]
        : quota;

      if (!quotaResult || !quotaResult.allowed) {
        return res.status(429).json({
          error: "Daily limit reached."
        });
      }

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
        model: selectedModel.id,
        remaining: quotaResult.remaining
      });

    } catch (error) {
      console.error("Chat error:", error.message);

      res.status(500).json({
        error: "AI could not generate a response. Try again."
      });
    }
  }
);

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log("OpenAI Workspace server running.");
});
