module.exports = function requireAuthenticatedUser(req, res, next) {
  const userId = req.user?.id ?? req.session?.user?.id;

  if (userId === undefined || userId === null || !/^\d+$/.test(String(userId))) {
    return res.status(401).json({ success: false, error: "Authentication required." });
  }

  req.authenticatedUserId = String(userId);
  return next();
};
