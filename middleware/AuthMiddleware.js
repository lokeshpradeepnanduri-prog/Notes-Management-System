const jwt = require("jsonwebtoken");


function generateToken(userid, name, email) {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET environment variable is not defined");
  }

  return jwt.sign(
    {
      id: userid,
      name,
      email,
    },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
  );
}


function verifyToken(req, res, next) {
  try {
    const authHeader = req.headers["authorization"];

    if (!authHeader || typeof authHeader !== "string") {
      return res.status(401).json({
        message: "Access denied. Authorization header missing.",
      });
    }

    const parts = authHeader.split(" ");
    if (parts.length !== 2 || parts[0] !== "Bearer" || !parts[1]) {
      return res.status(401).json({
        message: "Access denied. Invalid authorization format. Expected Bearer <token>.",
      });
    }

    if (!process.env.JWT_SECRET) {
      return res.status(500).json({
        message: "Server configuration error.",
        error: "JWT_SECRET environment variable is not defined",
      });
    }

    const token = parts[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded;
    return next();
  } catch (err) {
    return res.status(401).json({
      message: "Invalid or expired token.",
      error: err.message,
    });
  }
}

module.exports = {
  generateToken,
  verifyToken,
};
