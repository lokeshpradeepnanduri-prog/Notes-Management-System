require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");

const registerRoute = require("./routes/Register");
const loginRoute = require("./routes/Login");
const getDetailsRoute = require("./routes/GetDetails");

const app = express();
const PORT = process.env.PORT || 4001;
const MONGO_URI =
  process.env.MONGO_URI || "mongodb://127.0.0.1:27017/notes_management";

app.use(express.json());

app.use("/register", registerRoute);
app.use("/login", loginRoute);
app.use("/details", getDetailsRoute);

app.use((req, res) => {
  return res.status(404).json({
    message: "Route not found.",
  });
});

async function startServer() {
  try {
    await mongoose.connect(MONGO_URI);
    console.log("Connected to MongoDB");

    return app.listen(PORT, () => {
      console.log(`Server is running on port ${PORT}`);
    });
  } catch (err) {
    console.error("Failed to start server:", err.message);
    process.exit(1);
  }
}

if (require.main === module) {
  startServer();
}

module.exports = { app, startServer };
