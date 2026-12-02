const express = require("express");
const bcrypt = require("bcryptjs");
const User = require("../models/UserModel");
const { generateToken } = require("../middleware/AuthMiddleware");

const router = express.Router();

/**
 * POST / - Register a new user and return a JWT.
 */
router.post("/", async (req, res) => {
  try {
    const { name, email, password } = req.body || {};

    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof email !== "string" ||
      !email.trim() ||
      typeof password !== "string" ||
      !password
    ) {
      return res.status(400).json({
        message: "Name, email, and password are required.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const escapedEmail = normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const existingUser = await User.findOne({
      email: { $regex: new RegExp(`^${escapedEmail}$`, "i") },
    });

    if (existingUser) {
      return res.status(409).json({
        message: "A user with this email already exists.",
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password: hashedPassword,
    });

    const token = generateToken(user._id.toString(), user.name, user.email);

    return res.status(201).json({
      message: "User registered successfully.",
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
      },
    });
  } catch (err) {
    if (err && err.code === 11000) {
      return res.status(409).json({
        message: "A user with this email already exists.",
      });
    }

    return res.status(500).json({
      message: "Error registering user.",
      error: err.message,
    });
  }
});

module.exports = router;
