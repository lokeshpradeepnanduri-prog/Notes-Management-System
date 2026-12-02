const express = require("express");
const mongoose = require("mongoose");
const User = require("../models/UserModel");
const Note = require("../models/NoteModel");
const { verifyToken } = require("../middleware/AuthMiddleware");

const router = express.Router();

router.use(verifyToken);

/**
 * Validates and normalizes an optional tags array.
 * Returns null if the provided value is not an array of strings.
 */
function normalizeTags(tags) {
  if (tags === undefined) {
    return [];
  }
  if (!Array.isArray(tags) || tags.some((tag) => typeof tag !== "string")) {
    return null;
  }
  return tags.map((tag) => tag.trim()).filter(Boolean);
}

/**
 * Finds a note by ID and verifies it belongs to the requesting user.
 * Sends the appropriate HTTP error response and returns null on failure.
 */
async function findAuthorizedNote(noteId, userId, res) {
  if (!mongoose.Types.ObjectId.isValid(noteId)) {
    res.status(400).json({
      message: "Invalid note ID.",
    });
    return null;
  }

  const note = await Note.findById(noteId);
  if (!note) {
    res.status(404).json({
      message: "Note not found.",
    });
    return null;
  }

  if (note.user.toString() !== userId) {
    res.status(403).json({
      message: "Access denied. You do not have permission to modify this note.",
    });
    return null;
  }

  return note;
}

/**
 * GET / - Fetch logged-in user details excluding password.
 */
router.get("/", async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("-password");

    if (!user) {
      return res.status(404).json({
        message: "User not found.",
      });
    }

    return res.status(200).json({
      message: "User details fetched successfully.",
      user,
    });
  } catch (err) {
    return res.status(500).json({
      message: "Error fetching user details.",
      error: err.message,
    });
  }
});

/**
 * POST /notes - Create a new note for the authenticated user.
 */
router.post("/notes", async (req, res) => {
  try {
    const { title, content, tags } = req.body || {};

    if (
      typeof title !== "string" ||
      !title.trim() ||
      typeof content !== "string" ||
      !content.trim()
    ) {
      return res.status(400).json({
        message: "Title and content are required.",
      });
    }

    const normalizedTags = normalizeTags(tags);
    if (normalizedTags === null) {
      return res.status(400).json({
        message: "Tags must be an array of strings.",
      });
    }

    const note = await Note.create({
      user: req.user.id,
      title: title.trim(),
      content,
      tags: normalizedTags,
    });

    return res.status(201).json({
      message: "Note created successfully.",
      note,
    });
  } catch (err) {
    return res.status(500).json({
      message: "Error creating note.",
      error: err.message,
    });
  }
});

/**
 * GET /notes - List notes belonging to the authenticated user, with optional ?search= filter.
 */
router.get("/notes", async (req, res) => {
  try {
    const query = { user: req.user.id };

    if (typeof req.query.search === "string" && req.query.search.trim()) {
      const escapedSearch = req.query.search
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const searchRegex = new RegExp(escapedSearch, "i");
      query.$or = [{ title: searchRegex }, { content: searchRegex }];
    }

    const notes = await Note.find(query).sort({ updatedAt: -1 });

    return res.status(200).json({
      message: "Notes fetched successfully.",
      count: notes.length,
      notes,
    });
  } catch (err) {
    return res.status(500).json({
      message: "Error fetching notes.",
      error: err.message,
    });
  }
});

/**
 * PUT /notes/:id - Update a note belonging to the authenticated user.
 */
router.put("/notes/:id", async (req, res) => {
  try {
    const note = await findAuthorizedNote(req.params.id, req.user.id, res);
    if (!note) {
      return;
    }

    const { title, content, tags } = req.body || {};

    if (title === undefined && content === undefined && tags === undefined) {
      return res.status(400).json({
        message: "Provide at least one field (title, content, or tags) to update.",
      });
    }

    if (title !== undefined) {
      if (typeof title !== "string" || !title.trim()) {
        return res.status(400).json({
          message: "Title must be a non-empty string.",
        });
      }
      note.title = title.trim();
    }

    if (content !== undefined) {
      if (typeof content !== "string" || !content.trim()) {
        return res.status(400).json({
          message: "Content must be a non-empty string.",
        });
      }
      note.content = content;
    }

    if (tags !== undefined) {
      const normalizedTags = normalizeTags(tags);
      if (normalizedTags === null) {
        return res.status(400).json({
          message: "Tags must be an array of strings.",
        });
      }
      note.tags = normalizedTags;
    }

    await note.save();

    return res.status(200).json({
      message: "Note updated successfully.",
      note,
    });
  } catch (err) {
    return res.status(500).json({
      message: "Error updating note.",
      error: err.message,
    });
  }
});

/**
 * DELETE /notes/:id - Delete a note belonging to the authenticated user.
 */
router.delete("/notes/:id", async (req, res) => {
  try {
    const note = await findAuthorizedNote(req.params.id, req.user.id, res);
    if (!note) {
      return;
    }

    await note.deleteOne();

    return res.status(200).json({
      message: "Note deleted successfully.",
      note,
    });
  } catch (err) {
    return res.status(500).json({
      message: "Error deleting note.",
      error: err.message,
    });
  }
});

module.exports = router;
