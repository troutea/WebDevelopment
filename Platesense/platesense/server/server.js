const fs = require("fs");
const https = require("https");
const path = require("path");
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const dotenv = require("dotenv");

dotenv.config();

const app = express();
app.disable("x-powered-by");

// ============================
// MIDDLEWARE
// ============================

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  if (process.env.NODE_ENV === "production") {
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains"
    );
  }
  next();
});

app.use(cors());
app.use(express.json({ limit: "15mb" }));


// ============================
// ROUTES
// ============================

const authRoutes =
  require("./routes/auth");

const calorieRoutes =
  require("./routes/calories");

const garminRoutes =
  require("./routes/garmin");

const userRoutes =
  require("./routes/users");

const foodAnalysisRoutes =
  require("./routes/foodAnalysis");


app.use(
  "/api/auth",
  authRoutes
);

app.use(
  "/api/calories",
  calorieRoutes
);

app.use(
  "/api/users",
  userRoutes
);

app.use(
  "/api/garmin",
  garminRoutes
);

app.use(
  "/api/food-analysis",
  foodAnalysisRoutes
);


// ============================
// DATABASE & HTTPS SERVER
// ============================

const resolveSslPath = (envPath, defaultFile) => {
  if (!envPath) {
    return path.join(__dirname, "certs", defaultFile);
  }
  return path.isAbsolute(envPath)
    ? envPath
    : path.resolve(__dirname, envPath);
};

const keyPath = resolveSslPath(process.env.SSL_KEY_PATH, "key.pem");
const certPath = resolveSslPath(process.env.SSL_CERT_PATH, "cert.pem");

if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
  console.error(
    `Missing SSL certificate files. Expected key at "${keyPath}" and cert at "${certPath}". ` +
      "Set SSL_KEY_PATH and SSL_CERT_PATH or generate certificates in server/certs/."
  );
  process.exit(1);
}

const sslOptions = {
  key: fs.readFileSync(keyPath),
  cert: fs.readFileSync(certPath),
  minVersion: "TLSv1.2",
};

const PORT = process.env.PORT || 5000;

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => {
    console.log("Connected to MongoDB");

    https.createServer(sslOptions, app).listen(PORT, () => {
      console.log(`HTTPS server running on https://localhost:${PORT}`);
    });
  })
  .catch((error) => {
    console.error("MongoDB connection error:", error);
  });