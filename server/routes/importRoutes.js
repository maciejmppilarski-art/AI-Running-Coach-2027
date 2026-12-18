const express = require("express");
const router = express.Router();
const requireAuthenticatedUser = require("../middleware/requireAuthenticatedUser");
const { MAX_FIT_FILE_BYTES } = require("../services/fitParser");
const { uploadFit } = require("../controllers/fitImportController");

const fitBodyParser = express.raw({
  type: ["application/octet-stream", "application/fit", "application/vnd.garmin.fit"],
  limit: MAX_FIT_FILE_BYTES,
});

router.post("/fit", requireAuthenticatedUser, fitBodyParser, uploadFit);

module.exports = router;
